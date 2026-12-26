// AI 用量与价格（纯函数，浏览器与 Node 共用）：
// - token 计数默认开启；费用只按玩家在设置里导入的价格估算，不代表账单；
// - 价格支持两种模式：按 token（非缓存输入 / 缓存输入 / 缓存写入 / 输出，人民币 ¥ / 百万 tokens）或按次（¥ / 次）；
// - 支持从 JSON 导入（含常见字段别名）、导出与模板。
// 计费口径：
//   token 模式：非缓存输入 = max(0, inputTokens - cacheReadTokens)（缓存命中部分按缓存输入价，避免重复计费）；
//              缓存写入按玩家填写的缓存写入价单独计（仅当接口把 cache write 单独列在输入之外时填写；DeepSeek 的 cache miss 已含在输入里，应留空/0）；
//              输出 = outputTokens。
//   次数模式：调用次数 × 每次价格。

export const USAGE_PRICING_VERSION = 1;
export const USAGE_MODES = Object.freeze({ TOKEN: "token", CALL: "call" });
export const DEFAULT_USAGE_SETTINGS = Object.freeze({ visible: true, pricing: null });

export function emptyAiUsage() {
  return { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, totalTokens: 0, calls: 0 };
}

function count(value) {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? number : 0;
}

export function addAiUsage(target, entries) {
  if (!target || !Array.isArray(entries)) return target;
  for (const entry of entries) {
    if (!entry || typeof entry !== "object") continue;
    target.inputTokens += count(entry.inputTokens);
    target.outputTokens += count(entry.outputTokens);
    target.cacheReadTokens += count(entry.cacheReadTokens);
    target.cacheWriteTokens += count(entry.cacheWriteTokens);
    target.totalTokens += count(entry.totalTokens);
    target.calls += 1;
  }
  return target;
}

// 价格数字解析：接受 "2"、"¥2"、"2.5 元/M"、"1,200" 等；空/无效 → NaN。
export function parsePriceNumber(value) {
  if (value === null || value === undefined || value === "") return NaN;
  if (typeof value === "number") return Number.isFinite(value) ? value : NaN;
  const cleaned = String(value).replace(/[¥￥,，\s]/g, "").replace(/元|\/m(?:illion)?|rmb|cny/gi, "").replace(/次|tokens?/gi, "");
  if (!cleaned) return NaN;
  const number = Number(cleaned);
  return Number.isFinite(number) ? number : NaN;
}

function firstDefined(...values) {
  for (const value of values) {
    if (value !== undefined && value !== null && value !== "") return value;
  }
  return undefined;
}

function readPrice(raw, errorPrefix, ...keys) {
  const value = firstDefined(...keys.map((key) => (raw && Object.prototype.hasOwnProperty.call(raw, key) ? raw[key] : undefined)));
  if (value === undefined) return { value: 0, present: false };
  const number = parsePriceNumber(value);
  if (!Number.isFinite(number)) return { error: `${errorPrefix}不是有效数字：${value}` };
  if (number < 0) return { error: `${errorPrefix}不能为负数` };
  if (number > 1000000) return { error: `${errorPrefix}过大（最多 1,000,000）` };
  return { value: number, present: true };
}

function detectMode(raw) {
  const modeRaw = String(firstDefined(raw?.mode, raw?.billingMode, raw?.billing, raw?.type, "") ?? "").trim().toLowerCase();
  if (["call", "per_call", "per-call", "percall", "request", "requests", "次", "次数", "按次", "按次数"].includes(modeRaw)) return USAGE_MODES.CALL;
  if (["token", "tokens", "per_token", "per-token", "m", "百万", "token计费", "按token"].includes(modeRaw)) return USAGE_MODES.TOKEN;
  const perCallRaw = firstDefined(raw?.perCall, raw?.per_call, raw?.perCallCny, raw?.callPrice, raw?.perRequest, raw?.perRequestCny);
  const hasToken = ["inputPerMillion", "input", "inputPerM", "nonCacheInput", "outputPerMillion", "output", "outputPerM", "completion", "cacheInputPerMillion", "cacheReadPerMillion", "cacheRead"]
    .some((key) => raw && raw[key] !== undefined && raw[key] !== null && raw[key] !== "");
  if (perCallRaw !== undefined && !hasToken) return USAGE_MODES.CALL;
  return USAGE_MODES.TOKEN;
}

