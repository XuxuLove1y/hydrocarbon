import { isGenericNpcName } from "../../framework/src/character-identity.js";

const ROLE_HINTS = [
  { role: "expression", words: ["表情", "神情", "expression", "face", "smile", "angry", "sad"] },
  { role: "pose", words: ["动作", "姿势", "pose", "action", "stand", "sit"] },
  { role: "map", words: ["地图", "平面", "map"] },
  { role: "scene", words: ["场景", "地点", "背景", "scene", "background", "location"] },
  { role: "icon", words: ["图标", "icon", "道具", "item"] },
  { role: "portrait", words: ["立绘", "肖像", "portrait", "character"] }
];

const KIND_ROLES = {
  character: ["portrait", "expression", "pose"],
  item: ["icon"],
  weapon: ["icon"],
  ability: ["icon"],
  location: ["scene", "map", "background"],
  faction: ["emblem"],
  event: ["scene"],
  lore: ["image"]
};

const NOISE = /(立绘|表情|神情|动作|姿势|地图|场景|背景|图标|肖像|头像|icon|portrait|avatar|expression|pose|action|scene|background|map|base|default|副本|copy|final|final版|\d{2,})/gi;

const VARIATION_HINTS = [
  { axis: "expression", words: ["微笑", "愤怒", "平静", "哭泣", "悲伤", "开心", "严肃", "smile", "angry", "sad", "neutral", "expression", "表情"] },
  { axis: "state", words: ["受伤", "破损", "损坏", "正常", "异常", "故障", "开启", "关闭", "injured", "damaged", "broken", "state"] },
  { axis: "outfit", words: ["衣服", "服装", "制服", "外套", "礼服", "便服", "outfit", "clothes", "costume"] },
  { axis: "situation", words: ["情况", "战斗", "安静", "危险", "室内", "室外", "battle", "situation"] },
  { axis: "time", words: ["白天", "夜晚", "清晨", "黄昏", "day", "night", "dawn", "dusk"] },
  { axis: "weather", words: ["雪", "雨", "雾", "晴", "风暴", "snow", "rain", "fog", "storm"] }
];

export function inferVariation(fileName, entityKind = "") {
  const text = String(fileName || "").toLowerCase();
  const axes = {};
  for (const item of VARIATION_HINTS) {
    const hit = item.words.find((word) => text.includes(word));
    if (hit) axes[item.axis] = hit;
  }
  let target = "";
  if (/头像|avatar|headshot/.test(text)) target = "avatar";
  else if (/立绘|portrait/.test(text)) target = "portrait";
  else if (entityKind === "character") target = "portrait";
  else if (entityKind === "location" || entityKind === "event" || entityKind === "world") target = "scene";
  else if (entityKind === "item" || entityKind === "weapon" || entityKind === "ability") target = "icon";
  return { target, ...axes };
}

function categoryKinds(category) {
  if (category === "character") return ["character"];
  if (category === "environment" || category === "scene") return ["location", "event", "world"];
  if (category === "item") return ["item", "weapon", "ability"];
  return [];
}

function categoryRole(category) {
  if (category === "character") return "portrait";
  if (category === "environment" || category === "scene") return "scene";
  if (category === "item") return "icon";
  return "";
}

export function normalizeVariations(value, defaultTarget = "") {
  if (!Array.isArray(value)) return [];
  return value.map((entry, index) => ({
    id: String(entry?.id || "variant-" + (index + 1)).trim(),
    label: String(entry?.label || "变体 " + (index + 1)).trim(),
    file: String(entry?.file || "").trim(),
    target: String(entry?.target || defaultTarget || "").trim(),
    expression: String(entry?.expression || "").trim(),
    state: String(entry?.state || "").trim(),
    outfit: String(entry?.outfit || "").trim(),
    situation: String(entry?.situation || "").trim(),
    pose: String(entry?.pose || "").trim(),
    time: String(entry?.time || "").trim(),
    weather: String(entry?.weather || "").trim(),
    order: Number.isFinite(Number(entry?.order)) ? Number(entry.order) : index,
    parentId: String(entry?.parentId || "").trim()
  }));
}

export function normalizeText(value, { query = false } = {}) {
  let text = String(value || "")
    .toLowerCase()
    .replace(/\.[a-z0-9]+$/i, "")
    .replace(NOISE, " ")
    .replace(/[_\-—·・.,，。()（）\[\]【】「」]/g, " ");
  if (query) {
    text = text
      .replace(/npc|skin\d*|v\d+|皮肤|差分|素材|文件|图片|人物|角色|夜晚|白天|清晨|黄昏|战斗|安静|危险|受伤|破损|损坏|正常|便服|制服|外套|日常|微笑|愤怒|平静|哭泣|悲伤|开心|严肃/g, " ")
      .replace(/(?:^|\s)\d+(?=\s|$)/g, " ");
  }
  return text.replace(/\s+/g, " ").trim();
}

function tokenize(text) {
  return String(text || "").split(/\s+/).filter(Boolean);
}

function textSimilarity(query, key) {
  if (!query || !key) return 0;
  if (query === key) return 1;
  const queryTokens = tokenize(query);
  const keyTokens = tokenize(key);
  if (queryTokens.some((token) => keyTokens.includes(token))) return 0.94;
  if (query.includes(key) || key.includes(query)) return 0.82;
  if (queryTokens.some((token) => keyTokens.some((word) => word.includes(token) || token.includes(word)))) return 0.76;
  return similarity(query, key);
}

function entityText(entity) {
  return [entity.name, ...(entity.aliases || []), ...(entity.tags || [])].map(normalizeText).filter(Boolean);
}

