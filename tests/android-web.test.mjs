import test from "node:test";
import assert from "node:assert/strict";
import { chromium } from "playwright-core";
import { readFile } from "node:fs/promises";
import { unzipSync } from "fflate";

// Use the APK's exact compressed assets and simulate the Android prompt bridge.
// Set PREVIOUS_APK to test over a non-empty database created by an old release.
test("Android WebView assets, optional upgrade, share confirmation and long text", async (t) => {
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH || "/usr/bin/chromium",
    args: ["--no-sandbox"],
  });
  t.after(() => browser.close());
  const page = await browser.newPage({
    isMobile: true,
    hasTouch: true,
    viewport: { width: 360, height: 760 },
  });
  page.setDefaultTimeout(5000);
  const errors = [];
  page.on("pageerror", (err) => errors.push(err.message));
  const origin = "https://appassets.androidplatform.net";
  const apkFiles = async (path) =>
    unzipSync(new Uint8Array(await readFile(path)), {
      filter: (entry) => entry.name.startsWith("assets/"),
    });
  let assets = process.env.PREVIOUS_APK
    ? await apkFiles(process.env.PREVIOUS_APK)
    : null;
  await page.route(origin + "/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    const contentType =
      {
        html: "text/html",
        js: "text/javascript",
        webp: "image/webp",
        png: "image/png",
        css: "text/css",
      }[path.split(".").pop()] || "application/json";
    if (assets)
      return route.fulfill({
        body: Buffer.from(assets["assets" + path]),
        contentType,
      });
    return route.fulfill({ path: "dist" + path, contentType });
  });
  await page.addInitScript(() => {
    window.prompt = (msg, val) => {
      if (msg === "tsuzuri-share:take") {
        const json = sessionStorage.getItem("share");
        sessionStorage.removeItem("share");
        return json || "";
      }
      if (msg.endsWith("open-note")) return "";
      if (msg.endsWith("status")) return "exact";
      return "ok";
    };
  });
  if (assets) {
    await page.goto(origin + "/index.html");
    await page.click(".quick-input");
    await page.fill("#note-title", "旧版から引継ぎ");
    await page.fill("#note-body", "更新前の本文です。");
    await page.selectOption("#note-book", "暮らし");
    await page.click('[data-act="finish"]');
    await page.waitForFunction(() => !document.querySelector("#panel").open);
  }
  assets = process.env.CURRENT_APK
    ? await apkFiles(process.env.CURRENT_APK)
    : null;
  await page.goto(origin + "/index.html");
  await page.waitForSelector(".card");
  if (process.env.PREVIOUS_APK) {
    await page.getByText("旧版から引継ぎ", { exact: true }).click();
    assert.equal(await page.inputValue("#note-body"), "更新前の本文です。");
    assert.equal(await page.textContent("#destination span"), "暮らし");
    await page.click('[data-act="finish"]');
  }
  const share = async (payload) =>
    page.evaluate((data) => {
      sessionStorage.setItem("share", JSON.stringify(data));
      dispatchEvent(new Event("tsuzuri-resume"));
    }, payload);
  await share({ body: "https://example.com/note" });
  await page.getByText(/リンクのみです/).waitFor();
  await page.click('#secondary [data-act="close-secondary"]');
  await share({
    title: "共有のテスト",
    body: "テスト本文",
    image: (await readFile("public/art/alpine.webp")).toString("base64"),
    type: "image/webp",
  });
  await page.click('[data-act="accept-share"]');
  await page.waitForSelector(".edit-images img");
  assert.equal(await page.inputValue("#note-body"), "テスト本文");
  await page.fill("#note-body", "長い本文のテストです。\n".repeat(120));
  await page.setViewportSize({ width: 360, height: 330 });
  await page.locator("#note-body").press("End");
  await page.keyboard.type("end");
  await page.click('[data-act="finish"]');
  await page.setViewportSize({ width: 360, height: 760 });
  await page.reload();
  await page.getByText("共有のテスト", { exact: true }).click();
  assert.equal(
    await page.inputValue("#note-body"),
    "長い本文のテストです。\n".repeat(120) + "end",
  );
  await page.waitForSelector(".edit-images img");
  assert.deepEqual(errors, []);
});
