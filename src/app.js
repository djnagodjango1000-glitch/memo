import {
  reminderSounds,
  reminderRecords,
  occurrence,
  updateAndroidAlarms,
  androidReminder,
  previewReminderSound,
  localDateParts,
} from "./reminders.js";
import { inAndroidApp } from "./android.js";
import "./style.css";
import "./journal.css";
import "./memo.css";
import { memoColors, memoColor, validMemoColor } from "./memo-colors.js";
import { openGallery } from "./gallery.js";
import {
  fold,
  sameName,
  styleOf,
  coverOf,
  styleInputs,
  bookOptions,
  shelf,
  validCatalog,
  mergeCatalog,
} from "./library.js";
import {
  db,
  all,
  seed,
  uid,
  scoped,
  makeNote,
  content,
  titleOf,
  blobFor,
  addImage,
} from "./data.js";
import { readImport, backup } from "./transfer.js";
import { ico, esc, btn, $, dialog, second, pop, toast, head } from "./ui.js";

const configuredFirebase =
  localStorage.getItem("firebase-config") ||
  import.meta.env.VITE_FIREBASE_CONFIG;
let waitingForAccount = !!configuredFirebase;

let space = "local",
  notes = [],
  section = "all",
  query = "",
  layout = localStorage.getItem("layout") || "list",
  order = "new",
  filter = "all",
  tagSet = [],
  books = [],
  urls = new Map(),
  sync,
  auth,
  user,
  syncText = "端末に保存",
  editor = null,
  editorRev = null,
  sessionHistory = false,
  editorQueue = Promise.resolve(),
  reminderNotes = [],
  extraBooks = [],
  extraTags = [];
const viewNames = {
  all: "すべてのメモ",
  pin: "ピン留め",
  remind: "リマインダー",
  archive: "アーカイブ",
  trash: "ゴミ箱",
};
const navIcons = {
  all: "layers",
  pin: "pin",
  remind: "bell",
  archive: "archive",
  trash: "trash-2",
};
const colorClass = (t) =>
  ["sage", "sand", "rose", "lilac", "blue"][
    [...t].reduce((s, c) => s + c.codePointAt(0), 0) % 5
  ];
const dateFmt = new Intl.DateTimeFormat("ja-JP", {
  month: "short",
  day: "numeric",
});
const shortDate = (t) => dateFmt.format(t);
let catalog = [],
  recentBooks = [],
  pageSize = 40,
  selection = null,
  sheetIndex = new Map();
const searchIndex = new WeakMap();
function searchText(n) {
  if (!searchIndex.has(n))
    searchIndex.set(
      n,
      fold(
        [
          n.title,
          n.body,
          ...n.tags,
          n.book,
          n.sheet,
          ...n.list.map((x) => x.text),
        ].join("\n"),
      ),
    );
  return searchIndex.get(n);
}
const fullDate = (t) => new Date(t).toLocaleString("ja-JP");

const inbox = "受信箱";
const sheetView = (book, sheet) => "s:" + JSON.stringify([book, sheet]);
const currentSheet = () =>
  section.startsWith("s:") ? JSON.parse(section.slice(2)) : null;
const currentBook = () =>
  currentSheet()?.[0] || (section.startsWith("b:") ? section.slice(2) : inbox);
const currentTitle = () =>
  viewNames[section] || currentSheet()?.[1] || section.slice(2);
function sheetsFor(book) {
  return sheetIndex.get(book) || [];
}
function rebuildIndex() {
  const map = new Map(catalog.map((b) => [b.name, new Set(b.sheets)]));
  for (const n of notes) {
    if (n.trash || !n.sheet) continue;
    if (!map.has(n.book)) map.set(n.book, new Set());
    map.get(n.book).add(n.sheet);
  }
  sheetIndex = new Map([...map].map(([key, values]) => [key, [...values]]));
}
const option = (value, label, selected) =>
  '<option value="' +
  esc(value) +
  '"' +
  (selected ? " selected" : "") +
  ">" +
  esc(label) +
  "</option>";
let notificationNote;

