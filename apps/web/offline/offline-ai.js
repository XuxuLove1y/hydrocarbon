// 独立手机版云端模型直连：不使用后端代理，由手机浏览器直接请求兼容 OpenAI 协议的 /v1/chat/completions。
// 配置（Base URL / 模型 / API Key）仅保存在本机 IndexedDB；Key 不随安装包分发，也不出现在导出备份中。
import { OpenAICompatibleAdapter } from "/packages/model/src/openai-compatible.mjs";
import { readProviderState, writeProviderState, getProviderDefaults, readSettings } from "./offline-store.js";

export const PROVIDER_LABELS = {
  deepseek: "DeepSeek",
  openai: "OpenAI",
  custom: "兼容OpenAI协议的自定义模型"
};

export function normalizeBase(value) {
  return String(value || "").trim().replace(/\/v1\/?$/, "").replace(/\/$/, "");
}

export async function activeProviderConfig() {
  const state = await readProviderState();
  const defaults = await getProviderDefaults();
  const id = PROVIDER_LABELS[state.active] ? state.active : (PROVIDER_LABELS[defaults.active] ? defaults.active : "custom");
  const stored = state.providers?.[id] || {};
  const preset = defaults.providers?.[id] || {};
  return {
    provider: id,
    label: PROVIDER_LABELS[id] || id,
    baseUrl: String(stored.baseUrl || preset.baseUrl || "").trim(),
    model: String(stored.model || preset.model || "").trim(),
    apiKey: String(stored.apiKey || "").trim(),
    updatedAt: stored.updatedAt || ""
  };
}

export async function publicProviders() {
  const state = await readProviderState();
  const defaults = await getProviderDefaults();
  const ids = [...new Set([...Object.keys(PROVIDER_LABELS), ...Object.keys(state.providers || {})])];
  const providers = ids.map((id) => {
    const stored = state.providers?.[id] || {};
    const preset = defaults.providers?.[id] || {};
    const config = {
      provider: id,
      label: PROVIDER_LABELS[id] || preset.label || id,
      baseUrl: String(stored.baseUrl || preset.baseUrl || "").trim(),
      model: String(stored.model || preset.model || "").trim(),
      configured: Boolean(stored.apiKey),
      keySource: stored.apiKey ? "stored" : "none",
      updatedAt: stored.updatedAt || ""
    };
    return config;
  });
  const active = PROVIDER_LABELS[state.active] ? state.active : (PROVIDER_LABELS[defaults.active] ? defaults.active : "custom");
  return { ok: true, active, providers };
}

export async function getActiveProviderPublic() {
  const config = await activeProviderConfig();
  return {
    ok: true,
    provider: {
      provider: config.provider,
      label: config.label,
      baseUrl: config.baseUrl,
      model: config.model,
      configured: Boolean(config.apiKey),
      keySource: config.apiKey ? "stored" : "none",
      updatedAt: config.updatedAt
    }
  };
}

export async function saveProvider(payload = {}) {
  const id = String(payload.provider || "custom");
  if (!PROVIDER_LABELS[id]) throw new Error("不支持的模型提供商");
  const state = await readProviderState();
  const current = state.providers?.[id] || {};
  const next = { ...current };
  if (typeof payload.apiKey === "string" && payload.apiKey.trim()) next.apiKey = payload.apiKey.trim();
  if (payload.clearKey === true) delete next.apiKey;
  if (typeof payload.baseUrl === "string") next.baseUrl = payload.baseUrl.trim();
  if (typeof payload.model === "string") next.model = payload.model.trim();
  next.updatedAt = new Date().toISOString();
  state.providers = state.providers || {};
  state.providers[id] = next;
  if (payload.activate !== false) state.active = id;
  await writeProviderState(state);
  const config = await activeProviderConfig();
  return {
    ok: true,
    provider: {
      provider: id,
      label: PROVIDER_LABELS[id],
      baseUrl: (state.providers[id].baseUrl || "").trim(),
      model: (state.providers[id].model || "").trim(),
      configured: Boolean(state.providers[id].apiKey),
      keySource: state.providers[id].apiKey ? "stored" : "none",
      updatedAt: next.updatedAt
    }
  };
}

export async function clearProviderKey(id) {
  const state = await readProviderState();
  if (state.providers?.[id]) {
    delete state.providers[id].apiKey;
    state.providers[id].updatedAt = new Date().toISOString();
    await writeProviderState(state);
  }
  return getActiveProviderPublic();
}

