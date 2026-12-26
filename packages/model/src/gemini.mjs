export class GeminiAdapter {
  constructor(options = {}) {
    this.id = "gemini";
    this.apiKey = options.apiKey || process.env.GEMINI_API_KEY || "";
    this.model = options.model || process.env.GEMINI_MODEL || "gemini-2.5-flash";
  }

  async complete({ system, user, signal }) {
    if (!this.apiKey) {
      throw new Error("缺少 GEMINI_API_KEY。先设置环境变量，或使用 --mock。");
    }

    const url =
      "https://generativelanguage.googleapis.com/v1beta/models/" +
      encodeURIComponent(this.model) +
      ":generateContent?key=" +
      encodeURIComponent(this.apiKey);

    const response = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      signal,
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: system }] },
        contents: [{ role: "user", parts: [{ text: user }] }],
        generationConfig: {
          temperature: 0.85,
          maxOutputTokens: 8192
        }
      })
    });

    const text = await response.text();
    if (!response.ok) {
      throw new Error("Gemini " + response.status + ": " + text.slice(0, 500));
    }

    let data;
    try {
      data = JSON.parse(text);
    } catch (_) {
      throw new Error("Gemini 返回不是 JSON");
    }

    const parts = data.candidates?.[0]?.content?.parts || [];
    const output = parts.map((part) => part.text || "").join("").trim();
    if (!output) {
      throw new Error("Gemini 返回为空：" + text.slice(0, 500));
    }
    return output;
  }
}