function matches(n) {
  if (section === "trash") return n.trash;
  if (n.trash) return false;
  if (section === "archive") return n.archived;
  if (section === "remind") return !!n.reminder;
  const sheet = currentSheet();
  if (sheet)
    return (
      (!n.archived || !!query.trim()) &&
      n.book === sheet[0] &&
      n.sheet === sheet[1]
    );
  if (section === "all" && query.trim()) return true;
  if (n.archived) return false;
  if (section === "pin") return n.pinned;
  if (section.startsWith("b:")) return n.book === section.slice(2);
  if (section.startsWith("t:")) return n.tags.includes(section.slice(2));
  return true;
}
function selected() {
  const q = fold(query.trim());
  return notes
    .filter(
      (n) =>
        matches(n) &&
        (!q || searchText(n).includes(q)) &&
        (filter === "all" || (filter === "image" ? n.images : n.list).length),
    )
    .sort((a, b) =>
      order === "name"
        ? titleOf(a).localeCompare(titleOf(b), "ja")
        : order === "old"
          ? a.updated - b.updated
          : b.updated - a.updated,
    );
}
async function reload() {
  const here = space;
  const [data, extras, tags, stored, recent] = await Promise.all([
    all(here),
    ...["books", "tags", "catalog", "recent"].map((k) =>
      db.get("prefs", scoped(here, k)),
    ),
  ]);
  if (space !== here) return;
  notes = data;
  reminderNotes = notes.filter((n) => n.reminder && !n.trash);
  extraBooks = extras || [];
  extraTags = tags || [];
  catalog = validCatalog(stored);
  recentBooks = recent || [];
  books = [
    ...new Set([
      ...catalog.map((b) => b.name),
      inbox,
      ...extraBooks,
      ...notes.map((n) => n.book),
    ]),
  ];
  rebuildIndex();
  if (!waitingForAccount) updateAndroidAlarms(space, reminderNotes);
  tagSet = [
    ...new Set([
      ...notes.filter((n) => !n.trash).flatMap((n) => n.tags),
      ...extraTags,
    ]),
  ];
}
function nav() {
  const links = Object.entries(viewNames)
    .map(
      ([k, v]) =>
        '<button class="nav-row ' +
        (k === section ? "active" : "") +
        '" data-view="' +
        k +
        '">' +
        ico(navIcons[k]) +
        "<span>" +
        v +
        "</span>" +
        (k === "all"
          ? "<small>" +
            notes.filter((n) => !n.trash && !n.archived).length +
            "</small>"
          : "") +
        "</button>",
    )
    .join("");
  $("#sidebar").innerHTML =
    '<div class="brand"><div class="brand-mark">' +
    '<img src="/icon-192.png" alt="">' +
    '</div><b>綴り</b><em>TSUZURI</em></div><button class="new" data-act="new-inbox">' +
    ico("plus") +
    ' 新しいメモ</button><nav><div class="nav-label">ライブラリ</div>' +
    links +
    '<div class="nav-label ruled">ノートブック' +
    btn("add-book", "plus", "ノートブックを追加") +
    "</div>" +
    books
      .map(
        (b) =>
          '<button class="nav-row book ' +
          (section === "b:" + b ? "active" : "") +
          '" data-view="b:' +
          esc(b) +
          '">' +
          coverOf(b, catalog) +
          "<span>" +
          esc(b) +
          "</span></button>" +
          sheetsFor(b)
            .map(
              (sheet) =>
                '<button class="nav-row sheet ' +
                (section === sheetView(b, sheet) ? "active" : "") +
                '" data-view="' +
                esc(sheetView(b, sheet)) +
                '">' +
                ico("file-text") +
                "<span>" +
                esc(sheet) +
                "</span></button>",
            )
            .join(""),
      )
      .join("") +
    '<div class="nav-label ruled">タグ' +
    btn("add-tag", "plus", "タグを追加") +
    '</div><div class="side-tags">' +
    tagSet
      .map(
        (t) =>
          '<button class="side-tag ' +
          (section === "t:" + t ? "chosen" : "") +
          '" data-view="t:' +
          esc(t) +
          '"><span>#</span> ' +
          esc(t) +
          "</button>",
      )
      .join("") +
    '</div></nav><div class="side-foot"><button data-act="settings">' +
    ico("settings-2") +
    " 設定・データ管理</button></div>";
}
function shell() {
  $("#app").innerHTML =
    '<aside id="sidebar"></aside><button class="scrim" data-act="menu" aria-label="ナビゲーションを閉じる"></button><main><header><div class="head-left">' +
    btn("menu", "menu", "メニュー") +
    '<label class="search">' +
    ico("search") +
    '<input id="search" aria-label="メモを検索" placeholder="メモを検索…" autocomplete="off"><kbd>/</kbd></label></div><button class="status" data-act="settings">' +
    ico("hard-drive") +
    '<span id="sync-state"></span></button></header><div class="page"><div id="shelf"></div><div id="breadcrumbs"></div><div class="title-row"><h1 id="heading"></h1><button class="select-btn" data-act="select">選択</button><div class="view-switch"><button data-act="grid" aria-label="グリッド表示">' +
    ico("layout-grid") +
    '</button><button data-act="list" aria-label="リスト表示">' +
    ico("list") +
    '</button></div></div><div class="quick"><button class="quick-input" data-act="new"><span class="quick-icon">' +
    ico("pencil-line") +
    '</span>メモを書く</button><div class="quick-tools">' +
    btn("new-check", "list-checks", "チェックリストを作成") +
    btn("new-image", "image", "画像を追加") +
    btn("new-camera", "camera", "写真を撮る") +
    '</div></div><div class="controls"><div class="filters"><button data-filter="all">すべて</button><button data-filter="image">' +
    ico("image") +
    ' 画像</button><button data-filter="list">' +
    ico("list-checks") +
    ' リスト</button></div><label class="sort">' +
    ico("arrow-up-down") +
    '<select id="sort" aria-label="並び順"><option value="new">更新日順</option><option value="old">古い順</option><option value="name">タイトル順</option></select>' +
    ico("chevron-down") +
    '</label></div><div id="batch"></div><div id="due"></div><div id="cards"></div></div>' +
    '<nav id="dock"><button data-view="all">' +
    ico("layers") +
    'メモ</button><button data-act="shelf">' +
    ico("book-open") +
    'ノート</button><button data-view="remind">' +
    ico("bell") +
    '通知</button><button data-act="new">' +
    ico("pencil-line") +
    "メモを書く</button></nav></main>";
  $("#search").value = query;
  $("#search").oninput = (e) => {
    query = e.target.value;
    if (selection) selection.clear();
    pageSize = 40;
    draw(false);
  };
  $("#sort").value = order;
  $("#sort").onchange = (e) => {
    order = e.target.value;
    draw();
  };
  setStatus(syncText);
}
function setStatus(s) {
  syncText = s;
  const el = $("#sync-state");
  const info = $("#sync-info");
  if (info) info.textContent = s;
  if (el) {
    el.textContent = !navigator.onLine ? "オフライン" : s;
    el.parentElement.title = s;
  }
}
function checkList(n) {
  return (
    '<div class="checklist">' +
    n.list
      .slice(0, n.images.length ? 2 : 4)
      .map(
        (l, i) =>
          '<button data-check="' +
          esc(n.id) +
          '" data-index="' +
          i +
          '" aria-pressed="' +
          l.done +
          '" class="check-row ' +
          (l.done ? "done" : "") +
          '"><span class="checkbox">' +
          (l.done ? ico("check") : "") +
          "</span><span>" +
          highlight(l.text.slice(0, 160)) +
          "</span></button>",
      )
      .join("") +
    "</div>"
  );
}
function highlight(text) {
  if (!query) return esc(text);
  const q = fold(query.trim());
  if (!q) return esc(text);
  const i = fold(text).indexOf(q);
  if (i < 0) return esc(text);
  return (
    esc(text.slice(0, i)) +
    "<mark>" +
    esc(text.slice(i, i + q.length)) +
    "</mark>" +
    esc(text.slice(i + q.length))
  );
}
function card(n) {
  const id = esc(n.id),
    tag = n.tags
      .slice(0, 3)
      .map(
        (t) =>
          '<button class="chip ' +
          colorClass(t) +
          '" data-view="t:' +
          esc(t) +
          '">' +
          esc(t) +
          "</button>",
      )
      .join("");
  let b = n.body;
  const at = query ? fold(b).indexOf(fold(query.trim())) : -1;
  if (at > 30) b = "…" + b.slice(at - 20);
  if (!query && !n.title.trim()) b = b.trim().split("\n").slice(1).join("\n");
  return (
    '<article class="card ' +
    (n.images.length ? "has-image" : "text-card") +
    (selection?.has(n.id) ? " marked" : "") +
    '" data-color="' +
    memoColor(n) +
    '" tabindex="0"' +
    (selection
      ? ' role="checkbox" aria-checked="' + selection.has(n.id) + '"'
      : ' role="group"') +
    ' aria-label="' +
    esc(titleOf(n).slice(0, 150)) +
    '" data-id="' +
    id +
    '">' +
    (selection
      ? '<span class="tick" aria-hidden="true">' +
        (selection.has(n.id) ? ico("check") : "") +
        "</span>"
      : "") +
    (n.images.length
      ? '<div class="cover"><img data-img="' +
        esc(n.images[0].id) +
        '" alt="' +
        esc(n.images[0].name) +
        '">' +
        (n.images.length > 1
          ? '<span class="image-count" aria-label="画像' +
            n.images.length +
            '枚">' +
            ico("image") +
            n.images.length +
            "</span>"
          : "") +
        "</div>"
      : "") +
    '<button class="card-pin ' +
    (n.pinned ? "pinned" : "") +
    '" data-pin="' +
    id +
    '" title="ピン留めを切り替え" aria-label="ピン留めを切り替え">' +
    ico("pin") +
    '</button><div class="card-inner"><div class="bookline">' +
    (n.archived ? "保管済み · " : "") +
    ico("notebook") +
    esc(n.book + (n.sheet ? " › " + n.sheet : "")) +
    "</div><h3>" +
    highlight(titleOf(n).slice(0, 150)) +
    "</h3>" +
    (n.list.length
      ? checkList(n)
      : b
        ? "<p>" + highlight(b.slice(0, 320)) + "</p>"
        : "") +
    (n.reminder
      ? '<div class="reminder-line">' +
        ico("bell") +
        esc(fullDate(occurrence(n.reminder, Date.now()))) +
        "</div>"
      : "") +
    '<div class="card-bottom"><div class="chips">' +
    tag +
    "</div><time>" +
    shortDate(n.updated) +
    "</time></div></div></article>"
  );
}
const visibleImages = new IntersectionObserver(
  (entries) => {
    for (const entry of entries)
      if (entry.isIntersecting) {
        visibleImages.unobserve(entry.target);
        loadImage(entry.target).catch((e) => toast(e.message));
      }
  },
  { rootMargin: "380px" },
);
async function loadImage(img) {
  const here = space,
    k = img.dataset.img,
    key = scoped(here, k);
  if (!urls.has(key)) {
    const blob = await blobFor(here, k);
    if (!blob || !img.isConnected || space !== here) return;
    if (!urls.has(key)) urls.set(key, URL.createObjectURL(blob));
  }
  img.src = urls.get(key);
  return true;
}
function hydrate(root = document) {
  if (root === document) visibleImages.disconnect();
  for (const img of root.querySelectorAll("img[data-img]")) {
    if (img.closest(".card")) visibleImages.observe(img);
    else loadImage(img).catch((e) => toast(e.message));
  }
  if (urls.size > 64) {
    const used = new Set(
      [...document.querySelectorAll("img[data-img]")].map((img) =>
        scoped(space, img.dataset.img),
      ),
    );
    for (const [key, url] of urls)
      if (!used.has(key)) {
        URL.revokeObjectURL(url);
        urls.delete(key);
      }
  }
}
const inLibrary = () => section.startsWith("b:") || !!currentSheet();
function draw(includeNav = true) {
  if (includeNav) nav();
  drawTools();
  $("#heading").textContent = currentTitle();
  $("#heading").classList.toggle("home", section === "all");
  $("#search").placeholder = inLibrary() ? "この中を検索…" : "メモを検索…";
  $("#breadcrumbs").innerHTML = currentSheet()
    ? '<button data-view="b:' +
      esc(currentBook()) +
      '">' +
      esc(currentBook()) +
      "</button> › シート"
    : "";
  $(".quick-input").title =
    "保存先：" +
    currentBook() +
    (currentSheet() ? " › " + currentSheet()[1] : "");
  $(".quick").hidden = ["trash", "archive", "remind"].includes(section);
  document
    .querySelectorAll("[data-filter]")
    .forEach((b) => b.classList.toggle("active", b.dataset.filter === filter));
  document
    .querySelectorAll(".view-switch button")
    .forEach((b) => b.classList.toggle("active", b.dataset.act === layout));
  const rows = selected(),
    groups =
      section === "all" && !query && filter === "all"
        ? [
            ["ピン留め", "pin", rows.filter((n) => n.pinned)],
            ["最近のメモ", "clock-3", rows.filter((n) => !n.pinned)],
          ]
        : [[query ? "検索結果" : currentTitle(), "notebook", rows]];
  let remaining = pageSize;
  $("#cards").innerHTML = rows.length
    ? groups
        .map(([name, icon, items]) => {
          const visible = items.slice(0, remaining);
          remaining -= visible.length;
          return [name, icon, visible, items.length];
        })
        .filter((g) => g[2].length)
        .map(
          ([name, icon, items, total]) =>
            '<section class="group"><div class="group-head">' +
            ico(icon) +
            "<h2>" +
            esc(name) +
            "</h2><small>" +
            total +
            '</small><i></i></div><div class="cards ' +
            layout +
            '">' +
            items.map(card).join("") +
            "</div></section>",
        )
        .join("")
    : '<div class="empty">' +
      ico("notebook") +
      "<h2>メモはありません</h2><p>" +
      (query
        ? "別のキーワードで検索してください。"
        : "「メモを書く」から作成できます。") +
      "</p></div>";
  if (rows.length > pageSize)
    $("#cards").insertAdjacentHTML(
      "beforeend",
      '<button class="secondary more" data-act="more">続きを表示（残り' +
        (rows.length - pageSize) +
        "件）</button>",
    );
  hydrate();
}
function view(v) {
  selection = null;
  pageSize = 40;
  section = v;
  query = "";
  filter = "all";
  $("#search").value = "";
  document.body.classList.remove("menu-open");
  draw();
  window.scrollTo(0, 0);
}
async function refresh() {
  await reload();
  if (!editor) draw();
  await openNotificationNote();
}