function similarity(a, b) {
  if (!a || !b) return 0;
  if (a === b) return 1;
  if (a.includes(b) || b.includes(a)) return 0.8;
  const longer = a.length >= b.length ? a : b;
  const shorter = a.length >= b.length ? b : a;
  const previous = Array.from({ length: shorter.length + 1 }, (_, index) => index);
  for (let i = 1; i <= longer.length; i += 1) {
    let last = previous[0];
    previous[0] = i;
    for (let j = 1; j <= shorter.length; j += 1) {
      const temp = previous[j];
      previous[j] = Math.min(previous[j] + 1, previous[j - 1] + 1, last + (longer[i - 1] === shorter[j - 1] ? 0 : 1));
      last = temp;
    }
  }
  return 1 - previous[shorter.length] / longer.length;
}

export function matchEntity(query, entities, fallbackText = "", preferredKinds = [], options = {}) {
  const normalized = normalizeText(query, { query: true });
  const fallback = normalizeText(fallbackText, { query: true });
  const preferred = new Set(preferredKinds || []);
  const candidates = preferred.size ? entities.filter((entity) => preferred.has(entity.kind)) : entities;
  const characterMode = options.strictCharacter === true || (preferred.size === 1 && preferred.has("character"));
  let best = null;
  for (const entity of candidates || []) {
    const genericRole = isGenericNpcName(entity?.name);
    for (const key of entityText(entity)) {
      const direct = textSimilarity(normalized, key);
      const viaFallback = !normalized && fallback ? textSimilarity(fallback, key) * 0.92 : 0;
      let score = Math.max(direct, viaFallback);
      if (characterMode) {
        // 角色自动匹配：功能型 NPC 只能与同名素材绑定；其他角色也要求高置信（避免“信使→某个具体角色”的误配）。
        if (genericRole && normalized !== key) continue;
        if (score < 0.82) continue;
        if (genericRole && normalized === key) score = 1;
      }
      if (!best || score > best.score) best = { entity, score, key };
    }
  }
  if (!best || best.score < 0.32) return null;
  return {
    entityId: best.entity.id,
    entityName: best.entity.name,
    entityKind: best.entity.kind,
    score: Math.round(best.score * 100) / 100,
    method: best.score === 1 ? "exact" : "fuzzy"
  };
}

export function inferRole(fileName, entityKind) {
  const text = String(fileName || "").toLowerCase();
  const hinted = ROLE_HINTS.find((item) => item.words.some((word) => text.includes(word)));
  if (hinted) return hinted.role;
  return (KIND_ROLES[entityKind] || ["image"])[0];
}

function preferredKindsForFile(fileName) {
  const text = String(fileName || "").toLowerCase();
  if (/图标|道具|icon/.test(text)) return ["item", "weapon", "ability"];
  if (/地图|平面|map/.test(text)) return ["location"];
  if (/场景|地点|背景|scene|background/.test(text)) return ["location"];
  if (/立绘|肖像|表情|动作|portrait|expression|pose|character/.test(text)) return ["character"];
  if (/徽章|标志|emblem/.test(text)) return ["faction"];
  return [];
}

export function autoMatchAssets(files, { entities = [], packName = "", description = "", category = "" } = {}) {
  const fallbackText = [packName, description].filter(Boolean).join(" ");
  const allowedKinds = categoryKinds(category);
  const pool = allowedKinds.length ? entities.filter((entity) => allowedKinds.includes(entity.kind)) : entities;
  return (files || []).map((file, index) => {
    const name = String(file.name || "image-" + (index + 1));
    const stem = name.replace(/\.[a-z0-9]+$/i, "");
    const generic = !normalizeText(stem);
    const preferred = preferredKindsForFile(stem);
    const match = matchEntity(generic ? "" : stem, pool, fallbackText, allowedKinds.length ? allowedKinds : preferred);
    const entityKind = match?.entityKind || "unknown";
    const variation = inferVariation(stem, entityKind);
    return {
      id: "asset-" + (index + 1),
      file: name,
      label: stem || name,
      entityId: match?.entityId || "",
      entityName: match?.entityName || "",
      entityKind,
      role: category && !match ? categoryRole(category) : inferRole(stem, entityKind),
      variation,
      variants: [],
      match: match || { entityId: "", entityName: "", entityKind: "unknown", score: 0, method: "none" },
      custom: false
    };
  });
}

export function visualAssetPackTemplate() {
  return {
    schemaVersion: 1,
    id: "asset-pack-example",
    name: "素材包",
    description: "",
    category: "",
    source: { provider: "manual" },
    assets: []
  };
}

export function groupAssetVariations(assets) {
  const groups = new Map();
  const output = [];
  for (const asset of assets || []) {
    if (!asset.entityId) {
      output.push(asset);
      continue;
    }
    const key = asset.entityId;
    if (!groups.has(key)) {
      groups.set(key, []);
      output.push(asset);
    }
    groups.get(key).push(asset);
  }
  return output.map((base) => {
    if (!base.entityId) return base;
    const group = groups.get(base.entityId) || [base];
    if (group.length <= 1) return { ...base, variants: base.variants || [] };
    const flatness = (item) => Object.values(item.variation || {}).filter(Boolean).length;
    const ordered = [...group].sort((a, b) => flatness(a) - flatness(b));
    const root = ordered[0];
    const variants = ordered.slice(1).map((item, index) => {
      const variation = item.variation || {};
      return {
        id: "variant-" + (index + 1),
        label: item.label || item.file,
        file: item.file,
        target: variation.target || item.role || "",
        expression: variation.expression || "",
        state: variation.state || "",
        outfit: variation.outfit || "",
        situation: variation.situation || "",
        time: variation.time || "",
        weather: variation.weather || "",
        order: index
      };
    });
    return { ...root, variants: [...(root.variants || []), ...variants] };
  });
}
