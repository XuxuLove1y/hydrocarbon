// 烃 / 移动版 M4 — 声音：内置 BGM（离线 AAC）+ 本机自定义曲目（IndexedDB）+ 轻量合成音效。
// 独立实现：不引入桌面 bgm.js / 服务端；只复用桌面 BGM 资产（构建时转 m4a）。
// 解析规则：手动选曲 > 当前场景绑定 > 当前氛围绑定 > 内置默认曲目（标题 / 游戏）。
// iOS 自动播放限制：首次点按/触摸/按键后解锁；在此之前只记录期望曲目。

const STORAGE_KEY = "coal-e-mobile-audio-v1";
const MUSIC_KEY = "coal-e-mobile-music-v1";
const MUSIC_DB_NAME = "coal-e-mobile-music";
const MUSIC_STORE = "tracks";
const MUSIC_VERSION = 1;
const MAX_MUSIC_BYTES = 30 * 1024 * 1024;
const MUSIC_SCENE_LIMIT = 60;
const MUSIC_SCENE_NAME_MAX = 80;
const PREVIEW_MS = 8000;
const MUSIC_MOOD_KEYS = Object.freeze(["field", "tense", "battle", "heroic", "sad"]);
const MOOD_LABELS = Object.freeze({ field: "探索", tense: "紧张", battle: "战斗", heroic: "昂扬", sad: "感伤" });
// 日常氛围修复（2026-12-23）：移动端此前「命中一个词就切歌、永不回落」，战斗/激昂很容易一直挂在日常场景。
// 对齐桌面端思路并更偏向日常：按强/弱词计分、阈值过滤、最短驻留 18s、战斗可立即打断、30s 无新情绪回落探索；
// 并把日常误触词（单个「血/死/杀/敌人」等）移出强触发，激昂/紧张/悲伤需要更明确的组合才触发。
const MOOD_MIN_HOLD_MS = 18000;
const MOOD_DECAY_MS = 30000;
const MOOD_RULES = Object.freeze({
  battle: [
    ["爆炸", 2], ["枪声", 2], ["枪响", 2], ["开火", 2], ["开枪", 2], ["交火", 2], ["射击", 2],
    ["战斗", 2], ["厮杀", 2], ["搏斗", 2], ["中弹", 2], ["流血", 2], ["鲜血", 2], ["追杀", 2], ["砍中", 2],
    ["攻击", 1], ["击中", 1], ["挥砍", 1], ["格挡", 1], ["闪避", 1], ["受伤", 1], ["倒地", 1], ["逃命", 1], ["怒吼", 1]
  ],
  sad: [
    ["死亡", 2], ["死去", 2], ["牺牲", 2], ["葬礼", 2], ["墓地", 2], ["遗书", 2], ["遗体", 2],
    ["永别", 2], ["痛哭", 2], ["悲伤", 2], ["悲痛", 2], ["哀悼", 2], ["告别", 1], ["哭泣", 1],
    ["泪", 1], ["失去", 1], ["绝望", 1], ["孤独", 1], ["崩溃", 1], ["死", 1]
  ],
  heroic: [
    ["胜利", 2], ["凯旋", 2], ["欢呼", 2], ["喝彩", 2], ["逆转", 2], ["激昂", 2], ["荣耀", 2], ["曙光", 2], ["冲啊", 2],
    ["决心", 1], ["信念", 1], ["誓言", 1], ["挺身", 1], ["希望", 1], ["守护", 1], ["坚持", 1], ["高举", 1], ["燃", 1]
  ],
  tense: [
    ["潜行", 2], ["屏息", 2], ["埋伏", 2], ["监视", 2], ["警报", 2], ["倒计时", 2], ["陷阱", 2],
    ["窥视", 2], ["诡异", 2], ["悬疑", 2], ["躲藏", 2], ["跟踪", 1], ["低语", 1], ["脚步", 1],
    ["逼近", 1], ["黑暗", 1], ["不安", 1], ["紧张", 1], ["心跳", 1], ["搜查", 1]
  ]
});
// 日常场景对「激昂/紧张/悲伤」更保守：激昂需 4 分（如「胜利的欢呼」），紧张需 4 分、悲伤需 3 分；战斗 2 分即触发。
const MOOD_MIN_SCORE = Object.freeze({ battle: 2, sad: 3, heroic: 4, tense: 4 });
const CUSTOM_KEY_RE = /^custom:[a-z0-9][a-z0-9-]{0,39}$/;
const MUSIC_EXT_MIME = Object.freeze({
  mp3: ["audio/mpeg", "audio/mp3", "audio/x-mpeg", "audio/mpeg3", "audio/x-mp3"],
  wav: ["audio/wav", "audio/x-wav", "audio/wave", "audio/vnd.wave"],
  ogg: ["audio/ogg", "application/ogg", "audio/opus", "audio/x-ogg"],
  m4a: ["audio/mp4", "audio/x-m4a", "audio/m4a", "video/mp4"],
  flac: ["audio/flac", "audio/x-flac"]
});
const TRACKS = {
  title: { file: "title-theme", label: "标题" },
  field: { file: "field-theme", label: "日常 / 原野" },
  tense: { file: "tense-theme", label: "紧张" },
  battle: { file: "battle-theme", label: "战斗" },
  heroic: { file: "heroic-theme", label: "昂扬" },
  sad: { file: "sad-theme", label: "感伤" }
};
const DEFAULT_PREFS = { enabled: true, volume: 0.55, sfx: true, sfxVolume: 0.55 };