async function change(id, fn) {
  await editorQueue;
  const tx = db.transaction("notes", "readwrite"),
    key = scoped(space, id),
    n = await tx.store.get(key);
  if (!n) return;
  fn(n);
  n.dirty = true;
  n.edit = uid();
  n.updated = Date.now();
  await tx.store.put(n, key);
  await tx.done;
  if (editor?.id === id) editorRev = n.edit;
  if (sync) {
    setStatus("同期待ち");
    sync.schedule();
  }
  await refresh();
}
function field(label, html) {
  return '<label class="field"><span>' + label + "</span>" + html + "</label>";
}
async function startEditor(n, mode) {
  if (editor) await finish();
  undoStack = [];
  redoStack = [];
  lastField = null;
  editor = structuredClone(
    n ||
      makeNote({
        book: mode === "inbox" ? inbox : currentBook(),
        sheet: mode === "inbox" ? "" : currentSheet()?.[1] || "",
        tags: section.startsWith("t:") ? [section.slice(2)] : [],
      }),
  );
  editor.newSession = !n;
  editorRev = n?.edit || null;
  sessionHistory = false;
  if (mode === "check" && !editor.list.length)
    editor.list.push({ text: "", done: false });
  renderEditor();
  if (mode === "image" || mode === "camera") $("#" + mode).click();
  else if (!n) (mode === "check" ? $(".item-text") : $("#note-body")).focus();
}
function renderEditor() {
  const n = editor;
  dialog.classList.add("note-dialog");
  if (!dialog.open && matchMedia("(min-width:1160px)").matches) {
    dialog.classList.add("split");
    dialog.show();
  }
  pop(
    dialog,
    '<div class="dlg-head"><div class="editor-label">' +
      ico("notebook-pen") +
      (editorRev ? " メモ" : " 新規メモ") +
      '</div><div class="actions">' +
      btn("reminder", "bell", "リマインダー") +
      btn("history", "history", "編集履歴") +
      btn("toggle-pin", "pin", n.pinned ? "ピンを外す" : "ピン留め").replace(
        "<button",
        '<button aria-pressed="' + n.pinned + '"',
      ) +
      btn("close-panel", "x", "閉じる").replace(
        "<button",
        "<button autofocus",
      ) +
      '</div></div><div class="editor"><input id="note-title" class="note-title" placeholder="タイトル" aria-label="タイトル" value="' +
      esc(n.title) +
      '"><textarea id="note-body" placeholder="ここに書きはじめる…" aria-label="本文">' +
      esc(n.body) +
      '</textarea><div id="edit-list">' +
      n.list
        .map(
          (l, i) =>
            '<div class="edit-item"><input type="checkbox" class="item-check" aria-label="完了" data-i="' +
            i +
            '" ' +
            (l.done ? "checked" : "") +
            '><input class="item-text" aria-label="項目" data-i="' +
            i +
            '" value="' +
            esc(l.text) +
            '" placeholder="項目を入力">' +
            (n.list.length > 1
              ? btn("lift-" + i, "arrow-left", "上へ移動").replace(
                  "<button",
                  i ? "<button" : "<button disabled",
                ) +
                btn("lower-" + i, "arrow-left", "下へ移動").replace(
                  "<button",
                  i === n.list.length - 1 ? "<button disabled" : "<button",
                )
              : "") +
            btn("del-item-" + i, "x", "項目を削除") +
            "</div>",
        )
        .join("") +
      '</div><div class="edit-images">' +
      n.images
        .map(
          (a, i) =>
            '<figure><button data-act="zoom-' +
            i +
            '" title="画像を開く" aria-label="画像 ' +
            (i + 1) +
            " / " +
            n.images.length +
            ' を開く"><img data-img="' +
            esc(a.id) +
            '" alt="' +
            esc(a.name) +
            '"></button>' +
            btn("del-image-" + i, "x", "画像を外す") +
            "</figure>",
        )
        .join("") +
      '</div><div class="edit-tools"><button data-act="item">' +
      ico("list-checks") +
      ' 項目</button><button data-act="image">' +
      ico("image") +
      ' 画像</button><button data-act="camera">' +
      ico("camera") +
      ' 撮影</button></div><input hidden type="file" accept="image/*" id="image" multiple><input hidden type="file" accept="image/*" capture="environment" id="camera"><div class="metadata">' +
      '<button id="destination" data-act="choose-book">' +
      ico("folder-input") +
      "<span>" +
      esc(n.book + (n.sheet ? " › " + n.sheet : "")) +
      "</span>" +
      ico("chevron-down") +
      "</button>" +
      '<details class="tags"><summary>' +
      ico("tag") +
      esc(n.tags.join("、") || "タグを追加") +
      "</summary>" +
      field(
        "タグ（カンマ区切り）",
        '<input id="note-tags" value="' + esc(n.tags.join(", ")) + '">',
      ) +
      '</details><button type="button" class="secondary memo-color-control" id="note-color" data-act="note-color" data-color="' +
      memoColor(n) +
      '">' +
      ico("palette") +
      ' メモの色<span class="memo-swatch" aria-hidden="true"></span></button></div>' +
      '<details class="note-options"><summary>' +
      ico("ellipsis") +
      ' その他の操作</summary><div class="note-operations">' +
      editorTools(n) +
      "</div></details>" +
      (n.reminder
        ? '<button class="secondary reminder-summary" data-act="reminder">' +
          ico("bell") +
          esc(fullDate(occurrence(n.reminder, Date.now()))) +
          "</button>"
        : "") +
      '</div><div class="dlg-foot"><div class="actions">' +
      btn("undo", "rotate-ccw", "元に戻す") +
      btn("redo", "rotate-ccw", "やり直す") +
      '</div><span id="saved">' +
      (editorRev ? "端末に保存済み" : "新しいメモ") +
      '</span><button class="primary" data-act="finish">完了</button></div>',
  );
  updateUndo();
  const body = $("#note-body");
  body.rows = 2;
  dialog
    .querySelector(".editor")
    .insertBefore($("#destination"), $("#edit-list"));
  const summary = $(".reminder-summary");
  if (summary) $("#destination").after(summary);
  fitBody();
  hydrate(dialog);
  dialog
    .querySelectorAll("input[type=file]")
    .forEach(
      (el) =>
        (el.onchange = () =>
          attachFiles([...el.files]).catch((e) => toast(e.message))),
    );
}
function editorTools(n) {
  return (
    '<button data-act="archive" class="archive-action" title="' +
    (n.archived
      ? "一覧に戻す"
      : "普段の一覧から外して、アーカイブに保管します") +
    '">' +
    ico("archive") +
    (n.archived ? "一覧に戻す" : "アーカイブ") +
    "</button>" +
    btn(
      "trash",
      n.trash ? "rotate-ccw" : "trash-2",
      n.trash ? "ゴミ箱から戻す" : "ゴミ箱に移動",
    ) +
    ""
  );
}
function fitBody() {
  const body = $("#note-body");
  if (!body) return;
  const wrap = $(".editor"),
    scroll = wrap.scrollTop;
  body.style.height = "auto";
  body.style.height = body.scrollHeight + 2 + "px";
  wrap.scrollTop = scroll;
  if (
    document.activeElement === body &&
    body.selectionEnd === body.value.length
  ) {
    const excess =
      body.getBoundingClientRect().bottom - wrap.getBoundingClientRect().bottom;
    if (excess > 0) wrap.scrollTop += excess + 6;
  }
}
function readEditor() {
  editor.title = $("#note-title").value;
  editor.body = $("#note-body").value;
  editor.tags = [
    ...new Set(
      $("#note-tags")
        .value.split(/[,、]/)
        .map((x) => x.trim())
        .filter(Boolean),
    ),
  ];
  $(".tags summary").innerHTML =
    ico("tag") + esc(editor.tags.join("、") || "タグを追加");
  dialog
    .querySelectorAll(".item-text")
    .forEach((el) => (editor.list[el.dataset.i].text = el.value));
  dialog
    .querySelectorAll(".item-check")
    .forEach((el) => (editor.list[el.dataset.i].done = el.checked));
}
function saveEditor() {
  if (!editor) return editorQueue;
  const working = editor,
    snapshot = content(editor),
    here = space;
  if (
    !editorRev &&
    !snapshot.title &&
    !snapshot.body &&
    !snapshot.images.length &&
    !snapshot.list.some((x) => x.text) &&
    !snapshot.tags.length &&
    !snapshot.pinned &&
    !snapshot.reminder &&
    !working.hasContent
  )
    return editorQueue;
  working.hasContent = true;
  // If the DB is slower than typing, commit only the latest queued snapshot.
  const token = Symbol();
  working.pending = token;
  $("#saved").textContent = "保存中…";
  editorQueue = editorQueue
    .catch(() => {})
    .then(async () => {
      if (working.pending !== token) return;
      const tx = db.transaction("notes", "readwrite"),
        k = scoped(here, working.id),
        prior = await tx.store.get(k);
      let n = {
        ...snapshot,
        id: working.id,
        history: prior?.history || [],
        base: prior?.base || null,
      };
      if (prior && prior.edit !== editorRev) {
        n.id = uid();
        working.id = n.id;
        n.base = null;
        n.title = (n.title || "無題") + "（競合コピー）";
        working.title = n.title;
      } else if (prior && !sessionHistory) {
        n.history = [content(prior), ...prior.history].slice(0, 20);
        sessionHistory = true;
      }
      n.dirty = true;
      n.edit = uid();
      n.updated = Date.now();
      await tx.store.put(n, scoped(here, n.id));
      await tx.done;
      editorRev = n.edit;
      working.history = n.history;
      if (working.pending === token && $("#saved"))
        $("#saved").textContent = "端末に保存済み";
      if (sync) {
        setStatus("同期待ち");
        sync.schedule();
      }
      if (n.reminder || prior?.reminder) {
        const ix = notes.findIndex((note) => note.id === n.id);
        if (ix >= 0) notes[ix] = n;
        else notes.push(n);
        reminderNotes = notes.filter((n) => n.reminder && !n.trash);
        if (!waitingForAccount) updateAndroidAlarms(here, reminderNotes);
      }
    })
    .catch((e) => {
      toast("端末への保存に失敗：" + e.message);
      if ($("#saved")) $("#saved").textContent = "保存エラー";
      throw e;
    });
  return editorQueue;
}
let pendingImages = Promise.resolve();
function attachFiles(files) {
  const target = editor;
  pendingImages = pendingImages
    .catch(() => {})
    .then(() => importImages(files, target));
  return pendingImages;
}
async function importImages(files, target) {
  if (!files.length || editor !== target) return;
  for (const file of files) {
    const a = await addImage(space, file);
    if (editor !== target) return;
    readEditor();
    remember();
    editor.images.push(a);
    renderEditor();
    await saveEditor();
  }
}
async function finish() {
  await pendingImages.catch(() => {});
  let last;
  do {
    last = editorQueue;
    await last;
  } while (last !== editorQueue);
  if (!editor) return;
  const changed = editor.hasContent,
    destination = editor.book,
    wasNew = editor.newSession && !editor.trash && !editor.archived;
  editor = null;
  dialog.close();
  dialog.classList.remove("split");
  if (dialog.contains($("#toast"))) document.body.append($("#toast"));
  dialog.replaceChildren();
  if (changed) {
    await refresh();
    if (wasNew && !editor) toast("保存しました　" + destination);
  } else await openNotificationNote();
}
dialog.addEventListener("input", (e) => {
  if (
    editor &&
    e.target.matches("#note-title,#note-body,#note-tags,.item-text,.item-check")
  ) {
    trackInput(e.target);
    if (e.target.id === "note-body") editor.body = e.target.value;
    else if (e.target.id === "note-title") editor.title = e.target.value;
    else readEditor();
    if (e.target.id === "note-body") fitBody();
    saveEditor().catch(() => {});
  }
});
dialog.addEventListener("paste", (e) => {
  const files = [...e.clipboardData.files].filter((f) =>
    f.type.startsWith("image/"),
  );
  if (editor && files.length) {
    e.preventDefault();
    attachFiles(files).catch((e) => toast(e.message));
  }
});
dialog.addEventListener("cancel", (e) => {
  if (editor) {
    e.preventDefault();
    finish().catch(() => {});
  }
});
async function initCloud(cfg) {
  const { connect, synchronize } = await import("./cloud.js");
  auth = connect(cfg, async (u, fire) => {
    await editorQueue.catch(() => {});
    if (editor) await finish();
    sync?.stop();
    sync = null;
    user = u;
    waitingForAccount = false;
    if (second.open) second.close();
    query = "";
    section = "all";
    selection = null;
    $("#search").value = "";
    space = u ? cfg.projectId + "-" + u.uid : "local";
    for (const url of urls.values()) URL.revokeObjectURL(url);
    urls.clear();
    setStatus(u ? "同期待ち" : "端末に保存");
    await refresh();
    if (u) sync = synchronize(fire, u, space, refresh, setStatus);
    if (dialog.open && $("#settings-view")) settings();
    receiveShare();
  });
}
function settings() {
  dialog.classList.remove("note-dialog");
  editor = null;
  const configured = !!auth;
  pop(
    dialog,
    head("設定・データ管理") +
      '<div id="settings-view" class="settings">' +
      preferences() +
      "<hr><h3>" +
      ico("cloud") +
      ' 端末間の同期</h3><p id="sync-info" role="status">' +
      esc(syncText) +
      "</p><p>" +
      (user
        ? "ログイン中：" +
          esc(user.email) +
          "。同じアカウントでメモを同期します。"
        : configured
          ? "PCとAndroidで同じアカウントにログインすると同期できます。"
          : "現在はこの端末に保存しています。同期にはFirebaseプロジェクトの接続設定が必要です。") +
      '</p><button class="secondary" data-act="' +
      (user ? "logout" : configured ? "login" : "config") +
      '">' +
      (user
        ? "ログアウト"
        : configured
          ? "Googleでログイン"
          : "Firebase接続設定") +
      '</button><p class="hint">端末のみのメモをアカウントに移すには、バックアップを作ってからログインし、復元してください。共有PCではブラウザにメモが残ります。</p><hr><h3>' +
      ico("folder-input") +
      ' メモの取り込み</h3><p>EvernoteのENEX、Google KeepのTakeout ZIP・JSON、綴りのバックアップを読み込めます。</p><button class="secondary" data-act="import">' +
      ico("upload") +
      ' ファイルを選ぶ</button><input hidden id="import-file" type="file" accept=".zip,.enex,.json" multiple><hr><h3>' +
      ico("download") +
      ' バックアップ</h3><p>画像と直近20件の編集履歴を含む全メモをZIPに保存します。</p><button class="secondary" data-act="export">' +
      ico("download") +
      " バックアップを保存</button></div>",
  );
  $("#import-file").onchange = (e) =>
    previewImport([...e.target.files]).catch((err) => toast(err.message));
}
let pendingImport;
async function previewImport(files) {
  if (!files.length) return;
  const target = space,
    merged = { notes: [], warnings: [], restore: false };
  for (const f of files) {
    const data = await readImport(f, target);
    merged.notes.push(...data.notes);
    if (data.catalog)
      merged.catalog = mergeCatalog(merged.catalog || [], data.catalog);
    merged.warnings.push(...data.warnings);
    merged.restore ||= data.restore;
  }
  if (target !== space) return;
  const candidates = [],
    seen = new Set(notes.map((n) => n.id));
  let skipped = 0;
  for (const n of merged.notes) {
    if (seen.has(n.id)) {
      const existing = notes.find((x) => x.id === n.id);
      if (
        merged.restore &&
        existing &&
        JSON.stringify(content(existing)) !== JSON.stringify(content(n))
      ) {
        const alternateId = "restore-" + n.id.slice(-72) + "-" + n.updated;
        if (!seen.has(alternateId)) {
          n.id = alternateId;
          n.title = titleOf(n) + "（復元コピー）";
          candidates.push(n);
          seen.add(n.id);
          continue;
        }
      }
      skipped++;
      continue;
    }
    seen.add(n.id);
    candidates.push(n);
  }
  pendingImport = { space: target, notes: candidates, catalog: merged.catalog };
  pop(
    second,
    head("取り込みの確認", "secondary") +
      '<div class="settings"><p>追加 ' +
      candidates.length +
      " 件 ／ 重複 " +
      skipped +
      " 件 ／ 要確認 " +
      merged.warnings.length +
      " 件</p>" +
      merged.warnings.map((w) => "<p>" + esc(w) + "</p>").join("") +
      '<button class="primary" data-act="apply-import">取り込む</button></div>',
  );
}
function reminderHint() {
  if (!inAndroidApp)
    return "ブラウザではこのページを開いている間にお知らせします。Androidアプリでは閉じていても通知されます。";
  const status = androidReminder("status");
  if (status === "notifications")
    return "Androidの通知を許可すると、アプリを閉じていても通知されます。";
  if (status === "approximate")
    return "通知時刻が遅れる場合があります。指定時刻に通知するには「アラームとリマインダー」を許可してください。";
  return "アプリを閉じていても、Androidに通知されます。";
}
function editReminder() {
  readEditor();
  const initial = editor.reminder || {
    at: Date.now() + 3600000,
    sound: "standard",
  };
  const { date, time } = localDateParts(occurrence(initial, Date.now()));
  const needsPermission = inAndroidApp && androidReminder("status") !== "exact";
  pop(
    second,
    head("リマインダー", "secondary") +
      '<form id="reminder-form" class="settings"><div class="reminder-fields">' +
      field(
        "日付",
        '<input type="date" id="reminder-date" required value="' + date + '">',
      ) +
      field(
        "時間",
        '<input type="time" id="reminder-time" required value="' + time + '">',
      ) +
      field(
        "通知音",
        '<select id="reminder-sound">' +
          Object.entries(reminderSounds)
            .map(([id, label]) => option(id, label, initial.sound === id))
            .join("") +
          "</select>",
      ) +
      '<button type="button" class="secondary" data-act="sound-preview">試聴</button></div>' +
      field(
        "繰り返し",
        '<select id="repeat">' +
          Object.entries({
            none: "なし",
            day: "毎日",
            week: "毎週",
            month: "毎月",
          })
            .map(([k, v]) => option(k, v, initial.repeat === k))
            .join("") +
          "</select>",
      ) +
      '<p id="reminder-hint" class="hint">' +
      reminderHint() +
      "</p>" +
      (needsPermission
        ? '<button type="button" class="secondary" data-act="notification-permission">Androidの通知設定</button>'
        : "") +
      '<p id="reminder-error" role="alert"></p><div class="auth-actions"><button class="primary">保存</button>' +
      (editor.reminder
        ? '<button type="button" class="secondary" data-act="remove-reminder">解除</button>'
        : "") +
      "</div></form>",
  );
  $("#reminder-form").onsubmit = async (event) => {
    event.preventDefault();
    const date = $("#reminder-date").value,
      time = $("#reminder-time").value;
    const at = new Date(date + "T" + time).getTime();
    const parts = localDateParts(at);
    if (
      !Number.isFinite(at) ||
      at <= Date.now() ||
      parts.date !== date ||
      parts.time !== time
    ) {
      $("#reminder-error").textContent =
        "これからの有効な日時を選んでください。";
      return;
    }
    try {
      await setReminder({
        at,
        sound: $("#reminder-sound").value,
        repeat: $("#repeat").value,
      });
      if (androidReminder("status") === "notifications")
        androidReminder("permission");
    } catch (e) {
      toast(e.message);
    }
  };
}
async function setReminder(value) {
  remember();
  editor.reminder = value;
  second.close();
  renderEditor();
  await saveEditor();
  toast(value ? "リマインダーを保存しました" : "リマインダーを解除しました");
}

