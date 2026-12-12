import { validCatalog } from "./library.js";
import { unzipSync, zipSync, strToU8, strFromU8 } from "fflate";
import {
  all,
  blobFor,
  content,
  makeNote,
  addImage,
  scoped,
  db,
} from "./data.js";
import { inAndroidApp, saveAndroidZip } from "./android.js";
const parser = new DOMParser();
const field = (el, tag) => el.querySelector(tag)?.textContent || "";
const safeId = (id) => typeof id === "string" && /^[\w-]{1,150}$/.test(id);
const date = (v) =>
  Date.parse(
    v?.replace(
      /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/,
      "$1-$2-$3T$4:$5:$6Z",
    ),
  ) || Date.now();
async function key(text) {
  const bytes = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(text),
  );
  return (
    "imp-" +
    Array.from(new Uint8Array(bytes), (v) =>
      v.toString(16).padStart(2, "0"),
    ).join("")
  );
}
export async function backup(space, catalog = []) {
  const notes = await all(space),
    files = {},
    imageTypes = {};
  for (const n of notes)
    for (const snap of [n, ...n.history])
      for (const img of snap.images) {
        if (files["images/" + img.id]) continue;
        const blob = await blobFor(space, img.id);
        if (!blob)
          throw Error(
            "未取得の画像があります。同期完了後にバックアップしてください",
          );
        files["images/" + img.id] = new Uint8Array(await blob.arrayBuffer());
        imageTypes[img.id] = blob.type;
      }
  files["tsuzuri.json"] = strToU8(
    JSON.stringify({
      version: 1,
      catalog,
      imageTypes,
      notes: notes.map((n) => ({ ...content(n), history: n.history })),
    }),
  );
  const archive = zipSync(files);
  if (inAndroidApp) return saveAndroidZip(archive);
  const url = URL.createObjectURL(
      new Blob([archive], { type: "application/zip" }),
    ),
    a = document.createElement("a");
  a.href = url;
  a.download = "綴り-" + new Date().toISOString().slice(0, 10) + ".zip";
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
  return true;
}
function validate(n) {
  if (
    !safeId(n.id) ||
    !["title", "body", "book"].every((k) => typeof n[k] === "string") ||
    !["created", "updated"].every((k) => Number.isFinite(n[k])) ||
    !["pinned", "archived", "trash"].every((k) => typeof n[k] === "boolean") ||
    !Array.isArray(n.tags) ||
    !n.tags.every((t) => typeof t === "string") ||
    !Array.isArray(n.list) ||
    !n.list.every(
      (x) => typeof x.text === "string" && typeof x.done === "boolean",
    ) ||
    !Array.isArray(n.images) ||
    !n.images.every((x) => safeId(x.id) && typeof x.name === "string")
  )
    throw Error("バックアップのメモ形式を確認してください");
}
export async function readImport(file, space) {
  const notes = [],
    warnings = [],
    bytes = new Uint8Array(await file.arrayBuffer());
  async function attach(n, blob, name) {
    try {
      n.images.push(
        await addImage(space, new File([blob], name, { type: blob.type })),
      );
    } catch {
      warnings.push(n.title + "：" + name + " を取り込めませんでした");
    }
  }
  if (file.name.toLowerCase().endsWith(".enex")) {
    const doc = parser.parseFromString(strFromU8(bytes), "application/xml");
    if (
      doc.querySelector("parsererror") ||
      doc.documentElement.tagName !== "en-export"
    )
      throw Error("ENEX形式を確認してください");
    for (const el of doc.querySelectorAll("en-export > note")) {
      const title = field(el, "title"),
        created = field(el, "created"),
        book = file.name.replace(/\.enex$/i, "");
      const enml = field(el, "content");
      let body = parser.parseFromString(enml, "application/xml");
      if (body.querySelector("parsererror")) {
        body = parser.parseFromString(enml, "text/html");
        warnings.push(title + "：読み込み後に本文の書式を確認してください");
      }
      const list = Array.from(body.querySelectorAll("en-todo"), (x) => ({
        text: x.nextSibling?.textContent?.trim() || "項目",
        done: x.getAttribute("checked") === "true",
      }));
      body.querySelectorAll("br,div,p,li").forEach((x) => x.append("\n"));
      const n = makeNote({
        id: await key(
          "evernote|" +
            book +
            "|" +
            title +
            "|" +
            created +
            "|" +
            (field(el, "guid") || field(el, "content")),
        ),
        title,
        body: body.documentElement.textContent.trim(),
        list,
        book,
        tags: Array.from(el.querySelectorAll("tag"), (t) => t.textContent),
        created: date(created),
        updated: date(field(el, "updated") || created),
      });
      for (const r of el.querySelectorAll("resource")) {
        const mime = field(r, "mime"),
          name = field(r, "file-name") || mime;
        if (!mime.startsWith("image/")) {
          warnings.push(
            title + "：添付 " + name + " は元のENEXで保管してください",
          );
          continue;
        }
        try {
          const raw = atob(field(r, "data").replace(/\s/g, ""));
          await attach(
            n,
            new Blob([Uint8Array.from(raw, (c) => c.charCodeAt(0))], {
              type: mime,
            }),
            name,
          );
        } catch {
          warnings.push(title + "：" + name + " を読み込めませんでした");
        }
      }
      notes.push(n);
    }
  } else {
    const files = file.name.toLowerCase().endsWith(".zip")
      ? unzipSync(bytes)
      : { [file.name]: bytes };
    if (files["tsuzuri.json"]) {
      const data = JSON.parse(strFromU8(files["tsuzuri.json"]));
      if (data.version !== 1 || !Array.isArray(data.notes))
        throw Error("対応していないバックアップです");
      for (const n of data.notes) {
        for (const snap of [n, ...(n.history || [])]) {
          validate(snap);
          for (const image of snap.images) {
            const raw = files["images/" + image.id];
            if (!raw) throw Error("画像ファイルが不足しています");
            const blob = new Blob([raw], {
              type: data.imageTypes?.[image.id] || image.type || "image/webp",
            });
            if (blob.size > 500000)
              throw Error("バックアップ画像が上限を超えています");
            const bitmap = await createImageBitmap(blob);
            bitmap.close();
            await db.put("images", blob, scoped(space, image.id));
          }
        }
        notes.push(
          makeNote({ ...content(n), history: (n.history || []).map(content) }),
        );
      }
      return {
        notes,
        warnings,
        restore: true,
        catalog: validCatalog(data.catalog),
      };
    }
    for (const [path, raw] of Object.entries(files)) {
      if (!path.endsWith(".json")) continue;
      let k;
      try {
        k = JSON.parse(strFromU8(raw));
      } catch {
        continue;
      }
      if (
        !k ||
        typeof k !== "object" ||
        !(
          "textContent" in k ||
          "listContent" in k ||
          "attachments" in k ||
          "createdTimestampUsec" in k
        )
      )
        continue;
      const n = makeNote({
        id: await key(
          "keep|" +
            (k.serverId ||
              path.split("/").pop() + "|" + k.createdTimestampUsec),
        ),
        title: k.title || "",
        body: k.textContent || "",
        list: (k.listContent || []).map((x) => ({
          text: x.text || "",
          done: !!x.isChecked,
        })),
        book: "Google Keep",
        tags: (k.labels || []).map((l) => l.name),
        created: Number(k.createdTimestampUsec) / 1000 || Date.now(),
        updated: Number(k.userEditedTimestampUsec) / 1000 || Date.now(),
        pinned: !!k.isPinned,
        archived: !!k.isArchived,
        trash: !!k.isTrashed,
      });
      for (const a of k.attachments || []) {
        const name = a.filePath || "添付",
          data =
            files[path.slice(0, path.lastIndexOf("/") + 1) + name] ||
            files[name];
        if (!data || !(a.mimetype || a.mimeType)?.startsWith("image/"))
          warnings.push(
            (n.title || "無題") +
              "：" +
              name +
              " を元のファイルで確認してください",
          );
        else
          await attach(
            n,
            new Blob([data], { type: a.mimetype || a.mimeType }),
            name,
          );
      }
      notes.push(n);
    }
  }
  if (!notes.length)
    throw Error(
      "取り込めるメモがありません。ENEXまたはKeepのJSONを含むTakeout ZIPを選んでください",
    );
  return { notes, warnings, restore: false };
}
