import { extractUsage } from "./usage.mjs";

export class DeepSeekAdapter {
  constructor(options = {}) {
    this.id = "openai-compatible";
    this.apiKey = options.apiKey || process.env.OPENAI_API_KEY || process.env.DEEPSEEK_API_KEY || "";
    this.model = options.model || process.env.OPENAI_MODEL || process.env.DEEPSEEK_MODEL || "deepseek-chat";
    this.baseUrl = options.baseUrl || process.env.OPENAI_BASE_URL || process.env.DEEPSEEK_BASE_URL || "https://api.openai.com/v1";
    this.resolvedModel = "";
    this.usage = [];
  }

  normalize(value) {
    return String(value || "")
      .toLowerCase()
      .replace(/4\.0/g, "4")
      .replace(/[【】\[\]()（）]/g, "")
      .replace(/\s+/g, "")
      .replace(/[._-]/g, "");
  }

  async resolveModel() {
    if (this.resolvedModel) return this.resolvedModel;
    const requested = this.model;
    try {
      const response = await fetch(this.baseUrl.replace(/\/$/, "") + "/models", {
        headers: { Authorization: "Bearer " + this.apiKey }
      });
      if (!response.ok) throw new Error("model list " + response.status);
      const data = await response.json();
      const ids = (data.data || data.models || []).map((item) => item.id).filter(Boolean);
      if (!ids.length) return requested;
      const target = this.normalize(requested);
      const exact = ids.find((id) => this.normalize(id) === target);
      if (exact) {
        this.resolvedModel = exact;
        return exact;
      }
      const scored = ids.map((id) => {
        const normalized = this.normalize(id);
        let score = 0;
        if (normalized.includes(target) || target.includes(normalized)) score += 12;
        ["argon", "high", "抗截断"].forEach((token) => {
          if (target.includes(token) && normalized.includes(token)) score += 4;
        });
        const requestedWords = requested.toLowerCase().split(/[\s/]+/).filter((word) => word.length > 2);
        requestedWords.forEach((word) => {
          if (normalized.includes(this.normalize(word))) score += 2;
        });
        return { id, score };
      }).filter((item) => item.score > 0).sort((a, b) => b.score - a.score);
      if (scored.length) {
        this.resolvedModel = scored[0].id;
        return scored[0].id;
      }
    } catch (_) {
      // If /models is unavailable, let the provider decide about the requested name.
    }
    this.resolvedModel = requested;
    return requested;
  }

  async complete({ system, user, signal }) {
    if (!this.apiKey) {
      throw new Error("缺少 OPENAI_API_KEY / DEEPSEEK_API_KEY。");
    }
    const model = await this.resolveModel();
    let lastRaw = "";
    for (let attempt = 0; attempt < 2; attempt++) {
      const retryNote = attempt === 0
        ? ""
        : "\n\n上一次只输出了思考过程。这次请直接输出最终正文，不要输出思考、规划、标题或解释。";
      const response = await fetch(this.baseUrl.replace(/\/$/, "") + "/chat/completions", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: "Bearer " + this.apiKey
        },
        signal,
        body: JSON.stringify({
          model,
          messages: [
            { role: "system", content: system + retryNote },
            { role: "user", content: user }
          ],
          temperature: attempt === 0 ? 0.85 : 0.6,
          max_tokens: attempt === 0 ? 12000 : 16000,
          stream: false
        })
      });

      const raw = await response.text();
      lastRaw = raw;
      if (!response.ok) {
        throw new Error("OpenAI-compatible " + response.status + ": " + raw.slice(0, 500));
      }

      let data;
      try {
        data = JSON.parse(raw);
      } catch (_) {
        throw new Error("模型返回不是 JSON");
      }

      const usage = extractUsage(data);
      if (usage) this.usage.push(usage);
      const output = data.choices?.[0]?.message?.content?.trim();
      if (output) return output;
      if (data.choices?.[0]?.finish_reason === "stop") break;
    }

    throw new Error("模型返回为空：" + lastRaw.slice(0, 1200));
  }
}
