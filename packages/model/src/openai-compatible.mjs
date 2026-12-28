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
      const err = data && data.error;
      const detail = typeof err === "string" ? err : (err && (err.message || err.code || err.type)) || raw.slice(0, 300);
      throw new Error(`API ${response.status}: ${detail}`);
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
    let tokenField = "max_tokens";
    let budget = maxTokens;
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        const data = await this.request(this.chatPath, {
          method: "POST",
          signal,
          body: JSON.stringify({
            model: model || this.model || undefined,
            messages,
            temperature,
            [tokenField]: budget,
            stream: false
          })
        });
        const usage = extractUsage(data);
        if (usage) this.usage.push(usage);
        return this.extractText(data);
      } catch (error) {
        const message = String(error?.message || "");
        // 新版 OpenAI 推理模型不接受 max_tokens；仅针对参数不支持类错误改用 max_completion_tokens。
        if (attempt === 0 && tokenField === "max_tokens" && /max_completion_tokens|unsupported.*max_tokens|max_tokens.*(unsupported|not supported|not allowed|unknown|unrecognized|invalid)|unsupported.*parameter|unknown.*parameter|invalid.*parameter/i.test(message)) {
          tokenField = "max_completion_tokens";
          continue;
        }
        // 推理模型可能把 max_tokens 用光只返回 reasoning_content，或把 JSON 截断在正文中；提高预算再试一次。
        if (attempt === 0 && (error?.code === "EMPTY_CONTENT" || error?.code === "TRUNCATED") && error?.finishReason === "length" && budget < 16000) {
          budget = Math.min(16000, Math.max(budget * 2, 6000));
          continue;
        }
        throw error;
      }
    }
    throw new Error("API 返回为空");
  }

  extractText(data) {
    const choice = data?.choices?.[0];
    let text = choice?.message?.content ?? choice?.text ?? data?.content ?? data?.text;
    // 一些 OpenAI 兼容网关（Gemini/新版 OpenAI 等）把 content 返回为分段数组。
    if (Array.isArray(text)) {
      text = text.map((part) => (typeof part === "string" ? part : (part?.text ?? part?.content ?? ""))).join("");
    }
    const finish = String(choice?.finish_reason || data?.finish_reason || "");
    const reasoning = choice?.message?.reasoning_content ?? choice?.message?.reasoning ?? "";
    if (typeof text === "string" && text.trim()) {
      if (finish === "length") {
        const error = new Error(`模型输出被截断（finish_reason=length，正文 ${text.length} 字符${reasoning ? "，推理内容占用输出上限" : ""}）`);
        error.code = "TRUNCATED";
        error.finishReason = finish;
        error.hasReasoning = Boolean(reasoning);
        throw error;
      }
      return text.trim();
    }
    const error = new Error(`API 返回为空（${finish ? "finish_reason=" + finish : "无 finish_reason"}${reasoning ? "；模型只返回了推理内容，正文为空" : ""}）`);
    error.code = "EMPTY_CONTENT";
    error.finishReason = finish;
    error.hasReasoning = Boolean(reasoning);
    throw error;
  }
}

export function createOpenAICompatibleAdapter(options = {}) {
  return new OpenAICompatibleAdapter(options);
}