let prefs = loadPrefs();
let music = loadMusicState();
let customTracks = new Map();
let failedKeys = new Set();
let libraryLoaded = false;
let libraryLoading = null;
let libraryError = "";
let playbackWarning = "";
let recentScenes = [];
let audio = null;
let currentKey = "";
let currentObjectUrl = "";
let switching = false;
let unlocked = false;
let currentRoute = "title";
let mood = "field";
let lastMoodAt = 0;
let sceneContext = { name: "", location: "" };
let previewing = false;
let previewKey = "";
let previewTimer = 0;
let fadeTimer = 0;
let playToken = 0;
let sfxContext = null;
let initialized = false;
const listeners = new Set();

function loadPrefs() {
  try {
    const raw = JSON.parse(localStorage.getItem(STORAGE_KEY) || "null");
    if (!raw || typeof raw !== "object") return { ...DEFAULT_PREFS };
    return {
      enabled: raw.enabled !== false,
      volume: Math.max(0, Math.min(1, Number(raw.volume) || DEFAULT_PREFS.volume)),
      sfx: raw.sfx !== false,
      sfxVolume: Math.max(0, Math.min(1, Number(raw.sfxVolume ?? DEFAULT_PREFS.sfxVolume)))
    };
  } catch (_) { return { ...DEFAULT_PREFS }; }
}
function savePrefs() { try { localStorage.setItem(STORAGE_KEY, JSON.stringify(prefs)); } catch (_) {} }

function normalizeSceneName(value) {
  const name = String(value ?? "").replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim();
  return name.slice(0, MUSIC_SCENE_NAME_MAX);
}

function defaultMusicState() {
  return { version: MUSIC_VERSION, manual: "auto", bindings: { moods: {}, scenes: {} } };
}

function loadMusicState() {
  try {
    const raw = JSON.parse(localStorage.getItem(MUSIC_KEY) || "null");
    if (!raw || typeof raw !== "object") return defaultMusicState();
    const manual = typeof raw.manual === "string" && raw.manual ? raw.manual : "auto";
    const moods = {};
    const rawMoods = raw.bindings && typeof raw.bindings.moods === "object" && !Array.isArray(raw.bindings.moods) ? raw.bindings.moods : {};
    for (const key of MUSIC_MOOD_KEYS) {
      if (typeof rawMoods[key] === "string" && rawMoods[key]) moods[key] = rawMoods[key];
    }
    const scenes = {};
    const rawScenes = raw.bindings && typeof raw.bindings.scenes === "object" && !Array.isArray(raw.bindings.scenes) ? raw.bindings.scenes : {};
    for (const [rawName, value] of Object.entries(rawScenes)) {
      const name = normalizeSceneName(rawName);
      if (!name || typeof value !== "string" || !value) continue;
      if (Object.keys(scenes).length >= MUSIC_SCENE_LIMIT && !Object.prototype.hasOwnProperty.call(scenes, name)) continue;
      scenes[name] = value;
    }
    return { version: MUSIC_VERSION, manual, bindings: { moods, scenes } };
  } catch (_) { return defaultMusicState(); }
}
function saveMusicState() {
  try {
    localStorage.setItem(MUSIC_KEY, JSON.stringify({
      version: MUSIC_VERSION,
      manual: music.manual,
      bindings: { moods: { ...music.bindings.moods }, scenes: { ...music.bindings.scenes } }
    }));
  } catch (_) {}
}

function isBuiltinKey(key) { return Object.prototype.hasOwnProperty.call(TRACKS, String(key || "")); }
function isCustomKey(key) { return CUSTOM_KEY_RE.test(String(key || "")); }
function isKnownTrackKey(key) { return isBuiltinKey(key) || isCustomKey(key); }
function customRecord(key) { return customTracks.get(String(key || "")) || null; }
function customUsable(key) { const rec = customRecord(key); return Boolean(rec && rec.blob && Number(rec.size) > 0); }
function isUsableTrackKey(key) {
  const value = String(key || "");
  if (isBuiltinKey(value)) return !failedKeys.has(value);
  if (isCustomKey(value)) return customUsable(value) && !failedKeys.has(value);
  return false;
}

export function audioTrackLabel(key = currentKey) {
  const value = String(key || "");
  if (!value) return "";
  if (isBuiltinKey(value)) return TRACKS[value].label;
  const rec = customRecord(value);
  if (rec) return rec.name || rec.label || "自定义曲目";
  return isCustomKey(value) ? "自定义曲目" : value;
}

function defaultBuiltinKey() {
  if (currentRoute === "game") return MUSIC_MOOD_KEYS.includes(mood) ? mood : "field";
  return "title";
}

// 解析优先级：手动选曲 > 场景绑定（场景名/地点，精确/忽略大小写）> 氛围绑定 > 内置默认。
function resolveTrackInfo() {
  const manual = music.manual;
  if (manual !== "auto" && isUsableTrackKey(manual)) return { key: manual, source: "manual", scene: "", mood: "" };
  if (currentRoute === "game") {
    const scenes = music.bindings.scenes || {};
    const names = [normalizeSceneName(sceneContext.name), normalizeSceneName(sceneContext.location)].filter(Boolean);
    for (const name of names) {
      if (scenes[name] && isUsableTrackKey(scenes[name])) return { key: scenes[name], source: "scene", scene: name, mood: "" };
    }
    const lower = new Map(Object.entries(scenes).map(([name, value]) => [name.toLowerCase(), { name, value }]));
    for (const name of names) {
      const hit = lower.get(name.toLowerCase());
      if (hit && isUsableTrackKey(hit.value)) return { key: hit.value, source: "scene", scene: hit.name, mood: "" };
    }
    const m = MUSIC_MOOD_KEYS.includes(mood) ? mood : "field";
    const bound = music.bindings.moods ? music.bindings.moods[m] : "";
    if (bound && isUsableTrackKey(bound)) return { key: bound, source: "mood", scene: "", mood: m };
    return { key: m, source: "default", scene: "", mood: m };
  }
  return { key: "title", source: "default", scene: "", mood: "title" };
}

