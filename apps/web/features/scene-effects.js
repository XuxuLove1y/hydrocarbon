// 场景级阅读反馈：玩家读到对应 tick（阅读器一页）时，触发场景边框遮罩、震动与音效。
//
// 设计边界：
// - 纯检测逻辑（detect* / resolve*）不依赖 DOM，可在 Node 单测；createSceneEffects 负责 DOM/音效调度。
// - 不改硬状态、不阻断阅读：只加固定覆盖层与短暂震动；pointer-events:none，关闭音效/减弱动态时自动降级。
// - 事件按“页”触发一次：同一页重渲染不重复；翻到下一页/新一次行动重新判定。
// - 环境遮罩可跨页延续（如低温场景），直到出现解除词、离开场景或新环境覆盖。

const AMBIENT_RULES = [
  {
    mask: "alarm", label: "警报", sound: "sceneAlarm", priority: 90,
    clear: /(?:警报(?:解除|停止|关闭|结束)|解除警报|警铃(?:停止|停)|警报声(?:停|消失)|疏散广播结束)/,
    pattern: /(?:警报(?:响起|大作|声|器|灯)?|警铃|警笛|警钟|蜂鸣|紧急广播|疏散广播|红灯闪烁|红色警示灯?|应急广播)/
  },
  {
    mask: "fire", label: "火场", sound: "sceneFire", priority: 80,
    clear: /(?:火(?:势)?(?:熄灭|已灭|灭了|渐小|减弱)|扑灭|明火已灭|烧尽|不再燃烧|火被扑灭)/,
    pattern: /(?:着火|起火|失火|火灾|大火|野火|火场|火海|烈焰|明火|火势|火焰|火苗|火花|浓烟|火光|烧起来|燃烧(?:的|着|起来)?|焚烧|篝火|营火|火堆)/
  },
  {
    mask: "cold", label: "低温", sound: "sceneCold", priority: 70,
    clear: /(?:温度(?:回升|恢复|上升)|回暖|变暖|暖意|暖气|取暖|不再寒冷|冰雪消融|冰雪融化|寒潮(?:过去|退去)|冷空气(?:过去|减弱))/,
    pattern: /(?:低温|严寒|酷寒|极寒|寒冷|刺骨|零下|冰点|结冰|结霜|霜冻|白霜|冰霜|冻雨|暴雪|风雪|大雪|雪原|雪地|雪山|雪峰|冰原|冰川|冰湖|冰面|冰窖|积雪|飘雪|下雪|鹅毛雪|冷库|冷冻|冷藏|失温|冻僵|冻伤|呼气成雾|哈气成雾|呵气成霜|冷气|寒风|冷风|寒气|气温(?:骤降|下降|很低|极低)|温度(?:骤降|很低|极低)|好冷|很冷|太冷|真冷|冷得|冻得|冷死|霜花|冰碴|冰凌|雾凇|霜原|雨夹雪)/
  },
  {
    mask: "heat", label: "高温", sound: "sceneHeat", priority: 65,
    clear: /(?:温度(?:下降|回落)|降温|凉爽|凉快|冷下来|不再炎热|热浪(?:散去|退去)|暑气(?:消散|消退))/,
    pattern: /(?:高温|酷热|炎热|灼热|炽热|热浪|烈日|暴晒|中暑|热病|燥热|闷热|好热|很热|太热|真热|热得|热死|滚烫|沸水|沸腾|熔炉|炉火|火炉|蒸笼|桑拿|干热|发烫|暑气|热风|焚风|沙漠|戈壁|荒漠|火山)/
  },
  {
    mask: "rain", label: "雨幕", sound: "sceneRain", priority: 55,
    clear: /(?:雨(?:停|歇|停了|势渐小|小了|渐小)|放晴|雨过天晴|雨幕散去)/,
    pattern: /(?:暴雨|大雨|雷雨|阵雨|雨幕|倾盆|雨夜|雨港|雨城|雨林|雨中|雨里|雨水|细雨|冷雨|小雨|阴雨|雨声|雨季|落雨|下雨|雨点|雨丝|湿漉漉|水汽弥漫)/
  },
  {
    mask: "dust", label: "尘雾", sound: "sceneDust", priority: 45,
    clear: /(?:尘土落定|尘埃落定|烟尘散去|尘土散去|视野(?:恢复)?清晰|灰雾散去)/,
    pattern: /(?:沙尘|尘土|扬尘|灰尘|黄沙|风沙|沙暴|尘暴|烟尘|灰蒙蒙|尘土飞扬|尘埃|雾霾|扬沙|灰雾|粉尘|坍塌|塌陷|废墟|瓦砾)/
  },
  {
    mask: "dark", label: "断电", sound: "sceneDark", priority: 40,
    clear: /(?:来电|恢复供电|供电恢复|灯光恢复|重新亮起|灯火通明|照明恢复|应急灯亮起|电力恢复)/,
    pattern: /(?:停电|断电|漆黑|一片黑暗|陷入黑暗|黑暗中|灯光熄灭|灯火熄灭|灯光暗下|烛火熄灭|应急灯|摸黑|伸手不见五指|无光|仅剩应急|电力中断|照明中断)/
  }
];