const notifiedHere = new Set();
let checkedThrough = Date.now();
if (!inAndroidApp) {
  setInterval(() => {
    const now = Date.now();
    const due = reminderRecords(reminderNotes, checkedThrough).filter(
      (n) =>
        n.at >= checkedThrough &&
        n.at <= now &&
        !notifiedHere.has(space + n.id + n.at),
    );
    checkedThrough = now + 1;
    for (const n of due) {
      notifiedHere.add(space + n.id + n.at);
      toast("リマインダー：" + n.title);
    }
    if (due.length) {
      previewReminderSound(due[0].sound);
      if (!editor) drawTools();
    }
  }, 2000);
}

async function openNotificationNote() {
  if (!inAndroidApp) return;
  const clicked = androidReminder("open-note");
  if (clicked) notificationNote = JSON.parse(clicked);
  if (editor || dialog.open || second.open || notificationNote?.space !== space)
    return;
  const n = notes.find(
    (note) => note.id === notificationNote.id && !note.trash,
  );
  if (n) {
    notificationNote = undefined;
    await startEditor(n);
  }
}
window.addEventListener("tsuzuri-resume", () => {
  if ($("#reminder-hint")) $("#reminder-hint").textContent = reminderHint();
  openNotificationNote().catch((e) => toast(e.message));
});

