// 背景音乐：场景/氛围绑定与曲目解析（纯函数，客户端与服务器共用）。
// 曲目 key：内置 title/field/tense/battle/heroic/sad；自定义 custom:<id>。
// 解析优先级：手动选曲 > 当前场景绑定（场景名/地点，精确匹配、忽略大小写）> 当前氛围绑定 > 内置默认曲目。

export const MUSIC_CONTEXTS = Object.freeze([
  { key: "title", label: "标题", help: "标题、设置等非游戏页面", defaultLabel: "标题 · 烃基序曲" },
  { key: "field", label: "探索", help: "游戏内没有特殊氛围时的默认曲目", defaultLabel: "探索 · 约束域" },
  { key: "tense", label: "紧张", help: "潜行、悬疑、警报等紧张剧情", defaultLabel: "紧张 · 暗流" },
  { key: "battle", label: "战斗", help: "交火、搏斗、追杀等战斗剧情", defaultLabel: "战斗 · 交火" },
  { key: "heroic", label: "激昂", help: "胜利、誓言、逆转等激昂剧情", defaultLabel: "激昂 · 破晓" },
  { key: "sad", label: "悲伤", help: "死亡、告别、牺牲等悲伤剧情", defaultLabel: "悲伤 · 余烬" }
]);
export const MUSIC_TRACK_KEYS = Object.freeze(MUSIC_CONTEXTS.map((item) => item.key));
export const MUSIC_MOOD_KEYS = Object.freeze(["field", "tense", "battle", "heroic", "sad"]);
export const CUSTOM_MUSIC_PREFIX = "custom:";
export const MUSIC_SCENE_LIMIT = 60;
export const MUSIC_SCENE_NAME_MAX = 80;

const CUSTOM_KEY_RE = /^custom:[a-z0-9][a-z0-9-]{0,39}$/;

export function isBuiltinTrackKey(key) {
  return MUSIC_TRACK_KEYS.includes(String(key || ""));
}

export function isCustomTrackKey(key) {
  return CUSTOM_KEY_RE.test(String(key || ""));
}

export function isMusicTrackKey(key, customKeys = []) {
  const value = String(key || "");
  if (isBuiltinTrackKey(value)) return true;
  if (!isCustomTrackKey(value)) return false;
  const list = Array.isArray(customKeys) ? customKeys : [];
  return list.includes(value);
}

export function normalizeSceneName(value) {
  const name = String(value ?? "").replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim();
  return name.slice(0, MUSIC_SCENE_NAME_MAX);
}

function bindingsSource(raw) {
  return raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
}

// 宽容归一化：用于客户端展示/运行时；未知曲目与非法绑定直接忽略。
export function normalizeBindings(raw, customKeys = []) {
  const source = bindingsSource(raw);
  const moods = {};
  const moodSource = bindingsSource(source.moods);
  for (const key of MUSIC_TRACK_KEYS) {
    const value = moodSource[key];
    if (typeof value === "string" && value && isMusicTrackKey(value, customKeys)) moods[key] = value;
  }
  const scenes = {};
  const sceneSource = bindingsSource(source.scenes);
  for (const [rawName, value] of Object.entries(sceneSource)) {
    const name = normalizeSceneName(rawName);
    if (!name || typeof value !== "string" || !isMusicTrackKey(value, customKeys)) continue;
    if (Object.keys(scenes).length >= MUSIC_SCENE_LIMIT && !Object.prototype.hasOwnProperty.call(scenes, name)) continue;
    scenes[name] = value;
  }
  return { moods, scenes };
}

// 严格校验：用于保存接口；返回 { ok, bindings } 或 { ok:false, error }。
export function validateBindings(raw, customKeys = []) {
  const source = bindingsSource(raw);
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return { ok: false, error: "绑定数据格式无效" };
  const moods = {};
  const moodSource = bindingsSource(source.moods);
  for (const key of Object.keys(moodSource)) {
    if (!MUSIC_TRACK_KEYS.includes(key)) return { ok: false, error: `未知的氛围类型：${key}` };
    const value = moodSource[key];
    if (value === "" || value == null) continue;
    if (typeof value !== "string") return { ok: false, error: `氛围「${key}」的曲目无效` };
    if (!isMusicTrackKey(value, customKeys)) return { ok: false, error: `氛围「${key}」绑定了不存在的曲目：${value}` };
    moods[key] = value;
  }
  const scenes = {};
  const sceneSource = bindingsSource(source.scenes);
  const names = Object.keys(sceneSource);
  if (names.length > MUSIC_SCENE_LIMIT) return { ok: false, error: `场景绑定最多 ${MUSIC_SCENE_LIMIT} 条` };
  for (const [rawName, value] of Object.entries(sceneSource)) {
    const name = normalizeSceneName(rawName);
    if (!name) return { ok: false, error: "场景名称不能为空" };
    if (String(rawName).trim().length > MUSIC_SCENE_NAME_MAX) return { ok: false, error: `场景名称不能超过 ${MUSIC_SCENE_NAME_MAX} 字` };
    if (value === "" || value == null) continue;
    if (typeof value !== "string") return { ok: false, error: `场景「${name}」的曲目无效` };
    if (!isMusicTrackKey(value, customKeys)) return { ok: false, error: `场景「${name}」绑定了不存在的曲目：${value}` };
    scenes[name] = value;
  }
  return { ok: true, bindings: { moods, scenes } };
}

// 返回命中的曲目与来源：manual / scene / mood / default。
export function resolveBgmTrackInfo({ route = "/", autoMood = "field", sceneName = "", location = "", manual = "auto", bindings = {}, customKeys = [] } = {}) {
  if (manual && manual !== "auto" && isMusicTrackKey(manual, customKeys)) {
    return { key: manual, source: "manual", scene: "", mood: "" };
  }
  const normalized = normalizeBindings(bindings, customKeys);
  const path = String(route || "/").replace(/^#/, "") || "/";
  if (path === "/strict") {
    const candidates = [normalizeSceneName(sceneName), normalizeSceneName(location)].filter(Boolean);
    for (const name of candidates) {
      if (normalized.scenes[name]) return { key: normalized.scenes[name], source: "scene", scene: name, mood: "" };
    }
    const lower = new Map(Object.entries(normalized.scenes).map(([name, value]) => [name.toLowerCase(), { name, value }]));
    for (const name of candidates) {
      const hit = lower.get(name.toLowerCase());
      if (hit) return { key: hit.value, source: "scene", scene: hit.name, mood: "" };
    }
    const mood = MUSIC_MOOD_KEYS.includes(autoMood) ? autoMood : "field";
    if (normalized.moods[mood]) return { key: normalized.moods[mood], source: "mood", scene: "", mood };
    return { key: mood, source: "default", scene: "", mood };
  }
  if (normalized.moods.title) return { key: normalized.moods.title, source: "mood", scene: "", mood: "title" };
  return { key: "title", source: "default", scene: "", mood: "title" };
}

export function resolveBgmTrack(options = {}) {
  return resolveBgmTrackInfo(options).key;
}