const EVENT_RULES = [
  {
    kind: "explosion", label: "爆炸", sound: "sceneExplosion", shake: "explosion", priority: 100,
    pattern: /(?:爆炸|炸开|炸裂|炸响|炸飞|炸塌|炸了|爆燃|爆裂|冲击波|轰然炸|火药炸)/
  },
  {
    kind: "quake", label: "地震", sound: "sceneQuake", shake: "quake", priority: 85,
    pattern: /(?:地震|地动|余震|震感|坍塌|塌陷|垮塌|(?:地面|大地|地板|房间|屋子|整间|整栋|建筑|楼板|天花板|墙壁|货架|吊灯|灯架|桌子|桌面|窗框|窗户|门框|床架|椅子).{0,8}(?:摇晃|震动|晃动|颤抖|震颤|摇动)|剧烈(?:摇晃|震动|晃动|颤抖)|(?:摇晃|震动|颤抖)起来)/
  },
  {
    kind: "gunshot", label: "枪声", sound: "sceneGunshot", shake: "gunshot", priority: 60,
    pattern: /(?:枪声|枪响|枪击|开火|交火|走火|扣动扳机|扳机|枪口喷出|子弹(?:擦过|呼啸|射|打|穿|飞过)|砰的一声)/
  },
  {
    kind: "impact", label: "碰撞 / 跌倒", sound: "sceneImpact", shake: "impact", priority: 55,
    pattern: /(?:撞(?:在|到|上|向|进|了|墙|门|开)|相撞|碰撞|撞击|撞倒|撞翻|撞飞|撞得|绊倒|被绊|绊了|绊在|摔(?:倒|在|了|下|落|飞|了一跤)|跌(?:倒|坐|在|落|下)|滑倒|踉跄|人仰马翻|扑倒|磕(?:到|在|碰|了)|碰(?:在|到).{0,6}(?:一起|一块)|重重(?:摔|跌|撞|磕))/
  }
];

export const SCENE_SHAKE_DEFS = Object.freeze({
  quake: { duration: 1320, amp: 11 },
  impact: { duration: 540, amp: 7 },
  explosion: { duration: 1320, amp: 15 },
  gunshot: { duration: 320, amp: 4 }
});

export function ambientRuleFor(mask) {
  return AMBIENT_RULES.find((rule) => rule.mask === mask) || null;
}

// “耐高温胶带 / 高温绝缘胶带 / 高温合金”等是物品/材料属性，不是环境高温；
// 做环境遮罩判定前先剥掉这类材质词，避免把一句道具描述误判成高温场景。
const MATERIAL_HEAT_RE = /(?:耐|抗)高温|高温(?:胶带|绝缘|合金|陶瓷|塑料|材料|导线|电线|线缆|线材|布|膜|密封|涂层|胶|垫|润滑|焊|作业|防护|设备|零件|部件|传感器|电池|元件|管路|阀门)/g;
export function stripMaterialHeatText(value = "") {
  return String(value || "").replace(MATERIAL_HEAT_RE, "");
}

// 返回当前文本里优先级最高的环境遮罩（alarm > fire > cold > heat > rain > dust > dark）。
export function detectSceneAmbient(text = "") {
  const raw = String(text || "");
  if (!raw.trim()) return null;
  const heatSafe = stripMaterialHeatText(raw);
  const matched = AMBIENT_RULES.filter((rule) => rule.pattern.test(rule.mask === "heat" ? heatSafe : raw));
  if (!matched.length) return null;
  matched.sort((a, b) => b.priority - a.priority);
  const rule = matched[0];
  return { mask: rule.mask, label: rule.label, sound: rule.sound, priority: rule.priority };
}