export async function listModels(payload = {}) {
  const state = await readProviderState();
  const defaults = await getProviderDefaults();
  const id = String(payload.provider || state.active || "custom");
  if (!PROVIDER_LABELS[id]) throw new Error("不支持的模型提供商");
  const stored = state.providers?.[id] || {};
  const preset = defaults.providers?.[id] || {};
  const baseUrl = normalizeBase(payload.baseUrl || stored.baseUrl || preset.baseUrl || "");
  const apiKey = String(payload.apiKey || stored.apiKey || "").trim();
  if (!baseUrl) throw new Error("请先填写接口地址");
  if (!apiKey) throw new Error("请先填写 API Key");
  let response;
  try {
    response = await fetch(baseUrl + "/v1/models", { headers: { Authorization: "Bearer " + apiKey } });
  } catch (_) {
    throw new Error("无法连接模型服务（网络不可用，或接口未开放浏览器跨域访问）");
  }
  const raw = await response.text();
  if (!response.ok) throw new Error(friendlyHttpError(response.status, raw));
  let data = null;
  try { data = JSON.parse(raw); } catch (_) {}
  const models = (data?.data || data?.models || data || []).map((item) => typeof item === "string" ? item : item?.id).filter(Boolean);
  return { ok: true, models };
}

export function friendlyHttpError(status, raw = "") {
  const detail = String(raw || "").replace(/\s+/g, " ").slice(0, 180);
  if (status === 401) return "API Key 无效或已过期（HTTP 401）";
  if (status === 402) return "API 余额不足（HTTP 402）" + (detail ? "：" + detail : "");
  if (status === 403) {
    if (/insufficient_user_quota|quota|balance|insufficient|余额|额度|不足/i.test(String(raw || ""))) return "API 余额/额度不足（HTTP 403）" + (detail ? "：" + detail : "");
    return "API 拒绝请求，可能是 Key 无权限或该模型未开放（HTTP 403）" + (detail ? "：" + detail : "");
  }
  if (status === 404) return "接口地址或模型不存在（HTTP 404）" + (detail ? "：" + detail : "");
  if (status === 429) return "请求过于频繁或额度受限（HTTP 429），请稍后再试";
  if (status >= 500) return "云端模型服务暂时不可用（HTTP " + status + "）";
  return "模型接口返回错误（HTTP " + status + "）" + (detail ? "：" + detail : "");
}

export function friendlyError(error) {
  const message = String(error?.message || error || "未知错误");
  if (/Failed to fetch|NetworkError|Load failed|网络/.test(message)) {
    return "无法连接云端模型：请检查手机网络，或确认该接口允许浏览器直接访问（跨域 CORS）。";
  }
  if (/API \d{3}/.test(message)) return message.replace(/^API (\d{3}):\s*/, (_, code) => friendlyHttpError(Number(code), message) + "：");
  return message;
}

export async function complete({ system = "", user = "", maxTokens = 1200, temperature = 0.4, timeout = 120000 } = {}) {
  const config = await activeProviderConfig();
  if (!config.baseUrl) throw new Error("尚未配置云端模型接口地址。请回到标题页 → 设置 → 模型提供商，填写接口地址、模型与 API Key。");
  if (!config.model) throw new Error("尚未配置模型名称。请到设置页填写模型名称。");
  if (!config.apiKey) throw new Error("尚未配置 API Key。请到设置页填写云端模型密钥（仅保存在本机）。");
  const adapter = new OpenAICompatibleAdapter({
    id: config.provider,
    baseUrl: normalizeBase(config.baseUrl),
    model: config.model,
    apiKey: config.apiKey,
    timeout
  });
  try {
    const text = await adapter.complete({ system, user, maxTokens, temperature });
    return { text, usage: adapter.usage.slice() };
  } catch (error) {
    const friendly = friendlyError(error);
    const wrapped = new Error(friendly);
    wrapped.cause = error;
    throw wrapped;
  }
}

export async function testAiConnection() {
  const config = await activeProviderConfig();
  if (!config.baseUrl || !config.model || !config.apiKey) return { ok: false, error: "请先填写接口地址、模型与 API Key" };
  try {
    const result = await complete({ system: "你是连通性测试助手。", user: "只回复：连接成功", maxTokens: 16, temperature: 0, timeout: 30000 });
    return { ok: true, reply: result.text, usage: result.usage };
  } catch (error) {
    return { ok: false, error: error.message };
  }
}

export async function usageSettings() {
  const settings = await readSettings();
  return settings.aiUsage || null;
}
