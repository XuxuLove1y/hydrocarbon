// 首页主视觉彩蛋：电子围绕氢/碳持续自旋。
// 悬停或按住越久、点击越多，自旋越快；超过阈值时烃基键断裂、原子飞散，随后重组。

const BASE_SPEED = 26;
const MAX_SPEED = 820;
const HOVER_RATE = 0.26;
const PRESS_RATE = 0.38;
const CLICK_BOOST = 0.18;
const DECAY_GRACE_MS = 1400;
const DECAY_GRACE_RATE = 0.1;
const DECAY_RATE = 0.42;
const BREAK_ENERGY = 1;
const BREAK_MS = 1500;
const REFORM_MS = 650;
// 视线跟随：眼睛在面罩内朝鼠标 / 手指方向偏移。最大偏移按面罩内安全余量取值（SVG 视图单位）。
const MAX_LOOK_X = 22;
const MAX_LOOK_Y = 18;
const GAZE_RADIUS_MIN = 190;
const GAZE_RADIUS_MAX = 360;
const GAZE_EASE = 15;
const TOUCH_HOLD_MS = 700;
// 氢原子呼吸：与外侧轨道公转同步——每转半圈完成一次完整呼吸（最大→最小→最大）。
// 氢原子轨道每圈速度为 angle * 0.32（见 setAngles 的 --spin-h）；静止时公转很慢，给一个最低呼吸速度。
const ORBIT_SYNC = 0.32;
const MIN_BREATH_SECONDS = 2.6;
// 幅度大幅收敛：四颗氢原子基径现在完全一样，只保留约 ±6% 的轻微呼吸，避免再忽大忽小。
const HYDROGEN_PULSE = [
  { key: "a", amp: 0.060, offset: 0 },
  { key: "b", amp: 0.055, offset: 100 },
  { key: "c", amp: 0.065, offset: 200 },
  { key: "d", amp: 0.058, offset: 300 }
];