export function detectSceneClears(text = "") {
  const raw = String(text || "");
  const clears = new Set();
  if (!raw.trim()) return clears;
  for (const rule of AMBIENT_RULES) {
    if (rule.clear.test(raw)) clears.add(rule.mask);
  }
  return clears;
}

// 返回本页命中的事件，按优先级降序（explosion > quake > gunshot > impact）。
export function detectSceneEvents(text = "") {
  const raw = String(text || "");
  if (!raw.trim()) return [];
  const mild = /(?:轻微|微微|略微|小小|余震|一阵轻微)/.test(raw);
  const severe = /(?:剧烈|猛烈|轰然|整栋|整间|坍塌|垮塌|震耳欲聋|强烈|重重)/.test(raw);
  const intensity = mild ? 0.55 : severe ? 1.25 : 1;
  // 手机/终端/闹钟在桌面震动不是地震；仅对地震规则剥离这类设备震动描述。
  const quakeText = raw.replace(/(?:手机|终端|通讯器|腕表|手表|屏幕|闹钟|设备)[^。；;！!?？]{0,12}(?:震动|振动|颤抖|晃动)/g, "");
  return EVENT_RULES.filter((rule) => (rule.kind === "quake" ? rule.pattern.test(quakeText) : rule.pattern.test(raw)))
    .map((rule) => ({
      kind: rule.kind,
      label: rule.label,
      sound: rule.sound,
      shake: rule.shake,
      priority: rule.priority,
      intensity: Number(intensity.toFixed(2))
    }))
    .sort((a, b) => b.priority - a.priority);
}

// 纯 reducer：根据上一页状态、本页文本、场景上下文，得到本页环境遮罩与事件。
export const SCENE_FX_MASKS = Object.freeze(["alarm", "fire", "cold", "heat", "rain", "dust", "dark"]);
export const SCENE_FX_EVENTS = Object.freeze(["explosion", "quake", "gunshot", "impact"]);

export function sceneEventByKind(kind) {
  const rule = EVENT_RULES.find((item) => item.kind === String(kind || "").toLowerCase());
  return rule ? { kind: rule.kind, label: rule.label, sound: rule.sound, shake: rule.shake, priority: rule.priority, intensity: 1 } : null;
}

// 服务端/客户端共用的 sceneFx 白名单（纯对象）：mask 可为 none 清除；events 仅本拍一次性。
export function normalizeSceneFx(raw) {
  if (raw === undefined) return undefined;
  if (!raw || typeof raw !== "object") return null;
  const maskRaw = String(raw.mask ?? "").trim().toLowerCase();
  const mask = maskRaw === "none" || maskRaw === "clear" ? "none" : (SCENE_FX_MASKS.includes(maskRaw) ? maskRaw : "");
  const events = [...new Set((Array.isArray(raw.events) ? raw.events : []).map((item) => String(item || "").toLowerCase()).filter((kind) => SCENE_FX_EVENTS.includes(kind)))].slice(0, 4);
  if (!mask && !events.length) return null;
  return { ...(mask ? { mask } : {}), ...(events.length ? { events } : {}) };
}

