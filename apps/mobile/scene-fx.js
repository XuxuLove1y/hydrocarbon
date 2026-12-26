// 移动端场景级反馈：复用桌面 scene-effects.js 的检测/规则（环境遮罩 + 事件震动/闪白），
// 但作用在移动端 .game-view 上；遮罩层在场景/立绘之上、阅读器与 HUD 之下；尊重 prefers-reduced-motion。
import { SCENE_SHAKE_DEFS } from "/apps/web/features/scene-effects.js";

let eventTimer = 0;
let flashTimer = 0;
let activeEventKind = "";

function reducedMotionNow() {
  try { return window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches === true; } catch (_) { return false; }
}

export function sceneFxMarkup(ambient = null) {
  const mask = ambient?.mask || "";
  return `<div class="scene-fx" data-mask="${mask}" ${ambient ? 'data-label="' + String(ambient.label || "").replace(/"/g, "&quot;") + '"' : ""}>
    <div class="scene-fx__ambient"><div class="scene-fx__vignette"></div><div class="scene-fx__texture"></div></div>
    <div class="scene-fx__flash"></div>
  </div>`;
}

function clearEventClasses() {
  const body = document.body;
  if (!body) return;
  body.classList.remove("scene-shake-quake", "scene-shake-impact", "scene-shake-explosion", "scene-shake-gunshot");
  body.classList.remove("scene-flash-quake", "scene-flash-impact", "scene-flash-explosion", "scene-flash-gunshot");
  activeEventKind = "";
  try {
    document.documentElement.style.removeProperty("--scene-shake-amp");
    document.documentElement.style.removeProperty("--scene-shake-dur");
  } catch (_) {}
}

export function resetSceneFx() {
  if (eventTimer) { window.clearTimeout(eventTimer); eventTimer = 0; }
  if (flashTimer) { window.clearTimeout(flashTimer); flashTimer = 0; }
  clearEventClasses();
  try { document.body?.classList.remove("scene-fx-masked"); } catch (_) {}
}

// 触发一个场景事件（取优先级最高者）：body 上加 shake/flash 类，CSS 动画作用于 .game-view 与 .scene-fx__flash。
export function triggerSceneEvent(event, { sound = "", playSound = null, reducedMotion = reducedMotionNow() } = {}) {
  if (!event?.kind || !SCENE_SHAKE_DEFS[event.kind]) return null;
  const def = SCENE_SHAKE_DEFS[event.kind] || { duration: 500, amp: 8 };
  const intensity = Math.max(0.55, Math.min(1.25, Number(event.intensity) || 1));
  clearEventClasses();
  if (eventTimer) { window.clearTimeout(eventTimer); eventTimer = 0; }
  if (flashTimer) { window.clearTimeout(flashTimer); flashTimer = 0; }
  const body = document.body;
  try {
    document.documentElement.style.setProperty("--scene-shake-amp", `${Math.round(def.amp * (0.72 + 0.34 * intensity))}px`);
    document.documentElement.style.setProperty("--scene-shake-dur", `${def.duration}ms`);
  } catch (_) {}
  if (!reducedMotion && body) {
    const kind = event.kind;
    activeEventKind = kind;
    body.classList.add(`scene-shake-${kind}`, `scene-flash-${kind}`);
    eventTimer = window.setTimeout(() => {
      try {
        body.classList.remove(`scene-shake-${kind}`);
        if (activeEventKind === kind) activeEventKind = "";
      } catch (_) {}
      eventTimer = 0;
    }, def.duration + 80);
    flashTimer = window.setTimeout(() => {
      try {
        body.classList.remove(`scene-flash-${kind}`);
        document.documentElement.style.removeProperty("--scene-shake-amp");
        document.documentElement.style.removeProperty("--scene-shake-dur");
      } catch (_) {}
      flashTimer = 0;
    }, Math.max(def.duration + 80, 900));
  }
  if (sound && typeof playSound === "function") { try { playSound(sound); } catch (_) {} }
  return { kind: event.kind, duration: def.duration, reducedMotion: Boolean(reducedMotion) };
}

// 每次渲染后同步：环境遮罩淡入/切换；事件仅在 caller 判定为新页时传入。
export function applySceneFx(root, { ambient = null, events = [], sound = "", playSound = null, animateAmbient = true, reducedMotion = reducedMotionNow() } = {}) {
  const scope = root || document.querySelector(".game-view") || document.body;
  if (!scope) return null;
  let layer = scope.querySelector(".scene-fx");
  if (!layer) {
    const holder = document.createElement("div");
    holder.innerHTML = sceneFxMarkup(ambient);
    layer = holder.firstElementChild;
    scope.prepend(layer);
  }
  const mask = ambient?.mask || "";
  layer.dataset.mask = mask;
  if (mask) layer.dataset.label = ambient?.label || ""; else delete layer.dataset.label;
  try { document.body?.classList.toggle("scene-fx-masked", Boolean(mask)); } catch (_) {}
  // 下一帧再加 is-active，让新一页的遮罩从 0 淡入（切换时旧层随重绘退场）。
  layer.classList.remove("is-active", "is-instant");
  if (mask && !animateAmbient) {
    // 同一环境遮罩跨页/重绘：直接保持可见，避免每页重新淡入造成闪烁。
    layer.classList.add("is-instant");
    layer.classList.add("is-active");
  } else {
    const activate = () => { try { if (layer.isConnected) layer.classList.add("is-active"); } catch (_) {} };
    if (typeof window.requestAnimationFrame === "function") window.requestAnimationFrame(() => window.requestAnimationFrame(activate));
    else activate();
  }
  // 取优先级最高的事件触发（其余忽略，避免一页多重震动叠加）。
  const top = [...(Array.isArray(events) ? events : [])].sort((a, b) => (Number(b.priority) || 0) - (Number(a.priority) || 0))[0] || null;
  let triggered = null;
  if (top) triggered = triggerSceneEvent(top, { sound: sound || top.sound || "", playSound, reducedMotion });
  else if (sound && typeof playSound === "function") { try { playSound(sound); } catch (_) {} }
  return { mask, triggered };
}