function sourceText(info) {
  if (info.source === "manual") return "手动选曲";
  if (info.source === "scene") return `场景绑定「${info.scene}」`;
  if (info.source === "mood") return `氛围绑定「${MOOD_LABELS[info.mood] || info.mood}」`;
  return currentRoute === "game" ? "默认曲目" : "标题默认";
}

function previewKeyUsable() { return previewing && isUsableTrackKey(previewKey) ? previewKey : ""; }

export function getAudioPrefs() { return { ...prefs }; }

export function audioState() {
  const info = resolveTrackInfo();
  const previewActive = previewKeyUsable();
  return {
    enabled: prefs.enabled,
    volume: prefs.volume,
    sfx: prefs.sfx,
    sfxVolume: prefs.sfxVolume,
    unlocked,
    route: currentRoute,
    mood,
    key: currentKey,
    label: audioTrackLabel(currentKey),
    src: audio?.getAttribute?.("src") || audio?.src || "",
    paused: audio ? audio.paused : true,
    // 新增：解析/试听/本机曲库信息（旧字段保持不变）
    source: previewActive ? "preview" : info.source,
    sourceLabel: previewActive ? "试听中" : sourceText(info),
    resolved: { ...info },
    resolvedLabel: audioTrackLabel(info.key),
    manual: music.manual,
    scene: { ...sceneContext },
    previewing: Boolean(previewActive),
    previewKey: previewActive,
    previewingLabel: previewActive ? audioTrackLabel(previewActive) : "",
    customCount: customTracks.size,
    warning: playbackWarning,
    libraryLoaded,
    libraryError
  };
}

export function getMusicState() {
  const info = resolveTrackInfo();
  const previewActive = previewKeyUsable();
  return {
    version: MUSIC_VERSION,
    manual: music.manual,
    bindings: { moods: { ...music.bindings.moods }, scenes: { ...music.bindings.scenes } },
    moods: MUSIC_MOOD_KEYS.map((key) => ({ key, label: MOOD_LABELS[key] || key, defaultKey: key, defaultLabel: TRACKS[key]?.label || key })),
    route: currentRoute,
    inGame: currentRoute === "game",
    mood,
    moodLabel: MOOD_LABELS[mood] || mood,
    scene: { ...sceneContext },
    recentScenes: [...recentScenes],
    trackInfo: info,
    sourceLabel: previewActive ? "试听中" : sourceText(info),
    resolvedLabel: audioTrackLabel(info.key),
    nowPlaying: {
      enabled: prefs.enabled,
      unlocked,
      key: currentKey,
      label: audioTrackLabel(currentKey),
      paused: audio ? audio.paused : true,
      previewing: Boolean(previewActive),
      previewKey: previewActive,
      previewingLabel: previewActive ? audioTrackLabel(previewActive) : ""
    },
    customCount: customTracks.size,
    loaded: libraryLoaded,
    loading: Boolean(libraryLoading),
    error: libraryError,
    warning: playbackWarning
  };
}

export function listMusicTracks() {
  const builtins = Object.keys(TRACKS).map((key) => ({ key, label: TRACKS[key].label, builtin: true, custom: false, file: TRACKS[key].file }));
  const customs = [...customTracks.values()]
    .sort((a, b) => Number(a.createdAt || 0) - Number(b.createdAt || 0))
    .map((rec) => ({
      key: rec.key,
      label: rec.name || "自定义曲目",
      name: rec.name || "自定义曲目",
      builtin: false,
      custom: true,
      size: Number(rec.size) || 0,
      type: rec.type || "",
      createdAt: Number(rec.createdAt) || 0,
      fileName: rec.fileName || rec.name || ""
    }));
  return [...builtins, ...customs];
}

