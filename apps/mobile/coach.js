// 轻量视觉引导：高亮真实控件 + 锚定式提示气泡；不弹整屏面板、不阻断操作。
// 用户点任意非气泡位置（包括被高亮的按钮）即自动结束引导，点击照常生效。
let active = null;

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

export function closeCoach() {
  if (active) {
    try { active.close("manual"); } catch (_) {}
    active = null;
  }
}

export function startCoach(steps = [], options = {}) {
  closeCoach();
  const list = (Array.isArray(steps) ? steps : []).filter((step) => step && step.target && (step.title || step.text));
  if (!list.length) return { close: closeCoach, next() {}, prev() {} };
  const { onDone, onSkip, onClose, kicker = "新手引导" } = options;
  let index = 0;
  let closed = false;
  let retryTimer = 0;
  let raf = 0;

  const layer = document.createElement("div");
  layer.className = "coach-layer";
  layer.setAttribute("data-coach-layer", "");
  layer.innerHTML = `<div class="coach-ring" data-coach-ring aria-hidden="true"></div>
    <div class="coach-tip" data-coach-tip role="dialog" aria-modal="false" aria-live="polite">
      <div class="coach-top"><span class="coach-count" data-coach-count></span><button type="button" class="coach-skip" data-coach-skip>跳过</button></div>
      <span class="coach-kicker" data-coach-kicker></span>
      <b class="coach-title" data-coach-title></b>
      <p class="coach-text" data-coach-text></p>
      <div class="coach-dots" data-coach-dots aria-hidden="true"></div>
      <div class="coach-actions"><button type="button" class="coach-btn" data-coach-prev>上一步</button><button type="button" class="coach-btn primary" data-coach-next>下一步</button></div>
    </div>`;
  document.body.appendChild(layer);
  const ring = layer.querySelector("[data-coach-ring]");
  const tip = layer.querySelector("[data-coach-tip]");
  const countEl = layer.querySelector("[data-coach-count]");
  const kickerEl = layer.querySelector("[data-coach-kicker]");
  const titleEl = layer.querySelector("[data-coach-title]");
  const textEl = layer.querySelector("[data-coach-text]");
  const dotsEl = layer.querySelector("[data-coach-dots]");
  const prevBtn = layer.querySelector("[data-coach-prev]");
  const nextBtn = layer.querySelector("[data-coach-next]");
  const skipBtn = layer.querySelector("[data-coach-skip]");

  const targetOf = (step) => {
    try {
      if (typeof step.target === "function") return step.target();
      return document.querySelector(step.target);
    } catch (_) { return null; }
  };

  function clearTimers() {
    if (retryTimer) { window.clearTimeout(retryTimer); retryTimer = 0; }
    if (raf) { window.cancelAnimationFrame(raf); raf = 0; }
  }

  function finish(reason = "done") {
    if (closed) return;
    closed = true;
    clearTimers();
    window.removeEventListener("resize", onViewport);
    window.removeEventListener("scroll", onViewport, true);
    window.removeEventListener("hashchange", onHashChange);
    document.removeEventListener("pointerdown", onOutside, true);
    document.removeEventListener("keydown", onKeyDown, true);
    layer.remove();
    if (active && active.kind === "coach") active = null;
    try { onClose?.(reason); } catch (_) {}
  }

  function go(delta) {
    if (closed) return;
    const nextIndex = index + delta;
    if (nextIndex < 0) return;
    if (nextIndex >= list.length) {
      try { onDone?.(); } catch (_) {}
      finish("done");
      return;
    }
    index = nextIndex;
    render();
  }

  function skip() {
    if (closed) return;
    try { onSkip?.(); } catch (_) {}
    finish("skip");
  }

  function place() {
    if (closed) return;
    const step = list[index];
    const el = targetOf(step);
    if (!el || !(el instanceof HTMLElement)) {
      retryTimer = window.setTimeout(() => {
        if (closed) return;
        const again = targetOf(step);
        if (!again) { if (index < list.length - 1) go(1); else finish("missing"); return; }
        render();
      }, 280);
      return;
    }
    const rect = el.getBoundingClientRect();
    const vw = window.innerWidth || document.documentElement.clientWidth || 956;
    const vh = window.innerHeight || document.documentElement.clientHeight || 440;
    const offscreen = rect.width < 2 || rect.height < 2 || rect.bottom < 4 || rect.top > vh - 4 || rect.right < 4 || rect.left > vw - 4;
    if (offscreen) {
      try { el.scrollIntoView({ block: "center", inline: "nearest", behavior: "smooth" }); } catch (_) {}
      retryTimer = window.setTimeout(() => { if (!closed) place(); }, 380);
      return;
    }
    const pad = 6;
    ring.style.left = Math.round(rect.left - pad) + "px";
    ring.style.top = Math.round(rect.top - pad) + "px";
    ring.style.width = Math.round(rect.width + pad * 2) + "px";
    ring.style.height = Math.round(rect.height + pad * 2) + "px";
    ring.style.borderRadius = (step.radius || Math.min(16, Math.max(8, rect.height / 2 + 4))) + "px";

    tip.style.visibility = "hidden";
    tip.dataset.place = "";
    const tipW = Math.min(304, Math.max(236, vw - 24));
    tip.style.width = tipW + "px";
    const tipH = tip.offsetHeight || 150;
    const gap = 13;
    function candidate(pref) {
      let p = pref || "auto";
      const below = vh - rect.bottom - gap;
      const above = rect.top - gap;
      const right = vw - rect.right - gap;
      const left = rect.left - gap;
      if (p === "auto") {
        if (below >= tipH + 6) p = "below";
        else if (above >= tipH + 6) p = "above";
        else if (right >= tipW + 8) p = "right";
        else if (left >= tipW + 8) p = "left";
        else p = below > above ? "below" : "above";
      }
      let cx; let cy;
      if (p === "inside") {
        cx = clamp(rect.left + 12, 10, vw - tipW - 10);
        cy = clamp(rect.top + rect.height - tipH - 12, 10, vh - tipH - 10);
      } else if (p === "below") {
        cx = rect.left + rect.width / 2 - tipW / 2;
        cy = rect.bottom + gap;
      } else if (p === "above") {
        cx = rect.left + rect.width / 2 - tipW / 2;
        cy = rect.top - gap - tipH;
      } else if (p === "right") {
        cx = rect.right + gap;
        cy = rect.top + rect.height / 2 - tipH / 2;
      } else {
        cx = rect.left - gap - tipW;
        cy = rect.top + rect.height / 2 - tipH / 2;
      }
      cx = clamp(cx, 10, Math.max(10, vw - tipW - 10));
      cy = clamp(cy, 10, Math.max(10, vh - tipH - 10));
      return { place: p, x: cx, y: cy };
    }
    function overlapArea(c) {
      const ox = Math.max(0, Math.min(c.x + tipW, rect.right) - Math.max(c.x, rect.left));
      const oy = Math.max(0, Math.min(c.y + tipH, rect.bottom) - Math.max(c.y, rect.top));
      return ox * oy;
    }
    // 先按步骤指定方向放置；若会盖住目标（小屏/底部按钮很常见），换到不遮目标的一侧，保证「看到高亮就能点」。
    let chosen = candidate(step.placement || "auto");
    let chosenOverlap = overlapArea(chosen);
    if (step.placement !== "inside" && chosenOverlap > 0) {
      const order = chosen.place === "below" ? ["above", "right", "left"] : chosen.place === "above" ? ["below", "right", "left"] : chosen.place === "right" ? ["left", "above", "below"] : ["right", "above", "below"];
      let best = null;
      for (const alt of order) {
        const cand = candidate(alt);
        const ov = overlapArea(cand);
        if (ov === 0) { best = { ...cand, ov: 0 }; break; }
        if (!best || ov < (best.ov || Infinity)) best = { ...cand, ov };
      }
      if (best && (best.ov === 0 || best.ov < chosenOverlap)) chosen = best;
    }
    tip.style.left = Math.round(chosen.x) + "px";
    tip.style.top = Math.round(chosen.y) + "px";
    tip.style.visibility = "visible";
    tip.dataset.place = chosen.place;
    const ax = clamp(rect.left + rect.width / 2 - chosen.x, 20, tipW - 20);
    const ay = clamp(rect.top + rect.height / 2 - chosen.y, 20, Math.max(20, tipH - 20));
    tip.style.setProperty("--ax", Math.round(ax) + "px");
    tip.style.setProperty("--ay", Math.round(ay) + "px");
  }

  function render() {
    if (closed) return;
    clearTimers();
    const step = list[index];
    countEl.textContent = `${index + 1} / ${list.length}`;
    kickerEl.textContent = step.kicker || kicker;
    titleEl.textContent = step.title || "";
    textEl.textContent = step.text || "";
    dotsEl.innerHTML = list.map((_, i) => `<i class="${i === index ? "on" : ""}"></i>`).join("");
    prevBtn.hidden = index === 0;
    nextBtn.textContent = step.doneLabel || (index === list.length - 1 ? "知道了" : "下一步");
    layer.dataset.coachTarget = String(step.target || "");
    try { ring.classList.remove("is-in"); } catch (_) {}
    requestAnimationFrame(() => {
      if (closed) return;
      place();
      ring.classList.add("is-in");
    });
    const focusTarget = nextBtn;
    window.setTimeout(() => { if (!closed && document.activeElement !== focusTarget) { try { focusTarget.focus({ preventScroll: true }); } catch (_) {} } }, 60);
  }

  function onViewport() {
    if (closed) return;
    if (raf) window.cancelAnimationFrame(raf);
    raf = window.requestAnimationFrame(() => { raf = 0; place(); });
  }
  function onHashChange() { skip(); }
  function onOutside(event) {
    if (closed) return;
    if (event.target instanceof Element && event.target.closest(".coach-tip")) return;
    // 用户直接去点真实控件：结束引导，让这次点击照常生效。
    finish("interact");
  }
  function onKeyDown(event) {
    if (closed) return;
    if (event.key === "Escape") { event.preventDefault(); skip(); }
    else if (event.key === "ArrowRight") { event.preventDefault(); go(1); }
    else if (event.key === "ArrowLeft") { event.preventDefault(); go(-1); }
  }

  prevBtn.addEventListener("click", () => go(-1));
  nextBtn.addEventListener("click", () => go(1));
  skipBtn.addEventListener("click", skip);
  window.addEventListener("resize", onViewport);
  window.addEventListener("scroll", onViewport, true);
  window.addEventListener("hashchange", onHashChange);
  document.addEventListener("keydown", onKeyDown, true);
  window.setTimeout(() => { if (!closed) document.addEventListener("pointerdown", onOutside, true); }, 80);

  active = { kind: "coach", close: finish };
  render();
  return {
    close: () => finish("manual"),
    next: () => go(1),
    prev: () => go(-1)
  };
}