// 严格解析玩家输入/导入的价格对象；失败返回 { ok:false, error }。
export function parsePricingObject(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return { ok: false, error: "价格数据需要是一个 JSON 对象" };
  // 兼容 {"pricing": {...}} / {"aiUsage": {...}} 包裹
  const source = raw.pricing && typeof raw.pricing === "object" && !Array.isArray(raw.pricing) ? raw.pricing : raw;
  const mode = detectMode(source);
  const name = String(firstDefined(source.name, source.label, source.model, source.provider, source.title, "") ?? "").trim().slice(0, 80);
  const note = String(firstDefined(source.note, source.notes, source.remark, source.description, "") ?? "").trim().slice(0, 200);
  const pricing = {
    version: USAGE_PRICING_VERSION,
    name,
    note,
    mode,
    currency: "CNY",
    inputPerMillion: 0,
    cacheInputPerMillion: 0,
    cacheWritePerMillion: 0,
    outputPerMillion: 0,
    perCall: 0
  };
  if (mode === USAGE_MODES.CALL) {
    const perCall = readPrice(source, "每次调用价格（perCall）", "perCall", "per_call", "perCallCny", "callPrice", "call", "perRequest", "perRequestCny", "每次");
    if (perCall.error) return { ok: false, error: perCall.error };
    if (!perCall.present || perCall.value <= 0) return { ok: false, error: "按次计费需要填写大于 0 的每次调用价格（perCall）" };
    pricing.perCall = perCall.value;
    return { ok: true, pricing };
  }
  const fields = [
    ["inputPerMillion", "非缓存输入价格（inputPerMillion）", ["inputPerMillion", "input", "inputPrice", "inputPerM", "nonCacheInput", "nonCacheInputPerMillion", "prompt", "promptPerMillion", "inputCnyPerMillion"]],
    ["cacheInputPerMillion", "缓存输入价格（cacheInputPerMillion）", ["cacheInputPerMillion", "cacheInput", "cacheRead", "cacheReadPerMillion", "cacheHit", "cacheHitPerMillion", "cachedInput", "cachedInputPerMillion", "cacheReadInput"]],
    ["cacheWritePerMillion", "缓存写入价格（cacheWritePerMillion）", ["cacheWritePerMillion", "cacheWrite", "cacheCreation", "cacheCreationPerMillion", "cacheWriteInput"]],
    ["outputPerMillion", "输出价格（outputPerMillion）", ["outputPerMillion", "output", "outputPrice", "outputPerM", "completion", "completionPerMillion", "outputCnyPerMillion"]]
  ];
  let anyPositive = false;
  for (const [field, label, keys] of fields) {
    const parsed = readPrice(source, label, ...keys);
    if (parsed.error) return { ok: false, error: parsed.error };
    pricing[field] = parsed.value;
    if (parsed.value > 0) anyPositive = true;
  }
  if (!anyPositive) return { ok: false, error: "按 Token 计费至少填写一个大于 0 的价格（非缓存输入 / 缓存输入 / 输出）" };
  return { ok: true, pricing };
}

// 宽松读取（来自配置/旧数据）：坏值按 0 处理；没有任何有效价格时返回 null。
export function normalizePricing(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const parsed = parsePricingObject(raw);
  if (parsed.ok) return parsed.pricing;
  // 宽松兜底：尝试按 token 读取（允许全 0 以外的部分字段）；全 0/无效 → null。
  const source = raw.pricing && typeof raw.pricing === "object" ? raw.pricing : raw;
  const mode = detectMode(source);
  if (mode === USAGE_MODES.CALL) {
    const perCall = parsePriceNumber(firstDefined(source.perCall, source.per_call, source.perCallCny, source.callPrice, source.call, source.perRequest, source.perRequestCny));
    if (!(perCall > 0)) return null;
    return { version: USAGE_PRICING_VERSION, name: String(source.name || "").slice(0, 80), note: String(source.note || "").slice(0, 200), mode, currency: "CNY", inputPerMillion: 0, cacheInputPerMillion: 0, cacheWritePerMillion: 0, outputPerMillion: 0, perCall };
  }
  const read = (...keys) => {
    const value = parsePriceNumber(firstDefined(...keys.map((key) => source[key])));
    return Number.isFinite(value) && value > 0 ? Math.min(value, 1000000) : 0;
  };
  const pricing = {
    version: USAGE_PRICING_VERSION,
    name: String(source.name || "").slice(0, 80),
    note: String(source.note || "").slice(0, 200),
    mode: USAGE_MODES.TOKEN,
    currency: "CNY",
    inputPerMillion: read("inputPerMillion", "input", "inputPrice", "inputPerM", "nonCacheInput", "nonCacheInputPerMillion", "prompt", "promptPerMillion"),
    cacheInputPerMillion: read("cacheInputPerMillion", "cacheInput", "cacheRead", "cacheReadPerMillion", "cacheHit", "cacheHitPerMillion", "cachedInput", "cachedInputPerMillion"),
    cacheWritePerMillion: read("cacheWritePerMillion", "cacheWrite", "cacheCreation", "cacheCreationPerMillion"),
    outputPerMillion: read("outputPerMillion", "output", "outputPrice", "outputPerM", "completion", "completionPerMillion"),
    perCall: 0
  };
  return (pricing.inputPerMillion || pricing.cacheInputPerMillion || pricing.cacheWritePerMillion || pricing.outputPerMillion) ? pricing : null;
}

