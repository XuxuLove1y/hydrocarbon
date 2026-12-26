// 独立手机版（无后端）通用工具：JSON 解析、请求体、路径与简单哈希。
export const text = (value) => String(value ?? "").trim();

export function parseJsonText(value) {
  const raw = String(value || "").trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
  const start = raw.indexOf("{");
  const end = raw.lastIndexOf("}");
  if (start < 0 || end <= start) throw new Error("模型没有返回 JSON 对象");
  try {
    return JSON.parse(raw.slice(start, end + 1));
  } catch (error) {
    const match = raw.slice(start, end + 1).match(/\{[\s\S]*\}/);
    if (match) {
      try { return JSON.parse(match[0]); } catch (_) {}
    }
    throw new Error("模型返回 JSON 无效：" + error.message);
  }
}

export async function readBody(request) {
  try {
    const cloned = request.clone ? request.clone() : request;
    const raw = await cloned.text();
    return raw ? JSON.parse(raw) : {};
  } catch (_) {
    return {};
  }
}

export function jsonResponse(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" }
  });
}

export function errorResponse(message, status = 400) {
  return jsonResponse({ ok: false, error: String(message || "请求失败") }, status);
}

export function stableHash(input) {
  // 仅用于确定性表情追加等非安全场景；FNV-1a 双种子拼成 16 位十六进制。
  const str = String(input || "");
  let a = 0x811c9dc5, b = 0x01000193;
  for (let i = 0; i < str.length; i++) {
    const code = str.charCodeAt(i);
    a = Math.imul(a ^ code, 0x01000193) >>> 0;
    b = Math.imul(b ^ (code + i), 0x85ebca6b) >>> 0;
  }
  return (a.toString(16).padStart(8, "0") + b.toString(16).padStart(8, "0"));
}
