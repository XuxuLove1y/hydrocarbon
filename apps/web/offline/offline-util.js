// 独立手机版（无后端）通用工具：JSON 解析、请求体、路径与简单哈希。
export const text = (value) => String(value ?? "").trim();

export function parseJsonText(value) {
  const raw = String(value || "").trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
  const start = raw.indexOf("{");
  const end = raw.lastIndexOf("}");
  if (start < 0 || end <= start) throw new Error("模型没有返回 JSON 对象（原文开头：" + raw.replace(/\s+/g, " ").slice(0, 140) + "）");
  try {
    return JSON.parse(raw.slice(start, end + 1));
  } catch (error) {
    const match = raw.slice(start, end + 1).match(/\{[\s\S]*\}/);
    if (match) {
      try { return JSON.parse(match[0]); } catch (_) {}
    }
    throw new Error("模型返回 JSON 无效：" + error.message + "（原文开头：" + raw.replace(/\s+/g, " ").slice(0, 140) + "）");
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

// 真实模型偶尔不按 JSON 包装、直接返回整段叙述正文：在“没有 JSON 对象”时按纯文本接收。
// 只接受足够长、不是 JSON/数组开头、不是拒答/报错开头的正文；不伪造 facts/items/scene。
export function looksLikeNarrationProse(rawText) {
  const plain = String(rawText || "").trim().replace(/^```(?:json|markdown|md|text)?\s*/i, "").replace(/\s*```$/, "").trim();
  if (plain.length < 40) return "";
  if (/^[\[{]/.test(plain)) return "";
  if (/^(抱歉|对不起|我无法|无法|作为一个|API|Error|错误)/i.test(plain)) return "";
  return plain;
}

// sta1n.ai 主域被墙后迁移到 cdn.sta1n.cn。HTTPS 页面不能直接请求 http:// 接口（混合内容会被浏览器拦截），
// 因此统一迁移到 https://cdn.sta1n.cn/v1（该域名支持 HTTPS + CORS）。
export const STA1N_CDN_BASE = "https://cdn.sta1n.cn/v1";
export function migrateSta1nBaseUrl(baseUrl) {
  const value = String(baseUrl || "").trim();
  if (!value) return value;
  try {
    const url = new URL(value);
    const host = url.hostname.toLowerCase();
    if (/(^|\.)sta1n\.ai$/.test(host)) return STA1N_CDN_BASE;
    // 新 CDN 同时有 http/https；HTTPS 页面必须用 https，否则浏览器按混合内容拦截。
    if (host === "cdn.sta1n.cn" || host === "www.cdn.sta1n.cn") return STA1N_CDN_BASE;
  } catch (_) {}
  if (/^(?:www\.)?(?:sta1n\.ai|cdn\.sta1n\.cn)(?:\/|$)/i.test(value)) return STA1N_CDN_BASE;
  return value;
}