function pasteMode() {
  const scope = space;
  let count = 0;
  pop(
    second,
    head("連続貼り付け", "secondary") +
      '<form class="settings" id="paste-form">' +
      field(
        "ノートブック",
        '<select id="paste-book">' +
          books.map((b) => option(b, b, b === currentBook())).join("") +
          "</select>",
      ) +
      field("シート", '<select id="paste-sheet"></select>') +
      field(
        "コピーした文章",
        '<textarea required id="paste-text" placeholder="ここに貼り付け"></textarea>',
      ) +
      '<label><input type="checkbox" id="first-line" checked> 先頭行をタイトルにする</label><p id="paste-count">取り込み済み 0件</p><div class="auth-actions"><button class="primary">保存して次へ</button><button type="button" class="secondary" data-act="close-secondary">終了</button></div></form>',
  );
  const book = $("#paste-book"),
    sheet = $("#paste-sheet"),
    input = $("#paste-text"),
    form = $("#paste-form");
  book.onchange = () =>
    (sheet.innerHTML =
      option("", "未分類", true) +
      sheetsFor(book.value)
        .map((s) => option(s, s, false))
        .join(""));
  book.onchange();
  form.onsubmit = async (event) => {
    event.preventDefault();
    if (!input.value.trim() || scope !== space) return;
    const lines = input.value.split("\n"),
      title = $("#first-line").checked ? lines.shift() : "",
      body = lines.join("\n");
    if (
      notes.some((n) => !n.trash && n.title === title && n.body === body) &&
      !confirm("同じ内容のメモがあります。もう1件保存しますか？")
    )
      return;
    const n = makeNote({ title, body, book: book.value, sheet: sheet.value });
    form.querySelector("button").disabled = true;
    try {
      await db.put("notes", n, scoped(scope, n.id));
      if (scope !== space) return;
      input.value = "";
      input.focus();
      $("#paste-count").textContent = "取り込み済み " + ++count + "件";
      if (sync) {
        setStatus("同期待ち");
        sync.schedule();
      }
      await refresh();
    } catch (e) {
      toast(e.message);
    } finally {
      form.querySelector("button").disabled = false;
    }
  };
}
let pendingShare,
  readingShare = false;
async function receiveShare() {
  if (
    !inAndroidApp ||
    editor ||
    dialog.open ||
    second.open ||
    readingShare ||
    waitingForAccount
  )
    return;
  readingShare = true;
  try {
    const raw = window.prompt("tsuzuri-share:take", "");
    if (!raw) return;
    const data = JSON.parse(raw);
    if (data.error) throw Error(data.error);
    let file;
    if (data.image) {
      const bytes = Uint8Array.from(atob(data.image), (c) => c.charCodeAt(0));
      file = new File([bytes], "共有画像", { type: data.type });
    }
    pendingShare = { file, body: data.body || "", title: data.title || "" };
    const link = /^https?:\/\/\S+$/i.test(pendingShare.body.trim());
    pop(
      second,
      head("共有された内容", "secondary") +
        '<div class="settings">' +
        (link
          ? "<p>リンクのみです。元のメモ本文は含まれていません。</p>"
          : "") +
        "<strong>" +
        esc(pendingShare.title) +
        "</strong><p>" +
        esc(pendingShare.body.slice(0, 500)) +
        "</p>" +
        (file ? "<p>画像 1枚</p>" : "") +
        '<button class="primary" data-act="accept-share">メモに追加</button></div>',
    );
  } catch (e) {
    toast(e.message);
  } finally {
    readingShare = false;
  }
}
async function acceptShare() {
  const data = pendingShare;
  if (!data) return;
  pendingShare = null;
  second.close();
  await startEditor(null, "inbox");
  $("#note-body").value = data.body;
  $("#note-title").value = data.title;
  readEditor();
  fitBody();
  await saveEditor();
  if (data.file) await attachFiles([data.file]);
}
for (const el of [dialog, second])
  el.addEventListener("close", () => {
    if (!second.open) pendingShare = null;
    setTimeout(receiveShare, 50);
  });
window.addEventListener("tsuzuri-resume", () => setTimeout(receiveShare, 150));

function libraryRows() {
  return books.map((name) => {
    const [color, symbol] = styleOf(name, catalog);
    return { name, color, symbol, sheets: sheetsFor(name) };
  });
}
async function storeCatalog(rows) {
  await db.put("prefs", rows, scoped(space, "catalog"));
  catalog = rows;
  books = rows.map((b) => b.name);
  rebuildIndex();
}
function drawTools() {
  const lib = inLibrary();
  document.body.classList.toggle("in-library", lib);
  document.body.classList.toggle("selecting", !!selection);
  $("#shelf").innerHTML = lib
    ? shelf(
        books,
        catalog,
        currentBook(),
        sheetsFor(currentBook()),
        currentSheet()?.[1],
      )
    : "";
  if (lib) {
    const active = $(".shelf [aria-pressed=true]");
    if (active)
      active.parentElement.scrollLeft = Math.max(
        0,
        active.offsetLeft +
          active.offsetWidth -
          active.parentElement.clientWidth,
      );
    const tab = $(".sheet-tabs [aria-pressed=true]");
    if (tab)
      tab.parentElement.scrollLeft = Math.max(
        0,
        tab.offsetLeft + tab.offsetWidth - tab.parentElement.clientWidth,
      );
  }
  $(".select-btn").textContent = selection ? "解除" : "選択";
  for (const b of document.querySelectorAll("#dock button"))
    b.classList.toggle(
      "current",
      b.dataset.view === section || (lib && b.dataset.act === "shelf"),
    );
  const upcoming =
    section === "all" &&
    !query &&
    filter === "all" &&
    reminderRecords(reminderNotes, Date.now())
      .filter((n) => n.at > Date.now())
      .sort((a, b) => a.at - b.at)[0];
  $("#due").innerHTML = upcoming
    ? '<button data-id="' +
      esc(upcoming.id) +
      '">' +
      ico("bell") +
      esc(
        new Date(upcoming.at).toLocaleString("ja-JP", {
          month: "numeric",
          day: "numeric",
          hour: "2-digit",
          minute: "2-digit",
        }),
      ) +
      "<strong>" +
      esc(upcoming.title) +
      "</strong></button>"
    : "";
  drawBatch();
}
function drawBatch() {
  const batch = $("#batch");
  if (!selection) {
    batch.replaceChildren();
    return;
  }
  const disabled = selection.size ? "" : " disabled";
  batch.innerHTML =
    '<strong aria-live="polite">' +
    selection.size +
    "件選択</strong>" +
    '<button data-act="select-all">全件選択</button>' +
    '<button class="primary" data-act="move"' +
    disabled +
    ">移動</button>" +
    (section === "trash"
      ? ""
      : '<button class="batch-trash" data-act="trash-selected"' +
        disabled +
        ">" +
        ico("trash-2") +
        "ゴミ箱へ</button>") +
    '<button data-act="select">解除</button>';
}

