import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { setTimeout as sleep } from "node:timers/promises";
import { chromium } from "playwright-core";
import { zipSync, unzipSync, strToU8 } from "fflate";
import { readFile } from "node:fs/promises";

test("offline editing, organization, image backup and migration", async (t) => {
  const server = spawn(
    process.execPath,
    [
      "node_modules/vite/bin/vite.js",
      "preview",
      "--port",
      "4311",
      "--strictPort",
    ],
    { stdio: "ignore" },
  );
  t.after(() => server.kill());
  const base = "http://127.0.0.1:4311";
  let ready = false;
  for (let i = 0; i < 50; i++) {
    try {
      if ((await fetch(base)).ok) {
        ready = true;
        break;
      }
    } catch {}
    await sleep(100);
  }
  assert.ok(ready, "build the app before testing");
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH || "/usr/bin/chromium",
    headless: true,
    args: ["--no-sandbox"],
  });
  t.after(() => browser.close());
  const context = await browser.newContext({
      viewport: { width: 1440, height: 1000 },
      locale: "ja-JP",
      acceptDownloads: true,
    }),
    p = await context.newPage(),
    errors = [];
  p.on("pageerror", (e) => errors.push(e.message));
  p.setDefaultTimeout(7000);
  await p.goto(base);
  await p.locator(".card").first().waitFor();
  assert.equal(await p.locator(".card").count(), 8);
  await p.screenshot({ path: "/tmp/tsuzuri-desktop.png" });
  await p.evaluate(async () => {
    await navigator.serviceWorker.ready;
    if (!navigator.serviceWorker.controller)
      await new Promise((r) =>
        navigator.serviceWorker.addEventListener("controllerchange", r, {
          once: true,
        }),
      );
  });
  await context.setOffline(true);
  await p.reload();
  await p.locator(".card").first().waitFor();
  await p.click(".quick-input");
  await p.fill("#note-title", "試験メモ");
  await p.fill("#note-body", "オフラインの記録");
  // Use the same input Android's camera returns, with a source above the Firestore limit.
  const originalSize = await p.evaluate(async () => {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 1024;
    const ctx = canvas.getContext("2d");
    const pixels = ctx.createImageData(1024, 1024);
    for (let i = 0; i < pixels.data.length; i += 65536) {
      crypto.getRandomValues(pixels.data.subarray(i, i + 65536));
    }
    ctx.putImageData(pixels, 0, 0);
    const blob = await new Promise((resolve) =>
      canvas.toBlob(resolve, "image/png"),
    );
    const files = new DataTransfer();
    files.items.add(new File([blob], "camera.png", { type: blob.type }));
    const camera = document.querySelector("#camera");
    camera.files = files.files;
    camera.dispatchEvent(new Event("change", { bubbles: true }));
    return blob.size;
  });
  assert.ok(originalSize > 1048576);
  await p.locator(".edit-images img").waitFor();
  await p.click('[data-act="item"]');
  await p.fill(".item-text", "買いもの");
  await p.click(".tags summary");
  await p.fill("#note-tags", "検証");
  await p.click('[data-act="finish"]');
  await p.fill("#search", "オフラインの記録");
  await p.waitForFunction(
    () => document.querySelectorAll(".card").length === 1,
  );
  await p.locator(".card h3").click();
  await p.fill("#note-body", "編集後の記録");
  await p.click('[data-act="finish"]');
  await p.fill("#search", "試験メモ");
  await p.locator(".card h3").click();
  await p.click('[data-act="history"]');
  await p.locator('[data-act="restore-0"]').click();
  assert.equal(await p.inputValue("#note-body"), "オフラインの記録");
  await p.click('[data-act="finish"]');
  await p.locator(".card .check-row").click();
  await p.waitForFunction(() => document.querySelector(".card .done"));
  await p.reload();
  await p.fill("#search", "試験メモ");
  const pic = p.locator(".card .cover img");
  await pic.waitFor();
  await p.waitForFunction(
    () => document.querySelector(".card .cover img")?.naturalWidth > 0,
  );
  await p.locator(".card h3").click();
  p.once("dialog", (d) => d.accept());
  await p.click(".note-options summary");
  await p.click('[data-act="trash"]');
  await p.click('[data-view="trash"]');
  await p.locator(".card h3").click();
  await p.click(".note-options summary");
  await p.click('[data-act="trash"]');
  await p.click('[data-view="all"]');
  await p.click(".side-foot button");
  const download = p.waitForEvent("download");
  await p.click('[data-act="export"]');
  const file = await (await download).path();
  const exported = unzipSync(await readFile(file));
  const metadata = JSON.parse(
    new TextDecoder().decode(exported["tsuzuri.json"]),
  );
  const note = metadata.notes.find((n) => n.title === "試験メモ");
  const imageId = note.images[0].id;
  assert.ok(exported["images/" + imageId].length <= 500000);
  assert.equal(metadata.imageTypes[imageId], "image/webp");
  const mobile = await browser.newContext({
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
  });
  const m = await mobile.newPage();
  await m.goto(base);
  await m.locator(".card").first().waitFor();
  await m.screenshot({ path: "/tmp/tsuzuri-mobile.png" });
  assert.ok(
    await m.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
  );
  const settings = async () => {
    await m.click('header [data-act="menu"]');
    await m.click(".side-foot button");
  };
  async function importIt(files) {
    await settings();
    await m.locator("#import-file").setInputFiles(files);
    await m.click('[data-act="apply-import"]');
    await m.waitForFunction(() => !document.querySelector("#panel").open);
  }
  await importIt({
    name: "archive.zip",
    mimeType: "application/zip",
    buffer: await readFile(file),
  });
  await m.fill("#search", "試験メモ");
  await m.locator(".card h3").click();
  assert.equal(await m.inputValue("#note-body"), "オフラインの記録");
  assert.equal(await m.locator(".item-check").isChecked(), true);
  assert.ok(await m.locator(".edit-images img").count());
  await m.click('[data-act="finish"]');
  const keep = {
    name: "takeout.zip",
    mimeType: "application/zip",
    buffer: Buffer.from(
      zipSync({
        "Takeout/Keep/example.json": strToU8(
          JSON.stringify({
            title: "Keep移行テスト",
            textContent: "旅の日記",
            createdTimestampUsec: 1000000,
            labels: [{ name: "旅" }],
            attachments: [{ filePath: "photo.webp", mimetype: "image/webp" }],
          }),
        ),
        "Takeout/Keep/photo.webp": await readFile("public/art/alpine.webp"),
      }),
    ),
  };
  const enex = {
    name: "旅行.enex",
    mimeType: "application/xml",
    buffer: Buffer.from(
      "<en-export><note><title>ENEX移行テスト</title><content><![CDATA[<en-note><div>旅の記録</div></en-note>]]></content><created>20251201T123456Z</created><tag>旅</tag></note></en-export>",
    ),
  };
  await importIt([keep, enex]);
  await importIt([keep, enex]);
  await m.fill("#search", "移行テスト");
  assert.equal(await m.locator(".card").count(), 2);
  await m.locator(".has-image h3").click();
  await m.waitForFunction(
    () => document.querySelector(".edit-images img")?.naturalWidth > 0,
  );
  await m.click('[data-act="finish"]');
  // Existing notes open without focusing a field. The full notebook selector
  // is available on a touch viewport, including after an import.
  await m.locator(".has-image h3").click();
  assert.equal(
    await m.evaluate(() => document.activeElement.matches("input,textarea")),
    false,
  );
  await m.click("#destination");
  await m.click('[data-book="旅の記録"]');
  await m.click('[data-act="new-sheet-for-note"]');
  await m.fill("#sheet-name", "旅行計画");
  await m.getByRole("button", { name: "追加して移動" }).click();
  await m.waitForFunction(
    () =>
      document.querySelector("#destination span").textContent ===
      "旅の記録 › 旅行計画",
  );
  await m.click('[data-act="reminder"]');
  await m.fill("#reminder-date", "2099-01-25");
  await m.fill("#reminder-time", "09:40");
  await m.selectOption("#reminder-sound", "bell");
  await m.locator("#reminder-form .primary").click();
  await m.locator(".reminder-summary").waitFor();
  await m.click(".tags summary");
  await m.fill("#note-tags", "キーボード確認");
  await m.setViewportSize({ width: 390, height: 390 });
  await m.waitForFunction(() => {
    const field = document.querySelector("#note-tags").getBoundingClientRect();
    const editor = document
      .querySelector(".note-dialog .editor")
      .getBoundingClientRect();
    return field.bottom <= editor.bottom && field.top >= editor.top;
  });
  await m.click('[data-act="finish"]');
  await m.setViewportSize({ width: 390, height: 844 });
  await m.reload();
  await m.click('header [data-act="menu"]');
  await m.locator("#sidebar").getByRole("button", { name: "旅行計画" }).click();
  await m.locator(".has-image h3").click();
  await m.click('[data-act="reminder"]');
  assert.equal(await m.inputValue("#reminder-time"), "09:40");
  assert.equal(await m.inputValue("#reminder-sound"), "bell");
  await m.click('[data-act="remove-reminder"]');
  await m.waitForFunction(() => !document.querySelector(".reminder-summary"));
  await m.click(".note-options summary");
  await m.click('[data-act="archive"]');
  await m.click('header [data-act="menu"]');
  await m.click('[data-view="all"]');
  await m.fill("#search", "Keep移行テスト");
  await m.locator(".has-image h3").waitFor();
  // Editor destination, new book, duplicate guard, new sheet, undo and redo.
  m.on("pageerror", (e) => errors.push(e.message));
  await m.click('#dock [data-view="all"]');
  await m.click(".quick-input");
  await m.fill("#note-body", "消えない下書き");
  await m.click("#destination");
  await m.fill("#book-query", "暮らし");
  await m.click('[data-act="create-book"]');
  await m.click("#name-form button");
  assert.match(await m.textContent("#form-error"), /同じ名前/);
  await m.fill("#new-name", "文庫");
  await m.check('input[name=symbol][value="3"]');
  await m.click("#name-form button");
  await m.waitForFunction(
    () => document.querySelector("#destination span").textContent === "文庫",
  );
  assert.equal(await m.inputValue("#note-body"), "消えない下書き");
  await m.click("#destination");
  await m.click('[data-book="文庫"]');
  await m.click('[data-act="new-sheet-for-note"]');
  await m.fill("#sheet-name", "本棚");
  await m.click("#name-form button");
  await m.waitForFunction(
    () =>
      document.querySelector("#destination span").textContent === "文庫 › 本棚",
  );
  await m.click('[data-act="undo"]');
  assert.equal(await m.textContent("#destination span"), "文庫");
  await m.click('[data-act="redo"]');
  assert.equal(await m.textContent("#destination span"), "文庫 › 本棚");
  await m.click('[data-act="finish"]');
  await m.click('[data-act="shelf"]');
  await m.click('[data-act="add-sheet"]');
  await m.fill("#sheet-name", "新刊");
  await m.click("#name-form button");
  await m.waitForFunction(() => !document.querySelector("#secondary").open);
  await m.reload();
  await m.click('[data-act="shelf"]');
  assert.match(await m.textContent(".sheet-tabs"), /新刊/);
  await m.click('[data-act="manage-book"]');
  await m.click('[data-act="edit-book"]');
  await m.fill("#new-name", "読書");
  await m.click("#name-form button");
  await m.waitForFunction(
    () => document.querySelector(".shelf-heading h2").textContent === "読書",
  );
  assert.match(await m.textContent(".card .bookline"), /読書/);
  await m.click('#dock [data-view="all"]');
  await m.fill("#search", "こーひー");
  assert.ok((await m.locator(".card").count()) >= 2);
  await m.click('[data-act="select"]');
  await m.click('[data-act="select-all"]');
  await m.click('[data-act="move"]');
  await m.click('[data-book="読書"]');
  m.once("dialog", (d) => d.accept());
  await m.click('[data-sheet="新刊"]');
  await m.waitForFunction(
    () =>
      document.querySelector(".sheet-tabs [aria-pressed=true]")?.textContent ===
      "新刊",
  );
  assert.ok((await m.locator(".card").count()) >= 2);
  await settings();
  await m.selectOption('[data-pref="theme"]', "dark");
  await m.click('[data-act="paste"]');
  await m.fill("#paste-text", "手動移行\n二行目");
  await m.click("#paste-form .primary");
  await m.waitForFunction(() =>
    document.querySelector("#paste-count").textContent.includes("1件"),
  );
  await m.click('#secondary [data-act="close-secondary"]');
  await m.click('#panel [data-act="close-panel"]');
  await m.reload();
  assert.ok(
    await m.evaluate(() => document.documentElement.classList.contains("dark")),
  );
  await m.fill("#search", "手動移行");
  await m.click(".card h3");
  assert.equal(await m.inputValue("#note-body"), "二行目");
  await m.click('[data-act="finish"]');

  await m.fill("#search", "");
  // Card tints follow the note, and the editor honors a manual choice.
  const seedCard = m.locator('.card[data-id="sample-0"]');
  assert.equal(await seedCard.getAttribute("data-color"), "sky");
  await seedCard.locator("h3").click();
  await m.click("#note-color");
  await m.click('[data-act="set-note-color-lavender"]');
  await m.click('[data-act="finish"]');
  await m.reload();
  assert.equal(await seedCard.getAttribute("data-color"), "lavender");

  // A gallery starts at the tapped thumbnail and supports actual touch input.
  await seedCard.locator("h3").click();
  await m
    .locator("#image")
    .setInputFiles(["public/art/botanical.webp", "public/art/coffee.webp"]);
  await m.waitForFunction(
    () => document.querySelectorAll(".edit-images figure").length === 3,
  );
  await m.locator('[data-act="zoom-1"]').click();
  await m.waitForFunction(
    () => document.querySelector(".gallery-photo")?.naturalWidth > 0,
  );
  assert.equal(await m.textContent(".gallery-count"), "2 / 3");
  const cdp = await mobile.newCDPSession(m);
  const stage = await m.locator(".gallery-stage").boundingBox();
  const y = Math.round(stage.y + stage.height / 2);
  const x = Math.round(stage.x + stage.width * 0.74);
  await cdp.send("Input.dispatchTouchEvent", {
    type: "touchStart",
    touchPoints: [{ x, y }],
  });
  await cdp.send("Input.dispatchTouchEvent", {
    type: "touchMove",
    touchPoints: [{ x: x - 70, y }],
  });
  await cdp.send("Input.dispatchTouchEvent", {
    type: "touchMove",
    touchPoints: [{ x: x - 130, y }],
  });
  await cdp.send("Input.dispatchTouchEvent", {
    type: "touchEnd",
    touchPoints: [],
  });
  await m.waitForFunction(
    () => document.querySelector(".gallery-count").textContent === "3 / 3",
  );
  assert.equal(
    await m.locator('[data-act="gallery-next"]').getAttribute("aria-disabled"),
    "true",
  );
  await m.keyboard.press("ArrowLeft");
  assert.equal(await m.textContent(".gallery-count"), "2 / 3");
  await m.getByRole("button", { name: "写真ビューアを閉じる" }).click();
  assert.ok(await m.locator("#panel").evaluate((el) => el.open));
  await m.click('[data-act="finish"]');
  assert.equal(await seedCard.locator(".image-count").textContent(), "3");

  // Trash targets only checked items, persists, and can be undone on the list.
  const secondCard = m.locator('.card[data-id="sample-1"]');
  const selectTwo = async () => {
    await m.click(".select-btn");
    await seedCard.locator("h3").click();
    await secondCard.locator("h3").click();
    assert.equal(await m.textContent("#batch strong"), "2件選択");
  };
  await selectTwo();
  m.once("dialog", (d) => d.dismiss());
  await m.click('[data-act="trash-selected"]');
  assert.equal(await m.locator(".card.marked").count(), 2);
  m.once("dialog", (d) => d.accept());
  await m.click('[data-act="trash-selected"]');
  await m.locator("#toast button").click();
  await seedCard.waitFor();
  await secondCard.waitFor();
  await selectTwo();
  m.once("dialog", (d) => d.accept());
  await m.click('[data-act="trash-selected"]');
  await seedCard.waitFor({ state: "detached" });
  await m.reload();
  await m.click('header [data-act="menu"]');
  await m.click('[data-view="trash"]');
  await seedCard.waitFor();
  await secondCard.waitFor();

  // Large offline library. Check DOM bounds and ensure writes don't invalidate the list.
  await m.evaluate(async () => {
    const db = await new Promise((resolve) => {
      indexedDB.open("tsuzuri-library").onsuccess = (e) =>
        resolve(e.target.result);
    });
    const tx = db.transaction("notes", "readwrite"),
      store = tx.objectStore("notes");
    const sample = await new Promise((resolve) => {
      store.get("local|sample-0").onsuccess = (e) => resolve(e.target.result);
    });
    for (let i = 0; i < 1000; i++) {
      store.put(
        {
          ...sample,
          id: "local-" + i,
          title: "検証用" + i,
          images: [],
          body: "過去のメモ",
          pinned: false,
          trash: false,
          updated: i,
        },
        "local|local-" + i,
      );
    }
    await new Promise((resolve) => (tx.oncomplete = resolve));
    db.close();
  });
  await m.reload();
  await m.waitForSelector(".more");
  assert.equal(await m.locator(".card").count(), 40);
  const result = await m.evaluate(async () => {
    const start = performance.now();
    const search = document.querySelector("#search");
    search.value = "検証用999";
    search.dispatchEvent(new Event("input"));
    await new Promise((r) =>
      requestAnimationFrame(() => requestAnimationFrame(r)),
    );
    return {
      ms: Math.round(performance.now() - start),
      found: document.querySelector(".card h3")?.textContent,
    };
  });
  assert.equal(result.found, "検証用999");
  t.diagnostic(
    "1000 extra notes, search to next rendered frame: " + result.ms + "ms",
  );
  await m.click(".card h3");
  await m.evaluate(() => (window.firstRow = document.querySelector(".card")));
  await m.fill("#note-body", "入力が続いても一覧はそのまま");
  await m.type("#note-body", "1234567890");
  await m.waitForFunction(
    () => document.querySelector("#saved").textContent === "端末に保存済み",
  );
  assert.ok(
    await m.evaluate(() => window.firstRow === document.querySelector(".card")),
  );
  await m.click('[data-act="finish"]');
  await m.reload();
  await m.fill("#search", "入力が続いても一覧はそのまま1234567890");
  await m.waitForSelector(".card");
  assert.equal(await m.textContent(".card h3"), "検証用999");

  assert.deepEqual(errors, []);
});