// beatSceneFx：
// - undefined：旧存档/本地兜底/QA fixture → 沿用关键词检测（兼容旧数据）；
// - null：AI 已判断本拍没有遮罩/事件（保持当前环境，不做关键词检测）；
// - { mask, events }：AI 明确标记本拍开始/切换/清除遮罩，或发生一次性事件。
// 服务端每拍都会带 sceneFx 字段（AI 未标记时为 null），新回合完全由 AI 决定，避免“引用的温度文本”误加遮罩。
export function resolveSceneFx({ pageText = "", sceneText = "", sceneKey = "", previous = {}, beatSceneFx } = {}) {
  const prev = {
    sceneKey: String(previous.sceneKey || ""),
    overrideMask: String(previous.overrideMask || ""),
    suppressedMask: String(previous.suppressedMask || ""),
    ambientMask: String(previous.ambientMask || "")
  };
  const aiManaged = beatSceneFx !== undefined;
  let pageAmbientRaw = null;
  let sceneAmbient = null;
  let clears = new Set();
  let events = [];
  let aiMask = "";
  if (aiManaged) {
    // AI 模式：完全不看关键词；只采用 AI 的 sceneFx 标记。
    const fx = beatSceneFx && typeof beatSceneFx === "object" ? beatSceneFx : null;
    const rawMask = fx ? String(fx.mask ?? "").trim().toLowerCase() : "";
    if (rawMask === "none" || rawMask === "clear") aiMask = "none";
    else if (SCENE_FX_MASKS.includes(rawMask)) { aiMask = rawMask; pageAmbientRaw = ambientRuleFor(rawMask); }
    events = (Array.isArray(fx?.events) ? fx.events : []).map(sceneEventByKind).filter(Boolean).slice(0, 4);
  } else {
    pageAmbientRaw = detectSceneAmbient(pageText);
    sceneAmbient = detectSceneAmbient(sceneText);
    clears = detectSceneClears(pageText);
    events = detectSceneEvents(pageText);
  }
  const sceneChanged = Boolean(sceneKey) && sceneKey !== prev.sceneKey;

  let overrideMask = sceneChanged ? "" : prev.overrideMask;
  let suppressedMask = sceneChanged ? "" : prev.suppressedMask;
  if (aiManaged) {
    if (aiMask === "none") { overrideMask = ""; suppressedMask = ""; }
    else if (pageAmbientRaw) { overrideMask = pageAmbientRaw.mask; suppressedMask = ""; }
  } else {
    // 本页环境词若同时是“解除”语义（如“警报解除”），不作为新遮罩。
    const pageAmbient = pageAmbientRaw && !clears.has(pageAmbientRaw.mask) ? pageAmbientRaw : null;
    if (pageAmbient) {
      overrideMask = pageAmbient.mask;
      if (suppressedMask === pageAmbient.mask) suppressedMask = "";
    }
    for (const mask of clears) {
      if (overrideMask === mask) overrideMask = "";
      if (sceneAmbient && sceneAmbient.mask === mask) suppressedMask = mask;
    }
    if (pageAmbient) {
      overrideMask = pageAmbient.mask;
      if (clears.has(pageAmbient.mask)) overrideMask = "";
    }
  }

  const base = aiManaged ? null : (sceneAmbient && sceneAmbient.mask !== suppressedMask ? sceneAmbient : null);
  const override = overrideMask ? ambientRuleFor(overrideMask) : null;
  const ambient = override || base || null;
  const ambientMask = ambient?.mask || "";

  return {
    ambient: ambient ? { mask: ambient.mask, label: ambient.label, sound: ambient.sound, priority: ambient.priority } : null,
    events,
    clears: [...clears],
    ambientChanged: ambientMask !== prev.ambientMask,
    sceneChanged,
    aiManaged,
    state: { sceneKey: String(sceneKey || ""), overrideMask, suppressedMask, ambientMask }
  };
}