async function updateBatchTrash(here, ids, removed = null) {
  const updates = new Map();
  if (here !== space) return updates;
  const tx = db.transaction("notes", "readwrite");
  const time = Date.now();
  for (const id of ids) {
    const key = scoped(here, id);
    const note = await tx.store.get(key);
    if (!note || note.trash !== !!removed) continue;
    if (removed && note.edit !== removed.get(id)) continue;
    if (!removed) note.history = [content(note), ...note.history].slice(0, 20);
    note.trash = !removed;
    note.updated = time;
    note.edit = uid();
    note.dirty = true;
    await tx.store.put(note, key);
    updates.set(id, note.edit);
  }
  await tx.done;
  if (here === space && updates.size && sync) {
    setStatus("同期待ち");
    sync.schedule();
  }
  return updates;
}

async function trashSelected() {
  if (section === "trash" || !selection?.size) return;
  const ids = [...selection];
  if (!confirm(ids.length + "件のメモをゴミ箱に移動しますか？")) return;
  const here = space;
  const removed = await updateBatchTrash(here, ids);
  if (space !== here) return;
  selection = null;
  await refresh();
  if (!removed.size) return;
  toast(removed.size + "件をゴミ箱に移動しました", {
    label: "元に戻す",
    async run() {
      const restored = await updateBatchTrash(here, removed.keys(), removed);
      if (here !== space) return;
      await refresh();
      toast(
        restored.size
          ? restored.size + "件を元に戻しました"
          : "元に戻せるメモがありません",
      );
    },
  });
}
function mark(id) {
  if (!selection) {
    selection = new Set([id]);
    draw();
    return;
  }
  if (selection.has(id)) selection.delete(id);
  else selection.add(id);
  const item = document.querySelector(
    '.card[data-id="' + CSS.escape(id) + '"]',
  );
  item.classList.toggle("marked", selection.has(id));
  item.setAttribute("aria-checked", String(selection.has(id)));
  item.querySelector(".tick").innerHTML = selection.has(id) ? ico("check") : "";
  drawBatch();
}
let press;
document.addEventListener("pointerdown", (e) => {
  const card = e.target.closest("article.card");
  if (
    editor ||
    !card ||
    selection ||
    e.target.closest("button") ||
    e.button !== 0
  )
    return;
  press = setTimeout(() => {
    if (card.isConnected) mark(card.dataset.id);
  }, 550);
});
for (const event of ["pointerup", "pointercancel", "pointermove", "scroll"])
  document.addEventListener(event, () => clearTimeout(press), {
    passive: true,
  });

function chooseBook() {
  if (editor) readEditor();
  const names = [
    ...new Set([...recentBooks.filter((x) => books.includes(x)), ...books]),
  ];
  pop(
    second,
    head("保存先を選ぶ", "secondary") +
      '<div class="picker"><label class="find">' +
      ico("search") +
      '<input id="book-query" placeholder="ノートブックを検索" aria-label="ノートブックを検索"></label>' +
      '<div id="book-rows"></div><button class="primary" data-act="create-book">' +
      ico("plus") +
      " 新しいノートブックを作成</button></div>",
  );
  const show = () => {
    const q = fold($("#book-query").value.trim());
    const list = names.filter(
      (b) =>
        fold(b).includes(q) || sheetsFor(b).some((s) => fold(s).includes(q)),
    );
    $("#book-rows").innerHTML =
      bookOptions(list, catalog, editor?.book) || "<p>候補がありません</p>";
  };
  $("#book-query").oninput = show;
  show();
}
let chosenBook;
function chooseSheet(book) {
  chosenBook = book;
  const rows = ["", ...sheetsFor(book)];
  pop(
    second,
    head("シートを選ぶ", "secondary") +
      '<div class="picker"><button class="back-book" data-act="choose-book">' +
      ico("arrow-left") +
      coverOf(book, catalog) +
      esc(book) +
      "</button><div>" +
      rows
        .map(
          (s) =>
            '<button class="pick-row" data-parent="' +
            esc(book) +
            '" data-sheet="' +
            esc(s) +
            '">' +
            ico("file-text") +
            "<strong>" +
            esc(s || "未分類") +
            "</strong>" +
            (editor?.book === book && editor.sheet === s ? ico("check") : "") +
            "</button>",
        )
        .join("") +
      '</div><button class="primary" data-act="new-sheet-for-note">' +
      ico("plus") +
      " シートを追加</button></div>",
  );
}
async function applyDestination(book, sheet) {
  if (selection) {
    if (
      !confirm(
        selection.size +
          "件を「" +
          book +
          (sheet ? " › " + sheet : "") +
          "」に移動しますか？",
      )
    )
      return;
    await moveNotes((n) => (selection.has(n.id) ? { book, sheet } : null));
    second.close();
    await reload();
    view(sheet ? sheetView(book, sheet) : "b:" + book);
  } else if (editor) {
    readEditor();
    if (editor.book !== book || editor.sheet !== sheet) {
      remember();
      Object.assign(editor, { book, sheet });
      $("#destination span").textContent = book + (sheet ? " › " + sheet : "");
      await saveEditor();
    }
    second.close();
  }
  recentBooks = [book, ...recentBooks.filter((x) => x !== book)].slice(0, 5);
  await db.put("prefs", recentBooks, scoped(space, "recent"));
}
async function moveNotes(map, rows) {
  const tx = db.transaction(["notes", "prefs"], "readwrite");
  const store = tx.objectStore("notes");
  const prefix = scoped(space, "");
  let cursor = await store.openCursor(
    IDBKeyRange.bound(prefix, prefix + "\uffff"),
  );
  while (cursor) {
    const n = cursor.value,
      dest = map(n);
    if (dest && (dest.book !== n.book || dest.sheet !== (n.sheet || ""))) {
      n.history = [content(n), ...n.history].slice(0, 20);
      Object.assign(n, dest, { dirty: true, edit: uid(), updated: Date.now() });
      await cursor.update(n);
    }
    cursor = await cursor.continue();
  }
  if (rows) {
    const prefs = tx.objectStore("prefs");
    await prefs.put(rows, scoped(space, "catalog"));
    await prefs.put([], scoped(space, "books"));
  }
  await tx.done;
  if (sync) {
    setStatus("同期待ち");
    sync.schedule();
  }
}
function manageBook() {
  const book = currentBook();
  pop(
    second,
    head("ノートの管理", "secondary") +
      '<div class="settings manager"><button class="secondary" data-act="edit-book">' +
      ico("pencil-line") +
      " 表紙・名前を変更</button><h3>シートの編集</h3>" +
      sheetsFor(book)
        .map(
          (s, i) =>
            '<button class="pick-row" data-act="edit-sheet-' +
            i +
            '"><strong>' +
            esc(s) +
            "</strong>" +
            ico("pencil-line") +
            "</button>",
        )
        .join("") +
      '<button class="secondary" data-act="add-sheet">' +
      ico("plus") +
      " シートを追加</button></div>",
  );
}
function nameForm(kind, oldName = "", fromEditor = false) {
  const isBook = kind === "book",
    parent = fromEditor ? chosenBook : currentBook();
  const targets = isBook ? books : sheetsFor(parent);
  const suggested =
    oldName ||
    (fromEditor && isBook ? $("#book-query")?.value.trim() : "") ||
    "";
  const title =
    (isBook ? "ノートブック" : "シート") + (oldName ? "を編集" : "を追加");
  pop(
    second,
    head(title, "secondary") +
      '<form id="name-form" class="settings">' +
      (!isBook ? "<p>" + esc(parent) + "</p>" : "") +
      field(
        isBook ? "ノートブック名" : "シート名",
        '<input id="' +
          (isBook ? "new-name" : "sheet-name") +
          '" name="label" maxlength="80" value="' +
          esc(suggested) +
          '" required ' +
          (isBook && oldName === inbox ? "readonly" : "autofocus") +
          ">",
      ) +
      (isBook ? styleInputs(oldName || suggested || "本", catalog) : "") +
      (oldName
        ? field(
            "表示順",
            '<select name="position">' +
              targets
                .map((s, i) => option(i, i + 1 + " 番目", s === oldName))
                .join("") +
              "</select>",
          )
        : "") +
      '<p role="alert" id="form-error"></p><button class="primary">' +
      (oldName ? "変更を保存" : fromEditor ? "追加して移動" : "追加") +
      "</button></form>",
  );
  const form = $("#name-form");
  form.onsubmit = async (e) => {
    e.preventDefault();
    const data = new FormData(form),
      name = data.get("label").trim();
    const fail = (msg) => ($("#form-error").textContent = msg);
    if (!name) return fail("名前を入力してください");
    if (targets.some((b) => b !== oldName && sameName(b, name)))
      return fail("同じ名前がすでにあります");
    const rows = libraryRows(),
      list = isBook ? rows : rows.find((b) => b.name === parent).sheets;
    const index = targets.indexOf(oldName);
    const prior = index >= 0 ? list.splice(index, 1)[0] : null;
    list.splice(
      oldName ? Number(data.get("position")) : list.length,
      0,
      isBook
        ? {
            name,
            color: Number(data.get("cloth")),
            symbol: Number(data.get("symbol")),
            sheets: prior?.sheets || [],
          }
        : name,
    );
    form.querySelector("button").disabled = true;
    try {
      if (oldName && oldName !== name) {
        await moveNotes(
          (n) =>
            isBook
              ? n.book === oldName
                ? { book: name, sheet: n.sheet || "" }
                : null
              : n.book === parent && n.sheet === oldName
                ? { book: parent, sheet: name }
                : null,
          rows,
        );
        await reload();
      } else await storeCatalog(rows);
      if (fromEditor) {
        await applyDestination(isBook ? name : parent, isBook ? "" : name);
        if (!selection && editor) draw();
      } else {
        second.close();
        view(isBook ? "b:" + name : sheetView(parent, name));
      }
    } catch (e) {
      fail(e.message);
      form.querySelector("button").disabled = false;
    }
  };
}
let undoStack = [],
  redoStack = [],
  lastField = null;