export function onAudioChange(listener) {
  if (typeof listener !== "function") return () => {};
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function notify() {
  const snapshot = audioState();
  for (const listener of [...listeners]) {
    try { listener(snapshot); } catch (_) {}
  }
}

function volumeTarget() {
  if (!prefs.enabled && !previewing) return 0;
  return prefs.volume;
}

function fadeTo(target, ms = 420) {
  if (!audio) return;
  window.clearInterval(fadeTimer);
  fadeTimer = 0;
  const start = Number(audio.volume) || 0;
  const startedAt = performance.now();
  const timer = window.setInterval(() => {
    if (!audio) { window.clearInterval(timer); fadeTimer = 0; return; }
    const ratio = Math.min(1, (performance.now() - startedAt) / Math.max(1, ms));
    audio.volume = Math.max(0, Math.min(1, start + (target - start) * ratio));
    if (ratio >= 1) { window.clearInterval(timer); if (fadeTimer === timer) fadeTimer = 0; }
  }, 40);
  fadeTimer = timer;
}

function releaseObjectUrl(url) {
  if (!url) return;
  window.setTimeout(() => { try { URL.revokeObjectURL(url); } catch (_) {} }, 200);
}

function stopBgm() {
  window.clearInterval(fadeTimer);
  fadeTimer = 0;
  if (audio) { try { audio.pause(); } catch (_) {} }
  currentKey = "";
  const oldUrl = currentObjectUrl;
  currentObjectUrl = "";
  if (audio) { try { audio.removeAttribute("src"); audio.load(); } catch (_) {} }
  if (oldUrl) window.setTimeout(() => { try { URL.revokeObjectURL(oldUrl); } catch (_) {} }, 0);
}

function ensureAudio() {
  if (audio) return audio;
  try {
    audio = new Audio();
    audio.loop = true;
    audio.preload = "auto";
    audio.setAttribute("playsinline", "");
    audio.volume = 0;
    audio.addEventListener("error", () => {
      if (switching || !currentKey) return;
      const code = audio?.error?.code;
      if (code === 1) return; // MEDIA_ERR_ABORTED：切换/清理引起的正常中断
      failPlayback(currentKey, audio?.error);
    });
    return audio;
  } catch (_) { return null; }
}

function trackSource(key) {
  if (isBuiltinKey(key)) return { src: `/apps/web/offline/content/bgm/${TRACKS[key].file}.m4a`, objectUrl: "", kind: "builtin" };
  if (isCustomKey(key)) {
    const rec = customRecord(key);
    if (rec && rec.blob) {
      try {
        const url = URL.createObjectURL(rec.blob);
        return { src: url, objectUrl: url, kind: "custom" };
      } catch (_) {}
    }
  }
  return null;
}

function clearPreviewTimer() {
  if (previewTimer) { window.clearTimeout(previewTimer); previewTimer = 0; }
}

function failPlayback(key, error) {
  const target = String(key || "");
  if (!target || failedKeys.has(target)) return;
  failedKeys.add(target);
  const label = audioTrackLabel(target);
  playbackWarning = `《${label || "自定义曲目"}》无法播放，已回退到内置曲目；请检查文件格式或重新上传。`;
  if (previewing && previewKey === target) {
    clearPreviewTimer();
    previewing = false;
    previewKey = "";
    currentKey = "";
    if (unlocked && prefs.enabled) applyTrack(true); else stopBgm();
  } else if (currentKey === target) {
    currentKey = "";
    if (unlocked) applyTrack(true); else stopBgm();
  }
  notify();
}

function desiredKey() {
  const previewActive = previewKeyUsable();
  if (previewActive) return previewActive;
  if (!prefs.enabled) return "";
  return resolveTrackInfo().key;
}

function playCurrent(el, key, token = playToken) {
  let promise;
  try { promise = el.play(); } catch (error) { failPlayback(key, error); return; }
  if (promise && typeof promise.then === "function") {
    promise.then(() => {
      if (token !== playToken || currentKey !== key) return;
      fadeTo(volumeTarget());
      notify();
    }).catch((error) => {
      if (token !== playToken || currentKey !== key) return;
      if (error?.name === "NotAllowedError" || error?.name === "AbortError") return;
      failPlayback(key, error);
    });
  } else {
    fadeTo(volumeTarget());
    notify();
  }
}

function applyTrack(force = false) {
  const key = desiredKey();
  if (!key) { stopBgm(); notify(); return; }
  if (!unlocked) { notify(); return; }
  const el = ensureAudio();
  if (!el) return;
  if (currentKey === key && !el.error) {
    if (el.paused) { playCurrent(el, key); }
    else if (force) { fadeTo(volumeTarget(), 140); }
    return;
  }
  const res = trackSource(key);
  if (!res) {
    if (isCustomKey(key) && !failedKeys.has(key)) {
      failedKeys.add(key);
      playbackWarning = `《${audioTrackLabel(key)}》文件缺失，已回退到内置曲目。`;
      currentKey = "";
      applyTrack(true);
    } else {
      stopBgm();
      notify();
    }
    return;
  }
  const token = ++playToken;
  const oldUrl = currentObjectUrl;
  currentKey = key;
  currentObjectUrl = res.objectUrl || "";
  switching = true;
  try {
    el.pause();
    el.src = res.src;
    el.currentTime = 0;
    el.volume = 0;
    el.load();
  } catch (_) {}
  switching = false;
  if (oldUrl && oldUrl !== currentObjectUrl) releaseObjectUrl(oldUrl);
  playCurrent(el, key, token);
  notify();
}

function unlock() {
  if (unlocked) return;
  unlocked = true;
  if (prefs.enabled || previewing) applyTrack(true);
  notify();
}

function pushRecentScene(name) {
  const value = normalizeSceneName(name);
  if (!value) return;
  recentScenes = [value, ...recentScenes.filter((item) => item !== value)].slice(0, 8);
}

function updateSceneContext(sceneName = "", location = "") {
  const next = { name: normalizeSceneName(sceneName), location: normalizeSceneName(location) };
  pushRecentScene(next.name);
  pushRecentScene(next.location);
  const changed = next.name !== sceneContext.name || next.location !== sceneContext.location;
  sceneContext = next;
  return changed;
}

export function inferMobileMood(value) {
  const haystack = String(value ?? "").toLowerCase();
  if (!haystack.trim()) return "";
  let best = "";
  let bestScore = 0;
  for (const mood of ["battle", "sad", "heroic", "tense"]) {
    let score = 0;
    for (const [word, weight] of MOOD_RULES[mood]) {
      if (!weight) continue;
      let index = 0;
      while (true) {
        const at = haystack.indexOf(word, index);
        if (at < 0) break;
        score += weight;
        index = at + word.length;
      }
    }
    if (score > bestScore) { best = mood; bestScore = score; }
  }
  return bestScore >= (MOOD_MIN_SCORE[best] || 2) ? best : "";
}

// 纯函数：给定当前氛围/上次切换时间/文本/当前时间，返回下一状态。便于单测与跨端复用。
export function nextMobileMood(current, lastMoodAt, value, now = Date.now()) {
  const stamp = Number.isFinite(Number(now)) ? Number(now) : Date.now();
  const cur = MUSIC_MOOD_KEYS.includes(current) ? current : "field";
  const last = Number.isFinite(Number(lastMoodAt)) ? Number(lastMoodAt) : 0;
  const inferred = inferMobileMood(value);
  if (inferred) {
    if (inferred === cur) return { mood: cur, lastMoodAt: last, changed: false };
    const elapsed = stamp - last;
    if (inferred === "battle" || last === 0 || elapsed >= MOOD_MIN_HOLD_MS) {
      return { mood: inferred, lastMoodAt: stamp, changed: true };
    }
    return { mood: cur, lastMoodAt: last, changed: false };
  }
  if (cur !== "field" && stamp - last >= MOOD_DECAY_MS) {
    return { mood: "field", lastMoodAt: stamp, changed: true };
  }
  return { mood: cur, lastMoodAt: last, changed: false };
}

function updateMoodFromText(value, now = Date.now()) {
  const text = String(value || "");
  if (!text.trim()) {
    // 空文本也允许触发衰减，避免一直停在激昂/战斗。
    const decayed = nextMobileMood(mood, lastMoodAt, "", now);
    if (!decayed.changed) return false;
    mood = decayed.mood; lastMoodAt = decayed.lastMoodAt;
    return true;
  }
  const next = nextMobileMood(mood, lastMoodAt, text, now);
  if (!next.changed) return false;
  mood = next.mood; lastMoodAt = next.lastMoodAt;
  return true;
}

// 进入游戏/读档时按「当前正在看的这段文字」同步氛围，而不是拿开局文本覆盖（读档到日常场景时不再沿用开局的激昂/战斗）。
export function syncMoodToNarration(value = "") {
  const inferred = inferMobileMood(value);
  const target = inferred || "field";
  const changed = target !== mood || (target === "field" && lastMoodAt !== 0);
  mood = target;
  lastMoodAt = target === "field" ? 0 : Date.now();
  if (changed) {
    if (currentRoute === "game" && unlocked && !previewing && prefs.enabled) applyTrack(false);
    else notify();
  }
  return target;
}

/* ---------------- 本机曲库（IndexedDB） ---------------- */

function openMusicDb() {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") { reject(new Error("当前环境不支持本机音乐库（IndexedDB）")); return; }
    let request;
    try { request = indexedDB.open(MUSIC_DB_NAME, 1); } catch (error) { reject(error); return; }
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(MUSIC_STORE)) db.createObjectStore(MUSIC_STORE, { keyPath: "key" });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error("无法打开本机音乐库"));
  });
}