// 控制器：挂载 .scene-fx 覆盖层；observe() 按页触发遮罩、震动、闪白与音效。
export function createSceneEffects({ root = null, doc = null, reducedMotion = () => false, playSound = () => {}, now = () => Date.now() } = {}) {
  const documentRef = doc || (typeof document !== "undefined" ? document : null);
  const body = documentRef?.body || null;
  const shakeClasses = Object.keys(SCENE_SHAKE_DEFS).map((kind) => `scene-shake-${kind}`);
  const flashClasses = Object.keys(SCENE_SHAKE_DEFS).map((kind) => `scene-flash-${kind}`);
  let layer = null;
  let lastPageKey = "";
  let state = { sceneKey: "", overrideMask: "", suppressedMask: "", ambientMask: "" };
  let lastEvent = null;
  let lastRecord = null;
  let triggers = [];
  let shakeSeq = 0;
  let flashSeq = 0;
  let eventSeq = 0;
  let ambientSoundTimer = 0;
  let maskSwapTimer = 0;
  let maskClearTimer = 0;
  let transitioning = false;
  let pendingMask = "";
  // 遮罩切换：先淡出旧环境，再替换 data-mask 并淡入新环境，避免两张遮罩硬切。
  const MASK_SWITCH_OUT_MS = 460;
  const MASK_CLEAR_OUT_MS = 1050;
  const timers = new Set();

  function later(fn, ms) {
    const id = setTimeout(() => {
      timers.delete(id);
      try { fn(); } catch (_) {}
    }, Math.max(0, Number(ms) || 0));
    timers.add(id);
    return id;
  }

  function isReduced() {
    try { return Boolean(reducedMotion()); } catch (_) { return false; }
  }

  function cancelAmbientSound() {
    if (!ambientSoundTimer) return;
    clearTimeout(ambientSoundTimer);
    timers.delete(ambientSoundTimer);
    ambientSoundTimer = 0;
  }

  function ensureLayer() {
    if (layer && layer.isConnected) return layer;
    layer = root?.querySelector?.(".scene-fx") || documentRef?.querySelector?.(".scene-fx") || null;
    if (!layer) {
      layer = documentRef.createElement("div");
      layer.className = "scene-fx";
      layer.setAttribute("aria-hidden", "true");
      layer.innerHTML = '<div class="scene-fx__ambient"><div class="scene-fx__vignette"></div><div class="scene-fx__texture"></div></div><div class="scene-fx__flash"></div>';
      (root || body)?.appendChild(layer);
    } else if (!layer.querySelector(".scene-fx__ambient")) {
      // 兼容旧 DOM：把已有 vignette/texture 收进 ambient 包装层，统一做淡入淡出。
      const ambient = documentRef.createElement("div");
      ambient.className = "scene-fx__ambient";
      const vignette = layer.querySelector(".scene-fx__vignette");
      const texture = layer.querySelector(".scene-fx__texture");
      if (vignette) ambient.appendChild(vignette);
      if (texture) ambient.appendChild(texture);
      layer.insertBefore(ambient, layer.firstChild);
    }
    return layer;
  }

  function cancelMaskTimers() {
    if (maskSwapTimer) {
      clearTimeout(maskSwapTimer);
      timers.delete(maskSwapTimer);
      maskSwapTimer = 0;
    }
    if (maskClearTimer) {
      clearTimeout(maskClearTimer);
      timers.delete(maskClearTimer);
      maskClearTimer = 0;
    }
  }

  function markBodyMask(mask) {
    if (!body) return;
    if (mask) body.dataset.sceneMask = mask;
    else delete body.dataset.sceneMask;
    body.classList.toggle("scene-fx-masked", Boolean(mask));
  }

  function clearShake() {
    if (!body) return;
    body.classList.remove(...shakeClasses);
    if (body.dataset.sceneEvent) delete body.dataset.sceneEvent;
  }

  function triggerShake(event) {
    if (!body || !event) return;
    const def = SCENE_SHAKE_DEFS[event.shake] || SCENE_SHAKE_DEFS.impact;
    const seq = ++shakeSeq;
    body.classList.remove(...shakeClasses);
    void body.offsetWidth;
    body.style.setProperty("--scene-shake-amp", `${Math.max(2, Math.round(def.amp * (Number(event.intensity) || 1)))}px`);
    body.style.setProperty("--scene-shake-dur", `${def.duration}ms`);
    body.classList.add(`scene-shake-${event.shake}`);
    body.dataset.sceneEvent = event.kind;
    later(() => {
      if (seq !== shakeSeq || !body) return;
      body.classList.remove(...shakeClasses);
      if (body.dataset.sceneEvent === event.kind) delete body.dataset.sceneEvent;
    }, def.duration + 60);
  }

  function triggerFlash(event) {
    if (!body || !event) return;
    const def = SCENE_SHAKE_DEFS[event.shake] || SCENE_SHAKE_DEFS.impact;
    const seq = ++flashSeq;
    body.classList.remove(...flashClasses);
    void body.offsetWidth;
    body.classList.add(`scene-flash-${event.shake}`);
    later(() => {
      if (seq !== flashSeq || !body) return;
      body.classList.remove(...flashClasses);
    }, def.duration + 60);
  }

  function observe({ pageKey = "", pageText = "", sceneText = "", sceneKey = "", pageIndex = null } = {}) {
    if (!pageKey || pageKey === lastPageKey) return null;
    lastPageKey = pageKey;
    cancelAmbientSound();
    const result = resolveSceneFx({ pageText, sceneText, sceneKey, previous: state });
    state = result.state;
    const fx = ensureLayer();
    const mask = result.ambient?.mask || "";
    const previousMask = fx.dataset.mask || "";
    const reduced = isReduced();
    if (mask === previousMask) {
      // 同一遮罩：若刚好在 A→B 切换途中又回到 A，取消切换并淡回 A。
      if (transitioning || pendingMask) {
        cancelMaskTimers();
        transitioning = false;
        pendingMask = "";
        fx.classList.remove("is-switching");
      }
      fx.classList.toggle("is-active", Boolean(mask));
      if (body) {
        if (mask) body.dataset.sceneMask = mask;
        else delete body.dataset.sceneMask;
        body.classList.toggle("scene-fx-masked", Boolean(mask));
      }
    } else if (!mask) {
      // 环境解除：保留旧 data-mask 直到淡出结束，避免背景瞬间重置。
      cancelMaskTimers();
      transitioning = false;
      pendingMask = "";
      fx.classList.remove("is-switching", "is-active");
      if (body) {
        delete body.dataset.sceneMask;
        body.classList.remove("scene-fx-masked");
      }
      if (reduced) {
        fx.dataset.mask = "";
      } else {
        maskClearTimer = later(() => {
          maskClearTimer = 0;
          if (!fx.classList.contains("is-active") && !transitioning) fx.dataset.mask = "";
        }, MASK_CLEAR_OUT_MS);
      }
    } else if (!previousMask || reduced) {
      // 首次出现环境 / 减弱动态：直接切到目标遮罩，由 CSS 做淡入。
      cancelMaskTimers();
      transitioning = false;
      pendingMask = "";
      fx.classList.remove("is-switching");
      fx.dataset.mask = mask;
      fx.classList.add("is-active");
      markBodyMask(mask);
    } else {
      // A→B：先淡出旧遮罩（is-switching），460ms 后替换 data-mask 再淡入新遮罩。
      cancelMaskTimers();
      transitioning = true;
      pendingMask = mask;
      fx.classList.add("is-switching");
      maskSwapTimer = later(() => {
        maskSwapTimer = 0;
        if (!transitioning || pendingMask !== mask) return;
        fx.dataset.mask = mask;
        fx.classList.add("is-active");
        markBodyMask(mask);
        // 读取一次布局，确保移除 is-switching 时从 opacity:0 开始淡入。
        void fx.offsetWidth;
        fx.classList.remove("is-switching");
        transitioning = false;
        pendingMask = "";
      }, MASK_SWITCH_OUT_MS);
    }
    const event = result.events[0] || null;
    const sounds = [];
    if (event) {
      if (!isReduced()) {
        triggerShake(event);
        triggerFlash(event);
      }
      playSound(event.sound);
      sounds.push(event.sound);
      lastEvent = { kind: event.kind, label: event.label, sound: event.sound, at: now() };
      const seq = ++eventSeq;
      later(() => {
        if (seq !== eventSeq || !body) return;
        if (body.dataset.sceneEvent) delete body.dataset.sceneEvent;
      }, (SCENE_SHAKE_DEFS[event.shake]?.duration || 500) + 80);
    }
    if (result.ambient && (result.ambientChanged || result.sceneChanged)) {
      const ambientSound = result.ambient.sound || "";
      if (ambientSound) {
        if (event) {
          ambientSoundTimer = later(() => {
            ambientSoundTimer = 0;
            playSound(ambientSound);
          }, 560);
        } else {
          playSound(ambientSound);
        }
        sounds.push(ambientSound);
      }
    }
    lastRecord = {
      pageKey,
      pageIndex: Number.isInteger(pageIndex) ? pageIndex : null,
      at: now(),
      ambient: mask,
      ambientLabel: result.ambient?.label || "",
      event: event?.kind || "",
      eventLabel: event?.label || "",
      sounds,
      sceneChanged: result.sceneChanged
    };
    triggers = [...triggers, lastRecord].slice(-12);
    return lastRecord;
  }

  function getState() {
    return {
      mask: layer?.dataset.mask || "",
      active: Boolean(layer && layer.classList.contains("is-active")),
      transitioning: Boolean(transitioning),
      pendingMask: pendingMask || "",
      switchOutMs: MASK_SWITCH_OUT_MS,
      event: lastEvent?.kind || "",
      lastEvent,
      sounds: lastRecord?.sounds || [],
      triggers: triggers.slice(),
      sceneKey: state.sceneKey,
      ambientState: { ...state },
      reducedMotion: isReduced()
    };
  }

  function destroy() {
    cancelAmbientSound();
    cancelMaskTimers();
    transitioning = false;
    pendingMask = "";
    for (const id of timers) clearTimeout(id);
    timers.clear();
    clearShake();
    if (body) {
      body.classList.remove(...flashClasses, "scene-fx-masked");
      if (body.dataset.sceneMask) delete body.dataset.sceneMask;
      if (body.dataset.sceneEvent) delete body.dataset.sceneEvent;
      body.style.removeProperty("--scene-shake-amp");
      body.style.removeProperty("--scene-shake-dur");
    }
    if (layer) layer.remove();
    layer = null;
    lastPageKey = "";
  }

  return { observe, getState, destroy };
}