function snapshot() {
  const n = content(editor);
  delete n.id;
  n.color = validMemoColor(editor.color);
  return n;
}
function remember() {
  undoStack.push(snapshot());
  if (undoStack.length > 40) undoStack.shift();
  redoStack = [];
  lastField = null;
  updateUndo();
}
function updateUndo() {
  $('[data-act="undo"]').disabled = !undoStack.length;
  $('[data-act="redo"]').disabled = !redoStack.length;
}
function trackInput(el) {
  if (
    lastField !== el ||
    Date.now() - lastEditTime > 800 ||
    el.type === "checkbox"
  )
    remember();
  else if (redoStack.length) {
    redoStack = [];
    updateUndo();
  }
  lastField = el;
  lastEditTime = Date.now();
}
let lastEditTime = 0;
function preferences() {
  const pref = (key, label, choices) =>
    field(
      label,
      '<select data-pref="' +
        key +
        '">' +
        Object.entries(choices)
          .map(([k, v]) => option(k, v, k === localStorage.getItem(key)))
          .join("") +
        "</select>",
    );
  const date = Number(localStorage.getItem(scoped(space, "backup")));
  const stale =
    (!date || Date.now() - date > 30 * 86400000) &&
    notes.some((n) => !n.id.startsWith("sample-") && n.updated > date);
  return (
    "<h3>" +
    ico("sliders-horizontal") +
    ' 表示</h3><div class="prefs">' +
    pref("theme", "配色", {
      paper: "生成り",
      dark: "ダーク",
      auto: "端末に合わせる",
    }) +
    pref("size", "本文の文字", {
      normal: "標準",
      large: "大きめ",
      larger: "特大",
    }) +
    pref("density", "一覧の間隔", {
      normal: "標準",
      tight: "コンパクト",
      relaxed: "ゆったり",
    }) +
    '</div><hr><button class="secondary" data-act="paste">' +
    ico("file-text") +
    " 連続貼り付け</button>" +
    (stale
      ? '<p id="backup-warning">新しいメモや変更を含めてZIPを作成しておくと、機種変更の際に復元できます。</p>'
      : "") +
    '<p>前回のバックアップ出力　<span id="backup-date">' +
    (date ? fullDate(date) : "未記録") +
    "</span></p>"
  );
}
const systemDark = matchMedia("(prefers-color-scheme:dark)");
function appearance() {
  const theme = localStorage.getItem("theme");
  document.documentElement.classList.toggle(
    "dark",
    theme === "dark" || (theme === "auto" && systemDark.matches),
  );
  for (const key of ["size", "density"])
    document.documentElement.dataset[key] =
      localStorage.getItem(key) || "normal";
}
systemDark.addEventListener("change", appearance);
document.addEventListener("change", (e) => {
  const key = e.target.dataset.pref;
  if (key) {
    localStorage.setItem(key, e.target.value);
    appearance();
  }
});
appearance();
async function journalAction(action) {
  if (action === "accept-share") await acceptShare();
  else if (action === "more") {
    pageSize += 40;
    draw();
  } else if (action === "select") {
    selection = selection ? null : new Set();
    draw();
  } else if (action === "select-all") {
    selection = new Set(selected().map((n) => n.id));
    draw();
  } else if (action === "trash-selected") await trashSelected();
  else if (action === "move" || action === "choose-book") chooseBook();
  else if (
    action === "add-book" ||
    action === "create-book" ||
    action === "edit-book"
  ) {
    document.body.classList.remove("menu-open");
    nameForm(
      "book",
      action === "edit-book" ? currentBook() : "",
      action === "create-book",
    );
  } else if (
    action === "add-sheet" ||
    action === "new-sheet-for-note" ||
    action.startsWith("edit-sheet-")
  ) {
    nameForm(
      "sheet",
      action.startsWith("edit-sheet-")
        ? sheetsFor(currentBook())[Number(action.slice(11))]
        : "",
      action === "new-sheet-for-note",
    );
  } else if (action === "shelf")
    view(
      "b:" +
        (recentBooks.find((b) => books.includes(b)) ||
          books.find((b) => b !== inbox) ||
          inbox),
    );
  else if (action === "manage-book") manageBook();
  else if (action === "paste") pasteMode();
  else if (action === "undo" || action === "redo") {
    const from = action === "undo" ? undoStack : redoStack,
      to = from === undoStack ? redoStack : undoStack;
    if (from.length) {
      to.push(snapshot());
      Object.assign(editor, from.pop());
      lastField = null;
      renderEditor();
      await saveEditor();
    }
  } else return false;
  return true;
}

