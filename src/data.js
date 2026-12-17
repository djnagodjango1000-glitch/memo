import { openDB } from "idb";
import { validMemoColor } from "./memo-colors.js";
import { validReminder } from "./reminders.js";
export const db = await openDB("tsuzuri-library", 1, {
  upgrade(d) {
    for (const key of ["notes", "images", "prefs"]) d.createObjectStore(key);
  },
});
export const uid = () => crypto.randomUUID();
export const titleOf = (n) =>
  n.title.trim() || n.body.trim().split("\n")[0] || "無題のメモ";
export function makeNote(fields = {}) {
  const t = Date.now();
  return {
    id: uid(),
    title: "",
    body: "",
    book: "受信箱",
    sheet: "",
    reminder: null,
    tags: [],
    list: [],
    images: [],
    created: t,
    updated: t,
    pinned: false,
    archived: false,
    trash: false,
    history: [],
    base: null,
    dirty: true,
    edit: uid(),
    ...fields,
  };
}
export function content(n) {
  const {
    id,
    title,
    body,
    book,
    tags,
    list,
    images,
    created,
    updated,
    pinned,
    archived,
    trash,
  } = n;
  const color = validMemoColor(n.color);
  return structuredClone({
    id,
    title,
    body,
    book,
    sheet: typeof n.sheet === "string" ? n.sheet : "",
    ...(color ? { color } : {}),
    reminder: validReminder(n.reminder),
    tags,
    list,
    images,
    created,
    updated,
    pinned,
    archived,
    trash,
  });
}
export const scoped = (space, id) => space + "|" + id;
export async function all(space, store = "notes") {
  const prefix = scoped(space, "");
  return db.getAll(store, IDBKeyRange.bound(prefix, prefix + "\uffff"));
}
export async function seed(space) {
  if (space !== "local" || (await db.get("prefs", "seeded"))) return;
  const t = Date.now(),
    day = 86400000;
  const seeds = [
    [
      "上高地、朝の散策",
      "梓川沿いの小径を歩く。水面に映る穂高の山々と、朝靄の静けさを忘れないうちに。",
      "旅の記録",
      ["旅", "自然"],
      "alpine",
    ],
    [
      "週末の買いもの",
      "",
      "暮らし",
      ["買いもの"],
      null,
      ["コーヒー豆", "季節の果物", "読みかけの本のカバー", "オリーブオイル"],
    ],
    [
      "窓辺の植物ノート",
      "新しい葉が少しずつ開いてきた。水やりは土の表面が乾いてから。",
      "暮らし",
      ["植物", "観察"],
      "botanical",
    ],
    [
      "朝のコーヒーの淹れ方",
      "豆は15g、お湯は240ml。少し粗めに挽いて、ゆっくりと蒸らす。",
      "暮らし",
      ["コーヒー"],
      "coffee",
    ],
    [
      "次の旅で訪れたい場所",
      "尾道の坂道、金沢の古い本屋、松本の民藝店。気になった場所をここに集めておこう。",
      "旅の記録",
      ["旅", "アイデア"],
    ],
    [
      "読書の記録",
      "読み終えたあとも、ふと心に戻ってくる言葉がある。気に入った一節を書き留めておく。",
      "アイデア帳",
      ["読書"],
    ],
    [
      "小さな道具のアイデア",
      "日々の暮らしを少しだけ便利にするもの。手のひらに収まるノートと鉛筆。",
      "アイデア帳",
      ["アイデア"],
    ],
    ["来週の準備", "", "受信箱", [], null, ["予約を確認", "荷物をまとめる"]],
  ];
  const prepared = [];
  for (const [index, [title, body, book, tags, art, list]] of seeds.entries()) {
    const n = makeNote({
      id: "sample-" + index,
      title,
      body,
      book,
      tags,
      pinned: index < 3,
      created: t - index * day,
      updated: t - index * day,
      list: (list || []).map((text, i) => ({ text, done: i === 0 })),
      sample: true,
    });
    if (art) {
      const res = await fetch("/art/" + art + ".webp");
      if (!res.ok) throw Error("見本画像を読み込めません");
      const blob = await res.blob(),
        id = "sample-" + art;
      await db.put("images", blob, scoped(space, id));
      n.images = [{ id, name: title + ".webp" }];
    }
    prepared.push(n);
  }
  const tx = db.transaction(["notes", "prefs"], "readwrite");
  for (const n of prepared) tx.objectStore("notes").put(n, scoped(space, n.id));
  tx.objectStore("prefs").put(true, "seeded");
  await tx.done;
}
export async function blobFor(space, id) {
  return db.get("images", scoped(space, id));
}
export async function addImage(space, blob) {
  const valid = [
    "image/png",
    "image/jpeg",
    "image/webp",
    "image/gif",
    "image/avif",
  ];
  if (!valid.includes(blob.type))
    throw Error("PNG、JPEG、WebP、GIF、AVIFの画像を選んでください");
  const img = await createImageBitmap(blob);
  try {
    let result = blob;
    if (blob.size > 500000) {
      let side = Math.min(2400, Math.max(img.width, img.height));
      do {
        const scale = side / Math.max(img.width, img.height),
          c = document.createElement("canvas");
        c.width = Math.max(1, Math.round(img.width * scale));
        c.height = Math.max(1, Math.round(img.height * scale));
        c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
        result = await new Promise((resolve) =>
          c.toBlob(resolve, "image/webp", 0.86),
        );
        if (!result) throw Error("画像を変換できませんでした");
        side = Math.floor(side * 0.8);
      } while (result.size > 500000 && side > 0);
    }
    if (result.size > 500000) throw Error("画像サイズが大きすぎます");
    const hash = await crypto.subtle.digest(
      "SHA-256",
      await result.arrayBuffer(),
    );
    const id = Array.from(new Uint8Array(hash), (x) =>
      x.toString(16).padStart(2, "0"),
    ).join("");
    await db.put("images", result, scoped(space, id));
    return { id, name: blob.name || "写真" };
  } finally {
    img.close();
  }
}
