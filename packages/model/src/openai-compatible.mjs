import { extractUsage } from "./usage.mjs";

const DEFAULT_PATH = "/v1/chat/completions";

function timeoutSignal(ms) {
  if (!ms || typeof AbortSignal === "undefined" || !AbortSignal.timeout) return undefined;
  return AbortSignal.timeout(ms);
}

export class OpenAICompatibleAdapter {
  constructor(options = {}) {
    this.id = options.id || "openai-compatible";
    this.baseUrl = String(options.baseUrl || "").replace(/\/+$/, "");
    this.chatPath = options.chatPath || DEFAULT_PATH;
    this.model = options.model || "";
    this.apiKey = options.apiKey || "";
    this.timeout = Number(options.timeout || 60000);
    this.fetchImpl = options.fetchImpl || fetch;
    this.headers = options.headers || {};
    this.usage = [];
  }

  url(path) {
    return this.baseUrl + (path.startsWith("/") ? path : "/" + path);
  }

  async request(path, init = {}) {
    const response = await this.fetchImpl(this.url(path), {
      ...init,
      headers: {
        "Content-Type": "application/json",
        ...(this.apiKey ? { Authorization: "Bearer " + this.apiKey } : {}),
        ...this.headers,
        ...(init.headers || {})
      },
      signal: init.signal || timeoutSignal(this.timeout)
    });
    const raw = await response.text();
    let data = null;
    try { data = raw ? JSON.parse(raw) : null; } catch (_) { data = null; }
    if (!response.ok) {
      throw new Error(`API ${response.status}: ${(data && data.error) || raw.slice(0, 300)}`);
    }
    return data;
  }

  async health() {
    const response = await this.fetchImpl(this.url("/"), {
      headers: this.headers,
      signal: timeoutSignal(Math.min(this.timeout, 8000))
    });
    return response.ok;
  }

  async listModels() {
    const data = await this.request("/v1/models");
    return (data?.data || []).map((item) => item.id).filter(Boolean);
  }

  async complete({ system = "", user = "", model = "", temperature = 0.2, maxTokens = 800, signal } = {}) {
    if (!user) throw new Error("API 请求缺少 user");
    const messages = [];
    if (system) messages.push({ role: "system", content: system });
    messages.push({ role: "user", content: user });
    const data = await this.request(this.chatPath, {
      method: "POST",
      signal,
      body: JSON.stringify({
        model: model || this.model || undefined,
        messages,
        temperature,
        max_tokens: maxTokens,
        stream: false
      })
    });
    const usage = extractUsage(data);
    if (usage) this.usage.push(usage);
    return this.extractText(data);
  }

  extractText(data) {
    const choice = data?.choices?.[0];
    const text = choice?.message?.content ?? choice?.text ?? data?.content ?? data?.text;
    if (typeof text === "string" && text.trim()) return text.trim();
    throw new Error("API 返回为空");
  }
}

export function createOpenAICompatibleAdapter(options = {}) {
  return new OpenAICompatibleAdapter(options);
}
