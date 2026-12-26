export const STAT_TYPES = ["number", "percent", "enum", "rank", "counter", "boolean", "duration"];
export const DIRECTIONS = ["higher_better", "higher_worse", "neutral"];
export const UPDATE_TRIGGERS = ["action", "time", "scene", "manual", "event"];
export const DECAYS = ["none", "linear", "step", "custom"];
export const VISIBILITIES = ["public", "player", "hidden"];

const STRUCTURAL = new Set(["外貌", "性格", "背景", "经历", "能力", "装备", "关系", "目标", "秘密", "简介", "描述", "设定", "规则", "历史", "地理", "文化", "效果", "类型", "范围", "消耗", "伤害", "射程", "特性", "特征", "上级", "控制", "资源", "成员", "事件", "时间", "地点", "阵营", "物品", "武器", "技能", "身份", "职业"]);
const STAT_LABEL = /(度|值|率|浓度|等级|境界|阶段|阶|层|点|量)$/;

function hashLabel(value) {
  let hash = 2166136261;
  for (const char of String(value || "")) {
    hash ^= char.codePointAt(0);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(36);
}

export function slugStat(value) {
  const ascii = String(value || "").toLowerCase().replace(/[^a-z0-9_-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 32);
  return ascii || "stat-" + hashLabel(value);
}

function parseValue(raw) {
  const text = String(raw || "").trim();
  const percent = text.match(/(\d+(?:\.\d+)?)\s*%/);
  if (percent) return { type: "percent", value: Number(percent[1]), unit: "%", min: 0, max: 100 };
  const number = text.match(/^(\d+(?:\.\d+)?)\s*(点|级|层|阶|枚|颗|块|灵石|年|天)?$/);
  if (number) return { type: "number", value: Number(number[1]), unit: number[2] || "点", min: 0, max: null };
  return { type: "enum", value: text, unit: "", min: null, max: null };
}

export function extractStatCandidates(text) {
  const source = String(text || "");
  const found = [];
  const seen = new Set();
  const re = /(?:^|\n|[。；;])\s*([^\n：:。；;]{2,16})\s*[：:]\s*([^\n]{1,40})/g;
  let match;
  while ((match = re.exec(source))) {
    const label = match[1].replace(/[【】\[\]]/g, "").trim();
    const rawValue = match[2].trim();
    if (STRUCTURAL.has(label)) continue;
    if (!STAT_LABEL.test(label)) continue;
    if (!rawValue || rawValue.length > 40) continue;
    const parsed = parseValue(rawValue);
    const key = label;
    if (seen.has(key)) continue;
    seen.add(key);
    const definition = {
      id: "addon." + slugStat(label),
      label,
      description: label + "（从来源文本提取）",
      category: "custom",
      type: parsed.type,
      unit: parsed.unit,
      min: parsed.min,
      max: parsed.max,
      default: parsed.value,
      direction: "neutral",
      stages: parsed.type === "enum" || parsed.type === "rank" ? [String(parsed.value)] : [],
      stageOrder: parsed.type === "enum" || parsed.type === "rank" ? "asc" : null,
      updateTrigger: "manual",
      decay: "none",
      visibility: "player",
      mutable: true,
      source: "inferred",
      evidence: [label + "：" + rawValue],
      confidence: 0.55
    };
    found.push(definition);
  }
  return found;
}

export function validateStatDefinition(def) {
  const errors = [];
  if (!def || typeof def !== "object") return { ok: false, errors: ["definition must be an object"] };
  if (!def.id || String(def.id).startsWith("core.")) errors.push("id is required and cannot use core.*");
  if (!def.label || typeof def.label !== "string") errors.push("label is required");
  if (!STAT_TYPES.includes(def.type)) errors.push("invalid type");
  if (!DIRECTIONS.includes(def.direction)) errors.push("invalid direction");
  if (!UPDATE_TRIGGERS.includes(def.updateTrigger)) errors.push("invalid updateTrigger");
  if (!DECAYS.includes(def.decay)) errors.push("invalid decay");
  if (!VISIBILITIES.includes(def.visibility)) errors.push("invalid visibility");
  if (def.type === "percent") {
    if (def.min !== 0 || def.max !== 100) errors.push("percent must be 0..100");
    if (typeof def.default === "number" && (def.default < 0 || def.default > 100)) errors.push("percent default out of range");
  }
  if (["enum", "rank"].includes(def.type)) {
    if (!Array.isArray(def.stages) || !def.stages.length) errors.push("enum/rank requires stages");
    if (!["asc", "desc", null].includes(def.stageOrder)) errors.push("invalid stageOrder");
  }
  if (def.min != null && def.max != null && Number(def.min) > Number(def.max)) errors.push("min > max");
  if (typeof def.confidence !== "number" || def.confidence < 0 || def.confidence > 1) errors.push("confidence must be 0..1");
  return { ok: errors.length === 0, errors };
}

export function normalizeStatDefinition(def) {
  return {
    id: String(def.id || "addon." + slugStat(def.label)).trim(),
    label: String(def.label || "").trim(),
    description: String(def.description || "").trim(),
    category: String(def.category || "custom").trim(),
    type: def.type || "number",
    unit: String(def.unit || "").trim(),
    min: def.min == null ? null : Number(def.min),
    max: def.max == null ? null : Number(def.max),
    default: def.default === undefined ? null : def.default,
    direction: def.direction || "neutral",
    stages: Array.isArray(def.stages) ? def.stages.map(String) : [],
    stageOrder: def.stageOrder ?? null,
    updateTrigger: def.updateTrigger || "manual",
    decay: def.decay || "none",
    visibility: def.visibility || "player",
    mutable: def.mutable !== false,
    source: ["user", "card", "worldbook", "inferred", "default"].includes(def.source) ? def.source : "inferred",
    evidence: Array.isArray(def.evidence) ? def.evidence.map(String).slice(0, 20) : [],
    confidence: Number.isFinite(def.confidence) ? Math.max(0, Math.min(1, def.confidence)) : 0.5
  };
}

function sameConcept(a, b) {
  const left = String(a || "").replace(/[\s_\-·]/g, "").toLowerCase();
  const right = String(b || "").replace(/[\s_\-·]/g, "").toLowerCase();
  if (!left || !right) return false;
  if (left === right) return true;
  if (left.includes(right) || right.includes(left)) return Math.abs(left.length - right.length) <= 4;
  return false;
}

export function mergeStatDefinitions(existing = [], proposed = []) {
  const map = new Map();
  for (const def of existing) map.set(def.id, def);
  for (const def of proposed) {
    if (map.has(def.id)) continue;
    const byLabel = [...map.values()].find((item) => sameConcept(item.label, def.label));
    if (byLabel) continue;
    map.set(def.id, def);
  }
  return [...map.values()].slice(0, 20);
}

export function buildRulePack(stats, { id = "addon.generated", genre = "unknown", source = {} } = {}) {
  const normalized = stats.map(normalizeStatDefinition);
  const valid = normalized.filter((def) => validateStatDefinition(def).ok);
  return {
    id,
    genre,
    stats: mergeStatDefinitions([], valid),
    source,
    confidence: valid.length ? valid.reduce((sum, def) => sum + def.confidence, 0) / valid.length : 0
  };
}

export function validateRulePack(pack) {
  const errors = [];
  if (!pack || !Array.isArray(pack.stats)) errors.push("stats must be an array");
  const ids = new Set();
  for (const stat of pack?.stats || []) {
    const check = validateStatDefinition(stat);
    if (!check.ok) errors.push(stat.id + ": " + check.errors.join(", "));
    if (ids.has(stat.id)) errors.push("duplicate stat id: " + stat.id);
    ids.add(stat.id);
  }
  if ((pack?.stats || []).length > 20) errors.push("too many stats (max 20)");
  return { ok: errors.length === 0, errors };
}