export function initTitleMascot(root = document) {
  const button = root.querySelector("#titleMascotButton");
  const icon = button?.querySelector(".title-mascot-icon");
  const status = root.querySelector("#titleMascotStatus");
  if (!button || !icon || !status) return { dispose() {} };

  const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches === true;
  if (reduced) {
    status.textContent = "电子自旋已暂停";
    button.setAttribute("aria-disabled", "true");
    return { dispose() {} };
  }

  // 启动阶段给一点初始自旋，让加载页的电子和氢原子已经动起来；之后自然回落。
  let energy = 0.52;
  let angle = 0;
  let hovering = false;
  let pressing = false;
  let broken = false;
  let reforming = false;
  let brokenUntil = 0;
  let reformUntil = 0;
  let lastInput = 0;
  let nextBlinkAt = performance.now() + 1500;
  let pointer = null;
  let pointerKind = "";
  let touchId = null;
  let touchReleaseAt = 0;
  let gaze = { x: 0, y: 0 };
  let gazeTarget = { x: 0, y: 0 };
  let lastAppliedGaze = "";
  let breathOrbit = 0;
  const hydrogenAtoms = HYDROGEN_PULSE.map((spec) => ({ ...spec, node: icon.querySelector(`.title-atom-${spec.key}`) })).filter((spec) => spec.node);
  let blinkOffTimer = 0;
  let blinkAgainTimer = 0;
  let raf = 0;
  let last = performance.now();
  let lastStatus = "";
  let lastTone = "";

  status.setAttribute("aria-live", "polite");

  function setStatus(text, tone = "") {
    if (text === lastStatus && tone === lastTone) return;
    lastStatus = text;
    lastTone = tone;
    status.textContent = text;
    status.classList.toggle("is-hot", tone === "hot");
    status.classList.toggle("is-broken", tone === "broken");
  }

  function setAngles() {
    icon.style.setProperty("--spin-a", `${(angle % 360).toFixed(2)}deg`);
    icon.style.setProperty("--spin-b", `${((-angle * 1.35 + 40) % 360).toFixed(2)}deg`);
    icon.style.setProperty("--spin-c", `${((angle * 0.72 + 180) % 360).toFixed(2)}deg`);
    icon.style.setProperty("--spin-h", `${((angle * 0.32) % 360).toFixed(2)}deg`);
  }

  function applyGaze(x, y) {
    const cleanX = Math.abs(x) < 0.05 ? 0 : x;
    const cleanY = Math.abs(y) < 0.05 ? 0 : y;
    const key = cleanX.toFixed(2) + "|" + cleanY.toFixed(2);
    if (key === lastAppliedGaze) return;
    lastAppliedGaze = key;
    icon.style.setProperty("--look-x", cleanX.toFixed(2) + "px");
    icon.style.setProperty("--look-y", cleanY.toFixed(2) + "px");
  }

  // 每半圈轨道（180°）对应一次完整呼吸：breath 相位 = 2 × 已推进的氢轨道角度 + 错开相位。
  function setHydrogenScales() {
    for (const atom of hydrogenAtoms) {
      const phase = (breathOrbit * 2 + atom.offset) * Math.PI / 180;
      const scale = 1 + atom.amp * Math.cos(phase);
      atom.node.style.setProperty("--hydrogen-scale", scale.toFixed(3));
    }
  }

  function resetGaze() {
    gaze = { x: 0, y: 0 };
    gazeTarget = { x: 0, y: 0 };
    applyGaze(0, 0);
  }

  // 指针位置 → 眼睛目标偏移。以图标中心为原点，距离越远越朝该方向看，最远达到面罩内上限。
  function computeGazeTarget(now) {
    if (broken || !pointer) return { x: 0, y: 0 };
    if (pointerKind === "touch" && touchReleaseAt > 0) {
      if (now >= touchReleaseAt) {
        pointer = null;
        touchReleaseAt = 0;
        return { x: 0, y: 0 };
      }
    }
    const rect = icon.getBoundingClientRect();
    if (!rect.width || !rect.height) return { x: 0, y: 0 };
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    const dx = pointer.x - cx;
    const dy = pointer.y - cy;
    const distance = Math.hypot(dx, dy);
    if (distance < 1) return { x: 0, y: 0 };
    const span = Math.min(window.innerWidth || 0, window.innerHeight || 0);
    const radius = Math.max(GAZE_RADIUS_MIN, Math.min(GAZE_RADIUS_MAX, span * 0.42));
    const strength = Math.min(1, distance / radius);
    return {
      x: (dx / distance) * strength * MAX_LOOK_X,
      y: (dy / distance) * strength * MAX_LOOK_Y
    };
  }

  function updateGaze(now, dt) {
    gazeTarget = computeGazeTarget(now);
    const ease = 1 - Math.exp(-Math.max(0, dt) * GAZE_EASE);
    gaze.x += (gazeTarget.x - gaze.x) * ease;
    gaze.y += (gazeTarget.y - gaze.y) * ease;
    if (gazeTarget.x === 0 && gazeTarget.y === 0 && Math.abs(gaze.x) < 0.08 && Math.abs(gaze.y) < 0.08) {
      gaze.x = 0;
      gaze.y = 0;
    }
    applyGaze(gaze.x, gaze.y);
  }

  function rememberPointer(event) {
    if (!Number.isFinite(event.clientX) || !Number.isFinite(event.clientY)) return;
    pointerKind = event.pointerType || pointerKind;
    pointer = { x: event.clientX, y: event.clientY };
  }

  // 鼠标/触控笔走 Pointer Events；触摸走 Touch Events，手指拖动页面滚动时仍能持续跟随。
  function onPointerMove(event) {
    if (event.pointerType === "touch") return;
    rememberPointer(event);
  }

  function onPointerDown(event) {
    if (event.pointerType === "touch") return;
    rememberPointer(event);
  }

  function onPointerLeave(event) {
    if (event.pointerType === "touch") return;
    if (event.relatedTarget) return;
    pointer = null;
    touchReleaseAt = 0;
  }

  function touchPoint(event) {
    const list = event.touches && event.touches.length ? event.touches : event.changedTouches;
    if (!list || !list.length) return null;
    if (touchId !== null) {
      for (let index = 0; index < list.length; index += 1) {
        if (list[index].identifier === touchId) return list[index];
      }
    }
    return list[0];
  }

  function onTouchStart(event) {
    const point = touchPoint(event);
    if (!point) return;
    touchId = point.identifier;
    touchReleaseAt = 0;
    pointerKind = "touch";
    pointer = { x: point.clientX, y: point.clientY };
  }

  function onTouchMove(event) {
    const point = touchPoint(event);
    if (!point) return;
    touchId = point.identifier;
    touchReleaseAt = 0;
    pointerKind = "touch";
    pointer = { x: point.clientX, y: point.clientY };
  }

  function onTouchEnd(event) {
    if (event.touches && event.touches.length) return;
    touchId = null;
    touchReleaseAt = performance.now() + TOUCH_HOLD_MS;
  }

  function onWindowBlur() {
    pointer = null;
    touchId = null;
    touchReleaseAt = 0;
  }

  function onVisibility() {
    if (document.hidden) onWindowBlur();
  }

  function blink() {
    if (broken || icon.classList.contains("is-blinking")) return;
    icon.classList.add("is-blinking");
    window.clearTimeout(blinkOffTimer);
    blinkOffTimer = window.setTimeout(() => {
      icon.classList.remove("is-blinking");
      // 偶尔连眨两下。
      if (!broken && Math.random() < 0.28) {
        window.clearTimeout(blinkAgainTimer);
        blinkAgainTimer = window.setTimeout(() => {
          if (!broken && !icon.classList.contains("is-blinking")) blink();
        }, 190);
      }
    }, 125);
  }

  function triggerBreak(now) {
    broken = true;
    reforming = false;
    hovering = false;
    pressing = false;
    energy = 0;
    brokenUntil = now + BREAK_MS;
    window.clearTimeout(blinkOffTimer);
    window.clearTimeout(blinkAgainTimer);
    icon.classList.remove("is-blinking");
    resetGaze();
    icon.classList.add("is-broken");
    icon.classList.remove("is-reforming");
    button.classList.add("is-broken");
    button.classList.remove("is-hot", "is-pressing");
    setStatus("转速过高 · 烃基断裂", "broken");
  }

  function finishReform() {
    broken = false;
    reforming = true;
    reformUntil = performance.now() + REFORM_MS;
    resetGaze();
    nextBlinkAt = performance.now() + 1500;
    icon.classList.remove("is-broken");
    icon.classList.add("is-reforming");
    button.classList.remove("is-broken");
    setStatus("重组中…", "hot");
  }

  function frame(now) {
    if (!button.isConnected) {
      cancelAnimationFrame(raf);
      return;
    }
    const dt = Math.min(0.06, Math.max(0, (now - last) / 1000));
    last = now;

    // 眼睛：跟随鼠标 / 手指方向 + 周期性眨眼；断裂时换成 X X。
    if (!broken) {
      updateGaze(now, dt);
      if (now >= nextBlinkAt) {
        blink();
        nextBlinkAt = now + 2600 + Math.random() * 2000;
      }
    }

    if (broken) {
      if (now >= brokenUntil) finishReform();
    } else if (reforming) {
      if (now >= reformUntil) {
        reforming = false;
        icon.classList.remove("is-reforming");
        setStatus("电子自旋中", "");
      }
    } else {
      const active = hovering || pressing;
      if (active) {
        lastInput = now;
        energy = Math.min(1.12, energy + dt * (pressing ? PRESS_RATE : HOVER_RATE));
      } else {
        const grace = now - lastInput < DECAY_GRACE_MS;
        energy = Math.max(0, energy - dt * (grace ? DECAY_GRACE_RATE : DECAY_RATE));
      }

      if (energy >= BREAK_ENERGY) {
        triggerBreak(now);
      } else {
        const orbitSpeed = BASE_SPEED + energy * MAX_SPEED;
        angle += orbitSpeed * dt;
        // 实际氢轨道速度低于最低呼吸速度时按最低速度走（避免静止时几乎不呼吸）；高于时严格跟随半圈一呼吸。
        breathOrbit += Math.max(orbitSpeed * ORBIT_SYNC, 180 / MIN_BREATH_SECONDS) * dt;
        setAngles();
        setHydrogenScales();
        button.classList.toggle("is-hot", energy > 0.45);
        if (energy > 0.76) setStatus("即将断裂", "hot");
        else if (energy > 0.24) setStatus("自旋加速", "hot");
        else setStatus("电子自旋中", "");
      }
    }
    raf = requestAnimationFrame(frame);
  }

  function onEnter(event) {
    if (event.pointerType === "mouse") {
      hovering = true;
      lastInput = performance.now();
    }
  }
  function onLeave(event) {
    if (event.pointerType === "mouse") hovering = false;
  }
  function onUp() {
    pressing = false;
    button.classList.remove("is-pressing");
  }
  function onDown(event) {
    if (broken) return;
    if (event.pointerType === "mouse") hovering = true;
    pressing = true;
    lastInput = performance.now();
    energy = Math.min(1.12, energy + CLICK_BOOST);
    button.classList.add("is-pressing");
    window.addEventListener("pointerup", onUp, { once: true });
    window.addEventListener("pointercancel", onUp, { once: true });
  }
  function onKey(event) {
    if (event.key !== "Enter" && event.key !== " ") return;
    event.preventDefault();
    if (broken) return;
    lastInput = performance.now();
    energy = Math.min(1.12, energy + CLICK_BOOST);
    button.classList.add("is-pressing");
    window.clearTimeout(onKey.timer);
    onKey.timer = window.setTimeout(() => button.classList.remove("is-pressing"), 120);
  }

  button.addEventListener("pointerenter", onEnter);
  button.addEventListener("pointerleave", onLeave);
  button.addEventListener("pointerdown", onDown);
  button.addEventListener("keydown", onKey);
  // 视线跟随绑定到窗口：鼠标在页面任意位置移动、手机在任意位置点按/拖动都能让烃基看过去。
  window.addEventListener("pointermove", onPointerMove, { passive: true });
  window.addEventListener("pointerdown", onPointerDown, { passive: true });
  document.documentElement.addEventListener("pointerleave", onPointerLeave, { passive: true });
  window.addEventListener("touchstart", onTouchStart, { passive: true });
  window.addEventListener("touchmove", onTouchMove, { passive: true });
  window.addEventListener("touchend", onTouchEnd, { passive: true });
  window.addEventListener("touchcancel", onTouchEnd, { passive: true });
  window.addEventListener("blur", onWindowBlur);
  document.addEventListener("visibilitychange", onVisibility);
  setAngles();
  setHydrogenScales();
  setStatus("电子自旋中", "");
  raf = requestAnimationFrame(frame);

  return {
    getGaze() {
      return {
        x: gaze.x,
        y: gaze.y,
        target: { ...gazeTarget },
        pointer: pointer ? { ...pointer } : null,
        pointerKind,
        touchId,
        touchReleaseAt,
        now: performance.now()
      };
    },
    dispose() {
      cancelAnimationFrame(raf);
      window.clearTimeout(blinkOffTimer);
      window.clearTimeout(blinkAgainTimer);
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerdown", onPointerDown);
      document.documentElement.removeEventListener("pointerleave", onPointerLeave);
      window.removeEventListener("touchstart", onTouchStart);
      window.removeEventListener("touchmove", onTouchMove);
      window.removeEventListener("touchend", onTouchEnd);
      window.removeEventListener("touchcancel", onTouchEnd);
      window.removeEventListener("blur", onWindowBlur);
      document.removeEventListener("visibilitychange", onVisibility);
      button.classList.remove("is-pressing", "is-hot", "is-broken");
    }
  };
}