export function hasPricing(pricing) {
  if (!pricing || typeof pricing !== "object") return false;
  if (pricing.mode === USAGE_MODES.CALL) return Number(pricing.perCall) > 0;
  return ["inputPerMillion", "cacheInputPerMillion", "cacheWritePerMillion", "outputPerMillion"].some((key) => Number(pricing[key]) > 0);
}

export function normalizeUsageSettings(raw) {
  const source = raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
  return {
    visible: source.visible !== false,
    pricing: normalizePricing(source.pricing)
  };
}

// 设置保存/接口校验：返回 { ok, settings, error }；pricing=null 表示未设置价格。
export function parseUsageSettingsInput(raw) {
  if (raw === null || raw === undefined) return { ok: true, settings: { ...DEFAULT_USAGE_SETTINGS } };
  if (typeof raw !== "object" || Array.isArray(raw)) return { ok: false, error: "用量设置格式无效" };
  const visible = raw.visible !== false;
  if (raw.pricing === null || raw.pricing === undefined) return { ok: true, settings: { visible, pricing: null } };
  const parsed = parsePricingObject(raw.pricing);
  if (!parsed.ok) return { ok: false, error: parsed.error };
  return { ok: true, settings: { visible, pricing: parsed.pricing } };
}

// 从粘贴文本/文件导入价格：JSON（可带 ```json 代码块）；也兼容 {"pricing":{...}} / {"aiUsage":{...}}。
export function parsePricingImport(text) {
  const raw = String(text ?? "").trim();
  if (!raw) return { ok: false, error: "请粘贴或选择价格 JSON" };
  let cleaned = raw.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/i, "").trim();
  let data;
  try {
    data = JSON.parse(cleaned);
  } catch (error) {
    return { ok: false, error: "价格 JSON 解析失败：" + (error?.message || "格式不正确") };
  }
  if (Array.isArray(data)) return { ok: false, error: "价格数据需要是一个 JSON 对象（不是数组）" };
  if (!data || typeof data !== "object") return { ok: false, error: "价格数据需要是一个 JSON 对象" };
  if (data.aiUsage && typeof data.aiUsage === "object") return parsePricingObject(data.aiUsage.pricing || data.aiUsage);
  return parsePricingObject(data);
}

export const PRICING_TEMPLATE = Object.freeze({
  name: "我的模型 / 渠道（可选）",
  note: "价格仅供本地估算，不代表账单",
  mode: "token",
  inputPerMillion: 2,
  cacheInputPerMillion: 0.5,
  cacheWritePerMillion: 0,
  outputPerMillion: 8
});

export const PRICING_TEMPLATE_CALL = Object.freeze({
  name: "按次计费的渠道（可选）",
  note: "每次调用固定价格",
  mode: "call",
  perCall: 0.05
});

export function pricingToJson(pricing) {
  if (!hasPricing(pricing)) return "";
  const base = { name: pricing.name || "", note: pricing.note || "", mode: pricing.mode === USAGE_MODES.CALL ? "call" : "token" };
  if (base.mode === "call") return JSON.stringify({ ...base, perCall: Number(pricing.perCall) || 0 }, null, 2);
  return JSON.stringify({
    ...base,
    inputPerMillion: Number(pricing.inputPerMillion) || 0,
    cacheInputPerMillion: Number(pricing.cacheInputPerMillion) || 0,
    cacheWritePerMillion: Number(pricing.cacheWritePerMillion) || 0,
    outputPerMillion: Number(pricing.outputPerMillion) || 0
  }, null, 2);
}

// 费用（人民币元）；未设置有效价格时返回 null。按 token 口径见文件头注释。
export function aiUsageCost(usage, pricing) {
  if (!hasPricing(pricing)) return null;
  const calls = count(usage?.calls);
  if (pricing.mode === USAGE_MODES.CALL) return calls * (Number(pricing.perCall) || 0);
  const inputTokens = count(usage?.inputTokens);
  const outputTokens = count(usage?.outputTokens);
  const cacheReadTokens = count(usage?.cacheReadTokens);
  const cacheWriteTokens = count(usage?.cacheWriteTokens);
  const nonCacheInput = Math.max(0, inputTokens - cacheReadTokens);
  const cost = (nonCacheInput * (Number(pricing.inputPerMillion) || 0)
    + cacheReadTokens * (Number(pricing.cacheInputPerMillion) || 0)
    + cacheWriteTokens * (Number(pricing.cacheWritePerMillion) || 0)
    + outputTokens * (Number(pricing.outputPerMillion) || 0)) / 1000000;
  return cost;
}

