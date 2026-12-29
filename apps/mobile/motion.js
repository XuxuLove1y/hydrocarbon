// 功能过渡层：方向、分层、扫描、节拍；不复制任何外部作品的视觉资产/LOGO/配色。路由切换时播放一条轻量的“协议条”：细线扫描 + 编号标签；
// 内容区同时做方向性进入；所有动效只做 transform/opacity，尊重 prefers-reduced-motion。

export const ROUTE_MOTION = Object.freeze({
  title: { order: 0, index: "00", code: "TITLE", label: "标题" },
  setup: { order: 1, index: "01", code: "SETUP", label: "前置处理" },
  perform: { order: 1, index: "06", code: "PERFORM", label: "演绎" },
  settings: { order: 2, index: "02", code: "SETTINGS", label: "设置" },
  manage: { order: 2, index: "03", code: "ARCHIVE", label: "资源与存档" },
  assets: { order: 3, index: "04", code: "ASSETS", label: "素材匹配" },
  game: { order: 4, index: "05", code: "DEPLOY", label: "接入场景" }
});

export function routeMotionMeta(route) {
  return ROUTE_MOTION[String(route || "")] || ROUTE_MOTION.title;
}

export function routeMotionDirection(from, to) {
  const a = routeMotionMeta(from).order;
  const b = routeMotionMeta(to).order;
  if (String(to || "") === "title" && String(from || "") !== "title") return "back";
  return b >= a ? "forward" : "back";
}

export function routeMotionMarkup(route, direction = "forward") {
  const meta = routeMotionMeta(route);
  return `<div class="route-fx__line"></div>
    <div class="route-fx__band"></div>
    <div class="route-fx__tag" data-dir="${direction === "back" ? "back" : "forward"}">
      <span class="route-fx__idx">${meta.index}</span>
      <span class="route-fx__slash">/</span>
      <span class="route-fx__code">${meta.code}</span>
      <span class="route-fx__label">${meta.label}</span>
    </div>`;
}

function prefersReducedMotion() {
  try { return window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches === true; } catch (_) { return false; }
}

// 在 app.js 路由切换时调用；把协议条挂到 body（fixed，pointer-events:none），约 560ms 后自动淡出。
export function playRouteFx({ from = "", to = "", reducedMotion = false, holdMs = 560 } = {}) {
  if (typeof document === "undefined") return null;
  if (reducedMotion || prefersReducedMotion()) return null;
  if (!from || !to || from === to) return null;
  try {
    const direction = routeMotionDirection(from, to);
    let layer = document.getElementById("routeFx");
    if (!layer) {
      layer = document.createElement("div");
      layer.id = "routeFx";
      layer.className = "route-fx";
      layer.setAttribute("aria-hidden", "true");
      document.body.appendChild(layer);
    }
    layer.dataset.dir = direction;
    layer.innerHTML = routeMotionMarkup(to, direction);
    layer.classList.remove("is-on");
    document.body.classList.add("is-route-fx");
    // 强制重排以重启动画；然后短暂显示。
    void layer.offsetWidth;
    layer.classList.add("is-on");
    if (layer.__timer) window.clearTimeout(layer.__timer);
    layer.__timer = window.setTimeout(() => {
      try { layer.classList.remove("is-on"); document.body.classList.remove("is-route-fx"); } catch (_) {}
    }, holdMs);
    return layer;
  } catch (_) { return null; }
}