async function dbTask(mode, run) {
  const db = await openMusicDb();
  return new Promise((resolve, reject) => {
    let result;
    let tx;
    try {
      tx = db.transaction(MUSIC_STORE, mode);
      const store = tx.objectStore(MUSIC_STORE);
      const request = run(store);
      if (request) {
        request.onsuccess = () => { result = request.result; };
        request.onerror = () => reject(request.error || new Error("音乐库操作失败"));
      }
      tx.oncomplete = () => { try { db.close(); } catch (_) {} resolve(result); };
      tx.onerror = () => { try { db.close(); } catch (_) {} reject(tx.error || new Error("音乐库操作失败")); };
      tx.onabort = () => { try { db.close(); } catch (_) {} reject(tx.error || new Error("音乐库操作已取消")); };
    } catch (error) {
      try { db.close(); } catch (_) {}
      reject(error);
    }
  });
}

async function sniffMusicKind(file) {
  const fileName = String(file?.name || "");
  const ext = (fileName.match(/\.([a-z0-9]+)$/i)?.[1] || "").toLowerCase();
  if (!MUSIC_EXT_MIME[ext]) throw new Error("不支持的音乐格式（仅支持 MP3 / WAV / OGG / M4A / FLAC）");
  const type = String(file.type || "").toLowerCase();
  const allowed = MUSIC_EXT_MIME[ext];
  if (type && !type.startsWith("audio/") && !allowed.includes(type) && type !== "application/ogg" && type !== "application/octet-stream" && type !== "video/mp4") {
    throw new Error("文件类型不是音频（仅支持 MP3 / WAV / OGG / M4A / FLAC）");
  }
  let head = new Uint8Array(0);
  try { head = new Uint8Array(await file.slice(0, 16).arrayBuffer()); } catch (_) {}
  const ascii = (from, to) => String.fromCharCode(...head.slice(from, to));
  let magicOk = false;
  if (ext === "wav") magicOk = ascii(0, 4) === "RIFF" && ascii(8, 12) === "WAVE";
  else if (ext === "ogg") magicOk = ascii(0, 4) === "OggS";
  else if (ext === "flac") magicOk = ascii(0, 4) === "fLaC";
  else if (ext === "m4a") magicOk = ascii(4, 8) === "ftyp";
  else if (ext === "mp3") magicOk = ascii(0, 3) === "ID3" || (head[0] === 0xFF && (head[1] & 0xE0) === 0xE0);
  if (!magicOk) throw new Error(`文件内容不是有效的 ${ext.toUpperCase()} 音频`);
  return { ext, mime: allowed[0] };
}