export function formatAiTokens(value) {
  const amount = Math.max(0, Number(value) || 0);
  if (amount >= 1000000) return `${(amount / 1000000).toFixed(2)}M`;
  if (amount >= 1000) return `${(amount / 1000).toFixed(1)}k`;
  return String(Math.round(amount));
}

export function formatAiCost(value) {
  const cost = Math.max(0, Number(value) || 0);
  if (cost === 0) return "¥0";
  return cost >= 0.01 ? `¥${cost.toFixed(4)}` : `¥${cost.toFixed(6)}`;
}

export function aiUsageSummary(usage, pricing) {
  if (!usage || !Number(usage.calls)) return "";
  const tokens = `入 ${formatAiTokens(usage.inputTokens)} / 出 ${formatAiTokens(usage.outputTokens)} / 缓存 ${formatAiTokens((usage.cacheReadTokens || 0) + (usage.cacheWriteTokens || 0))}`;
  const cost = aiUsageCost(usage, pricing);
  return `${tokens} · ${cost === null ? "未设价格" : formatAiCost(cost)}`;
}

export function pricingRateText(pricing) {
  if (!hasPricing(pricing)) return "未设置价格";
  if (pricing.mode === USAGE_MODES.CALL) return `按次 ${formatAiCost(pricing.perCall)}/次`;
  const parts = [
    `非缓存输入 ${formatAiCost(pricing.inputPerMillion)}/M`,
    `缓存输入 ${formatAiCost(pricing.cacheInputPerMillion)}/M`,
    `输出 ${formatAiCost(pricing.outputPerMillion)}/M`
  ];
  if (Number(pricing.cacheWritePerMillion) > 0) parts.splice(2, 0, `缓存写入 ${formatAiCost(pricing.cacheWritePerMillion)}/M`);
  return parts.join("，");
}

// 给 HUD 生成用量行：默认显示（visible !== false）；未配置价格时仍显示 token 计数并标“未设价格”。
export function buildUsageLine({ last = null, session = null, settings = DEFAULT_USAGE_SETTINGS } = {}) {
  const normalized = normalizeUsageSettings(settings);
  if (!normalized.visible) return { visible: false, text: "", title: "" };
  const pricing = normalized.pricing;
  const sessionUsage = session && typeof session === "object" ? session : emptyAiUsage();
  const lastUsage = last && typeof last === "object" ? last : emptyAiUsage();
  const lastText = aiUsageSummary(lastUsage, pricing) || "—";
  const sessionText = aiUsageSummary(sessionUsage, pricing)
    || `入 0 / 出 0 / 缓存 0 · ${pricing ? formatAiCost(0) : "未设价格"}`;
  const text = `AI 用量 · 上次行动 ${lastText} · 本次累计 ${sessionText}`;
  const tokenDetail = `上次行动：入 ${Math.round(count(lastUsage.inputTokens))} / 出 ${Math.round(count(lastUsage.outputTokens))} / 缓存 ${Math.round(count(lastUsage.cacheReadTokens) + count(lastUsage.cacheWriteTokens))}（${count(lastUsage.calls)} 次）；本次累计：入 ${Math.round(count(sessionUsage.inputTokens))} / 出 ${Math.round(count(sessionUsage.outputTokens))} / 缓存 ${Math.round(count(sessionUsage.cacheReadTokens) + count(sessionUsage.cacheWriteTokens))}（${count(sessionUsage.calls)} 次）。`;
  const rateDetail = pricing
    ? `价格：${pricing.name ? pricing.name + " · " : ""}${pricingRateText(pricing)}（人民币估算，不代表账单；在「设置 → AI 用量与费用」维护）。`
    : "尚未设置价格：在「设置 → AI 用量与费用」导入价格后显示 ¥ 估算；token 计数默认开启。";
  return { visible: true, text, title: `${tokenDetail}${rateDetail}` };
}

// 从任意响应里找 usage 数组（兼容单个对象）——运行时会直接传 data.usage。
export function normalizeUsageEntries(entries) {
  if (Array.isArray(entries)) return entries.filter((entry) => entry && typeof entry === "object");
  if (entries && typeof entries === "object") return [entries];
  return [];
}
