// 烃 / 移动版 M4 — 本次会话 AI 用量统计（token / 调用次数 / 估算费用）。
// 价格沿用桌面/本机设置里的 aiUsage.pricing；不记录 Key，不上传；只做本机会话估算。
import {
  emptyAiUsage, addAiUsage, aiUsageSummary, aiUsageCost, formatAiTokens, formatAiCost,
  normalizeUsageSettings, hasPricing, pricingRateText, buildUsageLine
} from "/packages/usage/ai-usage.js";

const STORAGE_KEY = "coal-e-mobile-usage-v1";
const LAST_KEY = "coal-e-mobile-usage-last-v1";

function read() {
  try {
    const raw = JSON.parse(localStorage.getItem(STORAGE_KEY) || "null");
    const base = emptyAiUsage();
    if (!raw || typeof raw !== "object") return base;
    for (const key of Object.keys(base)) base[key] = Number(raw[key]) || 0;
    return base;
  } catch (_) { return emptyAiUsage(); }
}
function save(usage) { try { localStorage.setItem(STORAGE_KEY, JSON.stringify(usage)); } catch (_) {} }
function readLast() {
  try {
    const raw = JSON.parse(localStorage.getItem(LAST_KEY) || "null");
    const base = emptyAiUsage();
    if (!raw || typeof raw !== "object") return base;
    for (const key of Object.keys(base)) base[key] = Number(raw[key]) || 0;
    return base;
  } catch (_) { return emptyAiUsage(); }
}
function saveLast(usage) { try { localStorage.setItem(LAST_KEY, JSON.stringify(usage)); } catch (_) {} }

export function getSessionUsage() { return read(); }
export function clearSessionUsage() { const blank = emptyAiUsage(); save(blank); saveLast(blank); return blank; }
export function getLastActionUsage() { return readLast(); }

// 记录“上次行动”的合计用量（裁决/叙述/审计/裁切）；与本次会话累计分开，对齐桌面 HUD 用量行。
export function recordLastActionUsage(entries) {
  const usage = emptyAiUsage();
  if (Array.isArray(entries) && entries.length) addAiUsage(usage, entries);
  saveLast(usage);
  return usage;
}

export function recordUsage(entries) {
  if (!Array.isArray(entries) || !entries.length) return;
  const current = read();
  addAiUsage(current, entries);
  save(current);
  return current;
}

export function usageView(aiUsageSettings = null) {
  const settings = normalizeUsageSettings(aiUsageSettings);
  const usage = read();
  const pricing = settings.pricing;
  const cost = usage.calls ? aiUsageCost(usage, pricing) : null;
  return {
    calls: usage.calls,
    input: usage.inputTokens,
    output: usage.outputTokens,
    total: usage.totalTokens,
    cache: (usage.cacheReadTokens || 0) + (usage.cacheWriteTokens || 0),
    inputText: formatAiTokens(usage.inputTokens),
    outputText: formatAiTokens(usage.outputTokens),
    totalText: formatAiTokens(usage.totalTokens),
    summary: aiUsageSummary(usage, pricing),
    pricing: hasPricing(pricing),
    rateText: pricingRateText(pricing),
    costText: cost === null ? "未设价格" : formatAiCost(cost),
    visible: settings.visible !== false
  };
}

// HUD 用量行：上次行动 / 本次累计（含 token 与按本机价格估算的费用）。
export function hudUsageView(aiUsageSettings = null) {
  const settings = normalizeUsageSettings(aiUsageSettings);
  const line = buildUsageLine({ last: readLast(), session: read(), settings });
  return line;
}
