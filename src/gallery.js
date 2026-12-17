import { $, btn, pop, second } from "./ui.js";

export function openGallery(assets, start, loadImage) {
  if (!assets[start]) return;
  let index = start;
  let gesture = null;
  const multiple = assets.length > 1;
  pop(
    second,
    '<div class="gallery"><div class="gallery-head">' +
      btn("close-secondary", "x", "写真ビューアを閉じる").replace(
        "<button",
        "<button autofocus",
      ) +
      '<span class="gallery-count" aria-live="polite"></span>' +
      btn("gallery-zoom", "search", "画像を拡大") +
      '</div><div class="gallery-stage" tabindex="0" aria-label="画像ビューア"></div>' +
      '<div class="gallery-foot">' +
      (multiple ? btn("gallery-prev", "chevron-left", "前の画像") : "") +
      '<span class="gallery-name"></span>' +
      (multiple ? btn("gallery-next", "chevron-right", "次の画像") : "") +
      "</div></div>",
  );
  const gallery = $(".gallery");
  const stage = gallery.querySelector(".gallery-stage");
  const zoom = gallery.querySelector('[data-act="gallery-zoom"]');

  function setZoom(active) {
    stage.toggleAttribute("data-zoomed", active);
    zoom.setAttribute("aria-pressed", String(active));
    const label = active ? "拡大を解除" : "画像を拡大";
    zoom.title = label;
    zoom.setAttribute("aria-label", label);
    stage.scrollTo({
      left: active ? (stage.scrollWidth - stage.clientWidth) / 2 : 0,
      top: active ? (stage.scrollHeight - stage.clientHeight) / 2 : 0,
    });
  }

  function show() {
    const asset = assets[index];
    const image = document.createElement("img");
    image.className = "gallery-photo";
    image.draggable = false;
    image.dataset.img = asset.id;
    image.alt = asset.name || "メモの画像";
    const message = document.createElement("p");
    message.className = "gallery-status";
    message.textContent = "画像を読み込み中…";
    stage.replaceChildren(image, message);
    setZoom(false);
    gallery.querySelector(".gallery-count").textContent = multiple
      ? index + 1 + " / " + assets.length
      : "画像";
    gallery.querySelector(".gallery-name").textContent = asset.name || "";
    gallery
      .querySelector('[data-act="gallery-prev"]')
      ?.setAttribute("aria-disabled", String(index === 0));
    gallery
      .querySelector('[data-act="gallery-next"]')
      ?.setAttribute("aria-disabled", String(index === assets.length - 1));
    image.onload = () => {
      message.hidden = true;
    };
    const failed = () => {
      message.textContent = "画像を読み込めませんでした";
    };
    image.onerror = failed;
    loadImage(image).then((loaded) => {
      if (!loaded) failed();
    }, failed);
  }

  function step(direction) {
    const next = index + direction;
    if (next < 0 || next >= assets.length) return;
    index = next;
    show();
  }

  gallery.addEventListener("click", (event) => {
    const action = event.target.closest("button")?.dataset.act;
    if (!action?.startsWith("gallery-")) return;
    event.stopPropagation();
    if (action === "gallery-prev") step(-1);
    if (action === "gallery-next") step(1);
    if (action === "gallery-zoom") setZoom(!stage.hasAttribute("data-zoomed"));
  });
  gallery.addEventListener("keydown", (event) => {
    if (!multiple || stage.hasAttribute("data-zoomed")) return;
    if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
      event.preventDefault();
      step(event.key === "ArrowLeft" ? -1 : 1);
    }
  });
  stage.addEventListener("pointerdown", (event) => {
    if (!event.isPrimary) {
      gesture = null;
      return;
    }
    if (
      !multiple ||
      stage.hasAttribute("data-zoomed") ||
      event.pointerType === "mouse"
    )
      return;
    gesture = {
      pointerId: event.pointerId,
      x: event.clientX,
      y: event.clientY,
    };
    stage.setPointerCapture(event.pointerId);
  });
  stage.addEventListener("pointercancel", () => {
    gesture = null;
  });
  stage.addEventListener("pointerup", (event) => {
    if (event.pointerId !== gesture?.pointerId) return;
    const dx = event.clientX - gesture.x;
    const dy = event.clientY - gesture.y;
    gesture = null;
    if (Math.abs(dx) >= 44 && Math.abs(dx) > Math.abs(dy) * 1.3) {
      step(dx < 0 ? 1 : -1);
    }
  });
  show();
}
