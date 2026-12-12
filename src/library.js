import { esc, ico } from "./ui.js";

export const fold = (value) =>
  value
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[ァ-ヶ]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 96));
export const sameName = (a, b) => fold(a.trim()) === fold(b.trim());
export const symbols = [
  "notebook",
  "inbox",
  "leaf",
  "feather",
  "book-open",
  "camera",
  "bell",
  "check-square",
  "lightbulb",
  "mountain",
  "house",
  "coffee",
];
export const colors = [
  "#778180",
  "#527874",
  "#997692",
  "#ae7935",
  "#576785",
  "#a55b4c",
  "#678256",
];
const initial = new Map([
  ["受信箱", [0, 1]],
  ["暮らし", [2, 10]],
  ["旅の記録", [1, 9]],
  ["アイデア帳", [3, 8]],
]);
export function styleOf(name, catalog) {
  const entry = catalog.find((b) => b.name === name);
  return [
    entry?.color ??
      initial.get(name)?.[0] ??
      name.codePointAt(0) % colors.length,
    entry?.symbol ?? initial.get(name)?.[1] ?? 0,
  ];
}
export function coverOf(name, catalog) {
  const [c, s] = styleOf(name, catalog);
  return (
    '<span class="binding" style="--cloth:' +
    colors[c] +
    '">' +
    ico(symbols[s]) +
    "</span>"
  );
}
export function validCatalog(rows) {
  if (!Array.isArray(rows)) return [];
  return rows
    .filter(
      (b) =>
        b &&
        typeof b.name === "string" &&
        b.name.trim() &&
        b.name.length <= 200,
    )
    .map((b) => ({
      name: b.name,
      color: Number.isInteger(b.color) && colors[b.color] ? b.color : 0,
      symbol: Number.isInteger(b.symbol) && symbols[b.symbol] ? b.symbol : 0,
      sheets: Array.isArray(b.sheets)
        ? b.sheets.filter((s) => typeof s === "string" && s.trim())
        : [],
    }));
}
export function mergeCatalog(rows, other) {
  const merged = new Map(rows.map((b) => [b.name, b]));
  for (const b of other) {
    const old = merged.get(b.name);
    if (!old) merged.set(b.name, b);
    else old.sheets = [...new Set([...old.sheets, ...b.sheets])];
  }
  return [...merged.values()];
}
export function styleInputs(name, catalog) {
  const [c, s] = styleOf(name, catalog);
  return (
    '<fieldset class="choices"><legend>表紙の色</legend>' +
    colors
      .map(
        (v, i) =>
          '<label><input type="radio" name="cloth" value="' +
          i +
          '" ' +
          (c === i ? "checked" : "") +
          ' aria-label="' +
          ["灰", "青緑", "藤", "山吹", "藍", "朱", "若草"][i] +
          '"><span style="background:' +
          v +
          '"></span></label>',
      )
      .join("") +
    '</fieldset><fieldset class="choices"><legend>アイコン</legend>' +
    symbols
      .map(
        (v, i) =>
          '<label><input type="radio" name="symbol" value="' +
          i +
          '" ' +
          (s === i ? "checked" : "") +
          ' aria-label="' +
          [
            "ノート",
            "受信箱",
            "葉",
            "羽",
            "本",
            "カメラ",
            "ベル",
            "チェック",
            "電球",
            "山",
            "家",
            "コーヒー",
          ][i] +
          '"><span>' +
          ico(v) +
          "</span></label>",
      )
      .join("") +
    "</fieldset>"
  );
}
export function bookOptions(names, catalog, selected) {
  return names
    .map(
      (b) =>
        '<button type="button" class="pick-row" data-book="' +
        esc(b) +
        '">' +
        coverOf(b, catalog) +
        "<strong>" +
        esc(b) +
        "</strong>" +
        ico(b === selected ? "check" : "chevron-right") +
        "</button>",
    )
    .join("");
}
export function shelf(names, catalog, book, sheets, sheet) {
  return (
    '<div class="shelf">' +
    names
      .map(
        (b) =>
          '<button data-view="b:' +
          esc(b) +
          '" aria-pressed="' +
          (book === b) +
          '">' +
          coverOf(b, catalog) +
          "<span>" +
          esc(b) +
          "</span></button>",
      )
      .join("") +
    '<button data-act="add-book"><span class="binding create">' +
    ico("plus") +
    "</span>追加</button></div>" +
    '<div class="shelf-heading"><h2>' +
    esc(book) +
    '</h2><button data-act="manage-book">' +
    ico("settings-2") +
    " 管理</button></div>" +
    '<div class="sheet-tabs"><button data-view="b:' +
    esc(book) +
    '" aria-pressed="' +
    !sheet +
    '">すべて</button>' +
    sheets
      .map(
        (s) =>
          '<button aria-pressed="' +
          (s === sheet) +
          '" data-view="s:' +
          esc(JSON.stringify([book, s])) +
          '">' +
          esc(s) +
          "</button>",
      )
      .join("") +
    '<button data-act="add-sheet">' +
    ico("plus") +
    " シート</button></div>"
  );
}