function pruneMusicState() {
  let changed = false;
  if (music.manual !== "auto" && !isKnownTrackKey(music.manual)) { music.manual = "auto"; changed = true; }
  for (const [key, value] of Object.entries(music.bindings.moods || {})) {
    if (typeof value !== "string" || !isKnownTrackKey(value)) { delete music.bindings.moods[key]; changed = true; }
  }
  for (const [name, value] of Object.entries(music.bindings.scenes || {})) {
    if (typeof value !== "string" || !isKnownTrackKey(value)) { delete music.bindings.scenes[name]; changed = true; }
  }
  if (changed) saveMusicState();
}

export function refreshMusicLibrary({ force = false } = {}) {
  if (libraryLoading) return libraryLoading;
  if (libraryLoaded && !force) return Promise.resolve(getMusicState());
  libraryLoading = (async () => {
    try {
      const rows = await dbTask("readonly", (store) => store.getAll());
      const next = new Map();
      for (const row of Array.isArray(rows) ? rows : []) {
        if (!row || !isCustomKey(row.key) || !(row.blob instanceof Blob) || !row.blob.size) continue;
        const name = String(row.name || "自定义曲目").trim().slice(0, 80) || "自定义曲目";
        next.set(row.key, { ...row, name, label: name, size: Number(row.size) || row.blob.size, type: row.type || row.blob.type || "" });
      }
      customTracks = next;
      failedKeys = new Set();
      libraryError = "";
      libraryLoaded = true;
      pruneMusicState();
      if (unlocked && (prefs.enabled || previewing)) applyTrack(false);
      else notify();
    } catch (error) {
      libraryError = error?.message || "无法读取本机音乐库";
      libraryLoaded = true;
      notify();
    } finally {
      libraryLoading = null;
    }
    return getMusicState();
  })();
  return libraryLoading;
}