async function run(action) {
  if (await journalAction(action)) return;
  if (action === "sound-preview")
    return previewReminderSound($("#reminder-sound").value);
  if (action === "notification-permission")
    return androidReminder("permission");
  if (action === "remove-reminder") return setReminder(null);
  if (action.startsWith("zoom-")) {
    return openGallery(editor.images, Number(action.slice(5)), loadImage);
  }
  if (action === "note-color") {
    const current = validMemoColor(editor.color);
    const entries = [["", "自動"], ...Object.entries(memoColors)];
    pop(
      second,
      head("メモの色", "secondary") +
        '<div class="settings memo-color-choices">' +
        entries
          .map(
            ([key, label]) =>
              '<button type="button" data-act="set-note-color-' +
              key +
              '" data-color="' +
              memoColor({ ...editor, color: key }) +
              '" aria-pressed="' +
              (key === current) +
              '"><span class="memo-swatch" aria-hidden="true"></span>' +
              label +
              "</button>",
          )
          .join("") +
        "</div>",
    );
    return;
  }
  if (action.startsWith("set-note-color-")) {
    const color = validMemoColor(action.slice("set-note-color-".length));
    if (color !== validMemoColor(editor.color)) {
      readEditor();
      remember();
      editor.color = color;
      $("#note-color").dataset.color = memoColor(editor);
      await saveEditor();
    }
    second.close();
    return;
  }
  if (action === "close-secondary") {
    second.close();
    return;
  }
  if (action === "close-panel" || action === "finish") {
    if (editor) return finish();
    dialog.close();
    return;
  }
  if (
    ["new", "new-check", "new-image", "new-camera", "new-inbox"].includes(
      action,
    )
  ) {
    document.body.classList.remove("menu-open");
    return startEditor(null, action.slice(4));
  }
  if (action === "menu") {
    document.body.classList.toggle("menu-open");
    return;
  }
  if (action === "grid" || action === "list") {
    layout = action;
    localStorage.setItem("layout", action);
    draw();
    return;
  }
  if (action === "settings") {
    document.body.classList.remove("menu-open");
    settings();
    return;
  }
  if (action === "add-tag") {
    pop(
      second,
      head("タグを追加", "secondary") +
        '<form id="add-form" class="settings">' +
        field(
          "名前",
          '<input id="new-name" required maxlength="80" autofocus>',
        ) +
        '<button class="primary">追加</button></form>',
    );
    $("#add-form").onsubmit = async (e) => {
      e.preventDefault();
      const v = $("#new-name").value.trim();
      if (!v) return;
      await db.put(
        "prefs",
        [...new Set([...extraTags, v])],
        scoped(space, "tags"),
      );
      await reload();
      second.close();
      view("t:" + v);
    };
    return;
  }
  if (action === "config") {
    pop(
      second,
      head("Firebase接続設定", "secondary") +
        '<form id="config-form" class="settings"><p>Firebaseコンソールのウェブアプリ設定（JSON）を貼り付けてください。メール・パスワード認証とCloud Firestoreを有効にし、付属のアクセスルールを適用してください。</p>' +
        field(
          "ウェブアプリ設定",
          '<textarea id="cfg" required placeholder=\'{"apiKey":"…","projectId":"…","authDomain":"…","appId":"…"}\'></textarea>',
        ) +
        '<button class="primary">接続設定を保存</button></form>',
    );
    $("#config-form").onsubmit = async (e) => {
      e.preventDefault();
      try {
        const c = JSON.parse($("#cfg").value);
        if (
          !["apiKey", "projectId", "authDomain", "appId"].every(
            (k) => typeof c[k] === "string" && c[k],
          )
        )
          throw Error("apiKey・projectId・authDomain・appId が必要です");
        await initCloud(c);
        localStorage.setItem("firebase-config", JSON.stringify(c));
        second.close();
        settings();
      } catch (err) {
        toast(err.message);
      }
    };
    return;
  }
  if (action === "login") {
    pop(
      second,
      head("同期用アカウント", "secondary") +
        '<form id="email-login" class="settings"><p>PCとAndroidで同じメールアドレスを使ってください。</p>' +
        field(
          "メールアドレス",
          '<input type="email" id="email" autocomplete="email" required>',
        ) +
        field(
          "パスワード",
          '<input type="password" id="password" autocomplete="current-password" required>',
        ) +
        '<div class="auth-actions"><button class="primary" type="submit">ログイン</button><button class="secondary" type="submit" value="create">新規登録</button></div>' +
        (inAndroidApp
          ? ""
          : '<hr><button class="secondary" data-act="google" type="button">Googleでログイン</button>') +
        "</form>",
    );
    $("#email-login").onsubmit = async (event) => {
      event.preventDefault();
      const register = event.submitter?.value === "create";
      const email = $("#email").value.trim(),
        password = $("#password").value;
      const buttons = [...$("#email-login").querySelectorAll("button")];
      buttons.forEach((b) => (b.disabled = true));
      try {
        await (register
          ? auth.registerEmail(email, password)
          : auth.loginEmail(email, password));
        second.close();
      } catch (e) {
        toast("認証に失敗しました：" + e.code);
      } finally {
        buttons.forEach((b) => (b.disabled = false));
      }
    };
    return;
  }
  if (action === "google") {
    await auth.login();
    second.close();
    return;
  }
  if (action === "logout") return auth.logout();
  if (action === "import") {
    $("#import-file").click();
    return;
  }
  if (action === "export") {
    if (await backup(space, libraryRows())) {
      localStorage.setItem(scoped(space, "backup"), String(Date.now()));
      $("#backup-warning")?.remove();
      $("#backup-date").textContent = fullDate(Date.now());
      toast("バックアップを作成しました");
    }
    return;
  }
  if (action === "apply-import") {
    if (pendingImport?.space !== space) return;
    const tx = db.transaction("notes", "readwrite");
    let count = 0;
    for (const n of pendingImport.notes) {
      const k = scoped(space, n.id);
      if (!(await tx.store.get(k))) {
        await tx.store.put(n, k);
        count++;
      }
    }
    await tx.done;
    if (pendingImport.catalog)
      await storeCatalog(mergeCatalog(libraryRows(), pendingImport.catalog));
    sync?.schedule();
    pendingImport = null;
    second.close();
    dialog.close();
    await reload();
    view("all");
    toast(count + "件を取り込みました");
    return;
  }
  if (!editor) return;
  if (action === "reminder") return editReminder();
  if (action === "history") {
    await editorQueue;
    pop(
      second,
      head("編集履歴", "secondary") +
        '<div class="settings">' +
        (editor.history.length
          ? editor.history
              .map(
                (h, i) =>
                  '<div class="version"><div><strong>' +
                  esc(titleOf(h)) +
                  "</strong><p>" +
                  esc(h.body.slice(0, 80)) +
                  "</p><small>" +
                  fullDate(h.updated) +
                  '</small></div><button class="secondary" data-act="restore-' +
                  i +
                  '">復元</button></div>',
              )
              .join("")
          : "<p>次の編集から、編集前の内容がここに残ります。</p>") +
        "</div>",
    );
    return;
  }
  if (action === "image" || action === "camera") {
    $("#" + action).click();
    return;
  }
  readEditor();
  remember();
  if (action === "toggle-pin") editor.pinned = !editor.pinned;
  else if (action === "archive") {
    editor.archived = !editor.archived;
    editor.trash = false;
  } else if (action === "trash") {
    if (!editor.trash && !confirm("このメモをゴミ箱に移動しますか？")) return;
    editor.trash = !editor.trash;
  } else if (action === "item") editor.list.push({ text: "", done: false });
  else if (/^(lift|lower)-/.test(action)) {
    const i = Number(action.split("-")[1]),
      j = i + (action.startsWith("lift") ? -1 : 1);
    if (editor.list[j])
      [editor.list[i], editor.list[j]] = [editor.list[j], editor.list[i]];
  } else if (action.startsWith("del-item-"))
    editor.list.splice(Number(action.slice(9)), 1);
  else if (action.startsWith("del-image-"))
    editor.images.splice(Number(action.slice(10)), 1);
  else if (action.startsWith("restore-")) {
    const h = editor.history[Number(action.slice(8))];
    Object.assign(editor, content(h), {
      id: editor.id,
      color: validMemoColor(h.color),
    });
    sessionHistory = false;
    second.close();
  } else return;
  renderEditor();
  await saveEditor();
  if (action === "trash" || action === "archive") {
    const message =
      action === "trash"
        ? editor.trash
          ? "ゴミ箱に移動しました"
          : "ゴミ箱から戻しました"
        : editor.archived
          ? "アーカイブに移動しました"
          : "一覧に戻しました";
    await finish();
    toast(message);
  }
  if (action === "item")
    dialog.querySelector(".edit-item:last-child .item-text")?.focus();
}
document.addEventListener("click", async (e) => {
  const b = e.target.closest("button,[data-id]");
  if (!b) return;
  try {
    if (editor && !dialog.contains(b) && !second.contains(b)) {
      const id = b.closest(".card")?.dataset.id;
      await finish();
      if (id && !b.dataset.check && !b.dataset.pin && !b.dataset.view)
        return startEditor(notes.find((n) => n.id === id));
    }
    if (selection && b.closest(".card"))
      return mark(b.closest(".card").dataset.id);
    if (b.dataset.book) return chooseSheet(b.dataset.book);
    if (b.dataset.sheet !== undefined)
      return applyDestination(b.dataset.parent, b.dataset.sheet);
    if (b.dataset.act) return await run(b.dataset.act);
    if (b.dataset.view) return view(b.dataset.view);
    if (b.dataset.filter) {
      filter = b.dataset.filter;
      if (selection) selection.clear();
      draw();
      return;
    }
    if (b.dataset.pin)
      return await change(b.dataset.pin, (n) => (n.pinned = !n.pinned));
    if (b.dataset.check)
      return await change(b.dataset.check, (n) => {
        n.history = [content(n), ...n.history].slice(0, 20);
        const item = n.list[Number(b.dataset.index)];
        item.done = !item.done;
      });
    if (b.dataset.id)
      return await startEditor(notes.find((n) => n.id === b.dataset.id));
  } catch (err) {
    toast(err.message);
  }
});
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && selection && !second.open) {
    selection = null;
    draw();
    return;
  }
  if (
    e.key === "Escape" &&
    editor &&
    !second.open &&
    dialog.classList.contains("split")
  ) {
    finish();
    return;
  }
  if (e.isComposing || e.keyCode === 229) return;
  if (
    e.target.matches("article.card") &&
    (e.key === "Enter" || (selection && e.key === " "))
  ) {
    e.preventDefault();
    e.target.click();
  }
  if (
    e.key === "/" &&
    !dialog.open &&
    !second.open &&
    !e.target.matches("input,textarea")
  ) {
    e.preventDefault();
    $("#search").focus();
  }
  if (e.key === "Enter" && e.target.classList.contains("item-text")) {
    e.preventDefault();
    run("item").catch((e) => toast(e.message));
  }
});
window.addEventListener("resize", () => {
  if (editor) requestAnimationFrame(fitBody);
});
window.addEventListener("online", () =>
  setStatus(sync ? "同期待ち" : "端末に保存"),
);
window.addEventListener("offline", () => setStatus(syncText));
if (!inAndroidApp && "serviceWorker" in navigator && import.meta.env.PROD)
  navigator.serviceWorker
    .register("/sw.js")
    .catch((e) => toast("オフライン準備エラー：" + e.message));
await seed(space);
await reload();
shell();
draw();
await openNotificationNote();
if (configuredFirebase) {
  try {
    await initCloud(JSON.parse(configuredFirebase));
  } catch (e) {
    waitingForAccount = false;
    updateAndroidAlarms(space, notes);
    toast("同期設定エラー：" + e.message);
  }
}

receiveShare();
