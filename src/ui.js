import {
  createElement,
  Lightbulb,
  Mountain,
  House,
  Coffee,
  NotebookPen,
  Notebook,
  BookOpen,
  Layers,
  Pin,
  Archive,
  Trash2,
  Plus,
  Search,
  Grid2X2,
  List,
  ListChecks,
  Camera,
  Image,
  Tag,
  X,
  Menu,
  Settings2,
  HardDrive,
  Check,
  CloudCheck,
  RefreshCw,
  ChevronDown,
  ChevronRight,
  ChevronLeft,
  Palette,
  ArrowUpDown,
  PencilLine,
  Clock3,
  Bell,
  Leaf,
  Inbox,
  Download,
  Upload,
  History,
  RotateCcw,
  Cloud,
  ArrowLeft,
  SlidersHorizontal,
  CheckSquare,
  FolderInput,
  PanelLeftClose,
  LayoutGrid,
  FileText,
  CircleHelp,
  Ellipsis,
  Feather,
  ScanLine,
  SquarePen,
  CheckCheck,
  Hash,
  ArrowUpRight,
} from "lucide/dist/esm/lucide/src/lucide.js";
const icons = {
  Lightbulb,
  Mountain,
  House,
  Coffee,
  NotebookPen,
  Notebook,
  BookOpen,
  Layers,
  Pin,
  Archive,
  Trash2,
  Plus,
  Search,
  Grid2X2,
  List,
  ListChecks,
  Camera,
  Image,
  Tag,
  X,
  Menu,
  Settings2,
  HardDrive,
  Check,
  CloudCheck,
  RefreshCw,
  ChevronDown,
  ChevronRight,
  ChevronLeft,
  Palette,
  ArrowUpDown,
  PencilLine,
  Clock3,
  Bell,
  Leaf,
  Inbox,
  Download,
  Upload,
  History,
  RotateCcw,
  Cloud,
  ArrowLeft,
  SlidersHorizontal,
  CheckSquare,
  FolderInput,
  LayoutGrid,
  FileText,
  CircleHelp,
  Ellipsis,
  Feather,
  ScanLine,
  SquarePen,
  CheckCheck,
  Hash,
  ArrowUpRight,
};
// Cache serialized static icons so updates never rescan the application DOM.
const markup = new Map();
export function ico(name) {
  if (!markup.has(name)) {
    const key = name
      .split("-")
      .map((w) => w[0].toUpperCase() + w.slice(1))
      .join("");
    markup.set(
      name,
      createElement(icons[key], { "stroke-width": 1.7, "aria-hidden": "true" })
        .outerHTML,
    );
  }
  return markup.get(name);
}
export const esc = (x) =>
  String(x ?? "").replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ],
  );
export const btn = (id, icon, label) =>
  '<button type="button" class="icon" data-act="' +
  id +
  '" title="' +
  esc(label) +
  '" aria-label="' +
  esc(label) +
  '">' +
  ico(icon) +
  "</button>";
export const $ = (s) => document.querySelector(s);
export const dialog = $("#panel"),
  second = $("#secondary");
export function pop(el, html) {
  const notice = $("#toast");
  if (notice && el.contains(notice)) document.body.append(notice);
  el.innerHTML = html;
  el.scrollTop = 0;
  if (!el.open) el.showModal();
}
let toastTimer;
export function toast(msg, action) {
  const el = $("#toast");
  (second.open ? second : dialog.open ? dialog : document.body).append(el);
  el.textContent = msg;
  if (action) {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = action.label;
    button.addEventListener("click", async (event) => {
      event.stopPropagation();
      button.disabled = true;
      try {
        await action.run();
      } catch (error) {
        toast(error.message);
      }
    });
    el.append(" ", button);
  }
  el.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(
    () => {
      el.classList.remove("show");
      el.querySelector("button")?.remove();
    },
    action ? 15000 : 4400,
  );
}
export function head(title, el = "panel") {
  return (
    '<div class="dlg-head"><h2>' +
    esc(title) +
    "</h2>" +
    btn("close-" + el, "x", "閉じる") +
    "</div>"
  );
}

const viewport = window.visualViewport;
let focusFrame;
function fitDialogToViewport() {
  if (viewport) {
    document.documentElement.style.setProperty(
      "--visible-height",
      viewport.height + "px",
    );
    document.documentElement.style.setProperty(
      "--visible-top",
      viewport.offsetTop + "px",
    );
  }
  cancelAnimationFrame(focusFrame);
  focusFrame = requestAnimationFrame(() => {
    const input = document.activeElement;
    if (!input?.matches("dialog[open] input, dialog[open] textarea")) return;
    input.scrollIntoView({ block: "nearest", inline: "nearest" });
  });
}
viewport?.addEventListener("resize", fitDialogToViewport);
viewport?.addEventListener("scroll", fitDialogToViewport);
document.addEventListener("focusin", fitDialogToViewport);
fitDialogToViewport();