export async function saveCustomMusicFile(file) {
  if (!file) throw new Error("未选择音乐文件");
  if (typeof file.size !== "number" || file.size <= 0) throw new Error("音乐文件为空");
  if (file.size > MAX_MUSIC_BYTES) throw new Error("音乐文件不能超过 30MB");
  const { ext, mime } = await sniffMusicKind(file);
  const stamp = Date.now();
  const id = `m${stamp.toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
  const key = `custom:${id}`;
  const name = String(file.name || "自定义曲目").replace(/\.[^.]+$/, "").trim().slice(0, 80) || "自定义曲目";
  const record = {
    key, id, name, fileName: String(file.name || `${name}.${ext}`).slice(0, 160),
    size: file.size, type: mime, ext, createdAt: stamp, blob: file
  };
  try {
    await dbTask("readwrite", (store) => store.put(record));
  } catch (error) {
    throw new Error("保存到本机音乐库失败：" + (error?.message || "IndexedDB 不可用"));
  }
  customTracks.set(key, record);
  failedKeys.delete(key);
  playbackWarning = "";
  notify();
  return { key, label: name, name, size: record.size, type: mime, createdAt: stamp, builtin: false, custom: true };
}

export async function deleteCustomMusicTrack(key) {
  const target = String(key || "");
  if (!isCustomKey(target)) throw new Error("只能删除自定义曲目");
  const record = customRecord(target);
  try {
    await dbTask("readwrite", (store) => store.delete(target));
  } catch (error) {
    throw new Error("删除自定义曲目失败：" + (error?.message || "IndexedDB 不可用"));
  }
  customTracks.delete(target);
  failedKeys.delete(target);
  playbackWarning = "";
  const removed = { key: target, name: record?.name || audioTrackLabel(target), label: record?.name || audioTrackLabel(target) };
  if (previewing && previewKey === target) { clearPreviewTimer(); previewing = false; previewKey = ""; }
  let changed = false;
  for (const [moodKey, value] of Object.entries(music.bindings.moods || {})) {
    if (value === target) { delete music.bindings.moods[moodKey]; changed = true; }
  }
  for (const [name, value] of Object.entries(music.bindings.scenes || {})) {
    if (value === target) { delete music.bindings.scenes[name]; changed = true; }
  }
  if (music.manual === target) { music.manual = "auto"; changed = true; }
  if (changed) saveMusicState();
  if (currentKey === target) {
    currentKey = "";
    if (unlocked && (prefs.enabled || previewing)) applyTrack(true); else stopBgm();
  } else if (unlocked && (prefs.enabled || previewing)) {
    applyTrack(false);
  }
  notify();
  return removed;
}

export function previewMusicTrack(key) {
  const target = String(key || "");
  if (!target || !isUsableTrackKey(target)) return false;
  playbackWarning = "";
  unlocked = true;
  clearPreviewTimer();
  previewing = true;
  previewKey = target;
  applyTrack(true);
  previewTimer = window.setTimeout(() => {
    previewTimer = 0;
    previewing = false;
    previewKey = "";
    if (unlocked) applyTrack(true); else notify();
  }, PREVIEW_MS);
  return true;
}

export function stopMusicPreview() {
  if (!previewing) return false;
  clearPreviewTimer();
  previewing = false;
  previewKey = "";
  if (unlocked) applyTrack(true); else notify();
  return true;
}

export function setManualMusicTrack(key = "auto") {
  const next = key === "auto" || key === "" || key == null ? "auto" : String(key);
  if (next !== "auto" && !isUsableTrackKey(next)) throw new Error("曲目不存在、文件缺失或无法播放");
  if (music.manual === next) return getMusicState();
  music = { ...music, manual: next };
  saveMusicState();
  playbackWarning = "";
  if (previewing) { clearPreviewTimer(); previewing = false; previewKey = ""; }
  if (unlocked) applyTrack(true); else notify();
  return getMusicState();
}

export function bindMusicMood(moodKey, trackKey = "") {
  const m = String(moodKey || "");
  if (!MUSIC_MOOD_KEYS.includes(m)) throw new Error("未知的氛围类型");
  const value = trackKey ? String(trackKey) : "";
  if (value && !isUsableTrackKey(value)) throw new Error("曲目不存在、文件缺失或无法播放");
  const moods = { ...(music.bindings.moods || {}) };
  if (value) moods[m] = value; else delete moods[m];
  music = { ...music, bindings: { ...music.bindings, moods } };
  saveMusicState();
  playbackWarning = "";
  if (!previewing && currentRoute === "game" && unlocked && prefs.enabled) applyTrack(false); else notify();
  return getMusicState();
}

export function bindMusicScene(sceneName, trackKey = "") {
  const name = normalizeSceneName(sceneName);
  const value = trackKey ? String(trackKey) : "";
  if (!name && value) throw new Error("场景名称不能为空");
  if (value && !isUsableTrackKey(value)) throw new Error("曲目不存在、文件缺失或无法播放");
  const scenes = { ...(music.bindings.scenes || {}) };
  const existing = Object.keys(scenes).find((key) => key === name || key.toLowerCase() === name.toLowerCase());
  if (value) {
    if (existing && existing !== name) delete scenes[existing];
    if (!existing && Object.keys(scenes).length >= MUSIC_SCENE_LIMIT) throw new Error(`场景绑定最多 ${MUSIC_SCENE_LIMIT} 条`);
    scenes[name] = value;
  } else if (existing) {
    delete scenes[existing];
  } else if (name && Object.prototype.hasOwnProperty.call(scenes, name)) {
    delete scenes[name];
  }
  music = { ...music, bindings: { ...music.bindings, scenes } };
  saveMusicState();
  playbackWarning = "";
  if (!previewing && currentRoute === "game" && unlocked && prefs.enabled) applyTrack(false); else notify();
  return getMusicState();
}

export function unbindMusicScene(sceneName) { return bindMusicScene(sceneName, ""); }

/* ---------------- 场景 / 路线 / 叙事 ---------------- */

export function setMusicScene(sceneName = "", location = "") {
  const changed = updateSceneContext(sceneName, location);
  if (changed && currentRoute === "game" && unlocked && !previewing && prefs.enabled) applyTrack(false);
  else notify();
  return getMusicState();
}

// 游戏侧一次同步场景与叙述：场景名/地点 + 文本氛围，只触发一次换曲。
export function observeScene(scene, text = "") {
  let changed = false;
  const sceneChanged = (typeof scene === "string" ? updateSceneContext(scene, "") : (scene && typeof scene === "object" ? updateSceneContext(scene.name || scene.sceneName || "", scene.location || "") : false)) || false;
  changed = sceneChanged || changed;
  if (text) changed = updateMoodFromText(text) || changed;
  // 换到新场景且当前文字没有情绪线索时，直接回到探索曲：避免打完/激昂之后进了日常办公室还挂着战斗曲。
  if (sceneChanged && text && !inferMobileMood(text) && mood !== "field") {
    const decayed = nextMobileMood(mood, lastMoodAt, "", Date.now() + MOOD_DECAY_MS);
    if (decayed.changed) { mood = "field"; lastMoodAt = 0; changed = true; }
  }
  if (changed && currentRoute === "game" && unlocked && !previewing && prefs.enabled) applyTrack(false);
  else notify();
  return getMusicState();
}

export function playForRoute(route = "title") {
  const next = route || "title";
  if (next === "game" && currentRoute !== "game") { mood = "field"; lastMoodAt = 0; }
  if (next !== "game" && currentRoute === "game") { sceneContext = { name: "", location: "" }; }
  currentRoute = next;
  if (!unlocked) { notify(); return; }
  applyTrack(false);
}

export function observeNarrative(text = "", now = Date.now()) {
  const changed = updateMoodFromText(text, now);
  if (changed) {
    if (currentRoute === "game" && unlocked && !previewing && prefs.enabled) applyTrack(false);
    else notify();
  }
  return mood;
}

export function initAudio() {
  if (initialized) return;
  initialized = true;
  const onGesture = () => unlock();
  window.addEventListener("pointerdown", onGesture, { capture: true, passive: true });
  window.addEventListener("touchstart", onGesture, { capture: true, passive: true });
  window.addEventListener("keydown", onGesture, { capture: true });
  document.addEventListener("visibilitychange", () => {
    if (!audio) return;
    if (document.visibilityState === "visible") { if (unlocked && prefs.enabled) applyTrack(true); }
    else { try { audio.pause(); } catch (_) {} }
  });
  window.addEventListener("pagehide", () => {
    const url = currentObjectUrl;
    currentObjectUrl = "";
    if (url) { try { URL.revokeObjectURL(url); } catch (_) {} }
  });
  // 轻量音效：全局按钮点击（可在设置里关闭）。
  document.addEventListener("click", (event) => {
    if (!prefs.sfx) return;
    const target = event.target?.closest?.("button, .btn, a.btn, [data-hud], a[href^='#/']");
    if (!target) return;
    const custom = target.dataset?.sfx;
    if (custom === "none") return;
    if (custom) { playSfx(custom); return; }
    if (target.closest?.("a[href^='#/']")) { playSfx("uiNav"); return; }
    playSfx("click");
  }, true);
  window.__coalAudioState = audioState;
  window.__coalMusic = {
    state: getMusicState,
    tracks: listMusicTracks,
    refresh: refreshMusicLibrary,
    save: saveCustomMusicFile,
    remove: deleteCustomMusicTrack,
    setManual: setManualMusicTrack,
    bindMood: bindMusicMood,
    bindScene: bindMusicScene,
    unbindScene: unbindMusicScene,
    setScene: setMusicScene,
    observeScene,
    preview: previewMusicTrack,
    stopPreview: stopMusicPreview
  };
  // 本机自定义曲库异步加载；加载完成后按解析规则补播。
  void refreshMusicLibrary({ force: true });
}

export function setAudioPrefs(patch = {}) {
  const next = { ...prefs };
  if (patch.enabled !== undefined) next.enabled = patch.enabled === true;
  if (patch.sfx !== undefined) next.sfx = patch.sfx === true;
  if (patch.volume !== undefined) next.volume = Math.max(0, Math.min(1, Number(patch.volume) || 0));
  if (patch.sfxVolume !== undefined) next.sfxVolume = Math.max(0, Math.min(1, Number(patch.sfxVolume) || 0));
  prefs = next;
  savePrefs();
  if (!prefs.enabled) {
    clearPreviewTimer();
    previewing = false;
    previewKey = "";
    stopBgm();
    notify();
  } else if (unlocked) {
    applyTrack(true);
  } else {
    notify();
  }
  return { ...prefs };
}

export function playSfx(kind = "click") {
  if (!prefs.sfx) return;
  try {
    const Context = window.AudioContext || window.webkitAudioContext;
    if (!Context) return;
    if (!sfxContext) sfxContext = new Context();
    if (sfxContext.state === "suspended") { sfxContext.resume().catch(() => {}); }
    const now = sfxContext.currentTime;
    const patterns = {
      click: [[620, 0, 0.035, 0.05]],
      // 功能过渡音效（轻量合成；受同一音效开关/音量控制）：路由、步骤、弹窗关闭、行动解锁。
      uiNav: [[520, 0, 0.05, 0.028], [760, 0.055, 0.09, 0.022]],
      uiStep: [[480, 0, 0.045, 0.026], [640, 0.05, 0.075, 0.02]],
      uiClose: [[560, 0, 0.05, 0.022], [360, 0.055, 0.085, 0.018]],
      uiUnlock: [[640, 0, 0.05, 0.028], [860, 0.06, 0.085, 0.022], [1100, 0.14, 0.12, 0.016]],
  type: [[440, 0, 0.014, 0.016]],
  choice: [[600, 0, 0.045, 0.05], [820, 0.045, 0.06, 0.04]],
  open: [[360, 0, 0.05, 0.045], [540, 0.045, 0.07, 0.04]],
      confirm: [[520, 0, 0.06, 0.08], [780, 0.07, 0.09, 0.07]],
      send: [[740, 0, 0.05, 0.07], [980, 0.06, 0.08, 0.06]],
      success: [[660, 0, 0.09, 0.08], [880, 0.1, 0.12, 0.08], [1100, 0.23, 0.16, 0.06]],
      fail: [[240, 0, 0.12, 0.09], [190, 0.14, 0.2, 0.08]],
      power: [[330, 0, 0.16, 0.06], [495, 0.17, 0.22, 0.05]],
      // 场景级反馈（与桌面 scene-effects 同名；轻量合成，仍受音效开关/音量控制）
      sceneCold: [[262, 0, 0.34, 0.03], [196, 0.22, 0.42, 0.028]],
      sceneHeat: [[174, 0, 0.28, 0.032], [208, 0.16, 0.34, 0.03]],
      sceneRain: [[560, 0, 0.08, 0.02], [500, 0.1, 0.1, 0.02], [660, 0.22, 0.09, 0.018]],
      sceneDust: [[150, 0, 0.32, 0.032], [120, 0.18, 0.36, 0.026]],
      sceneDark: [[98, 0, 0.5, 0.036]],
      sceneFire: [[118, 0, 0.3, 0.05], [88, 0.13, 0.36, 0.04]],
      sceneAlarm: [[880, 0, 0.16, 0.045], [660, 0.19, 0.16, 0.042], [880, 0.38, 0.16, 0.04]],
      sceneGunshot: [[180, 0, 0.08, 0.11], [92, 0.02, 0.16, 0.07]],
      sceneImpact: [[104, 0, 0.14, 0.085], [160, 0.04, 0.1, 0.05]],
      sceneQuake: [[62, 0, 0.5, 0.075], [88, 0.16, 0.42, 0.05]],
      sceneExplosion: [[70, 0, 0.46, 0.12], [112, 0.05, 0.32, 0.08]]
    };
    const pattern = patterns[kind] || patterns.click;
    // 音效音量：默认 55% 保持原有响度；0–100% 线性缩放，上限约 1.8 倍。
    const sfxGain = Math.max(0, Math.min(1.8, Number(prefs.sfxVolume ?? 0.55) / 0.55));
    if (sfxGain <= 0) return;
    for (const [freq, offset, duration, gain] of pattern) {
      const osc = sfxContext.createOscillator();
      const amp = sfxContext.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(freq, now + offset);
      amp.gain.setValueAtTime(0.0001, now + offset);
      amp.gain.exponentialRampToValueAtTime(Math.max(0.0001, gain * sfxGain), now + offset + 0.012);
      amp.gain.exponentialRampToValueAtTime(0.0001, now + offset + duration);
      osc.connect(amp).connect(sfxContext.destination);
      osc.start(now + offset);
      osc.stop(now + offset + duration + 0.02);
    }
  } catch (_) {}
}
