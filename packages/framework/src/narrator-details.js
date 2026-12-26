function normalizeDetail(value) {
  return String(value ?? "").replace(/\s+/g, "").replace(/[，,。.、:：;；()（）【】\[\]/-]/g, "").toLowerCase();
}

function stripDescription(value) {
  return String(value ?? "")
    .replace(/[（(][^）)]*[）)]/g, "")
    .replace(/[：:].*$/, "")
    .replace(/[0-9０-９]+(?:\.[0-9]+)?\s*(?:元|通用币|币|份|只|瓶|碗|个|杯|盘)?/g, "")
    .trim();
}

export function detailTerms(detail) {
  const base = stripDescription(detail)
    .replace(/(?:窗口|档口|柜台|收银台|取餐台|收银条扫码机|扫码机|台|柜|机)$/g, "");
  const terms = base
    .split(/[、,，:：;；]|与|和|及|配/)
    .map((item) => normalizeDetail(item))
    .filter((item) => item.length >= 2);
  const pieces = [...terms];
  for (const term of terms) {
    const chars = [...term];
    for (let index = 0; index < chars.length - 1; index++) {
      pieces.push(chars[index] + chars[index + 1]);
    }
  }
  return [...new Set(pieces.filter((item) => item.length >= 2))];
}

export function detailCoverage(text, requiredDetails = []) {
  const haystack = normalizeDetail(text);
  const required = (Array.isArray(requiredDetails) ? requiredDetails : []).map((item) => String(item || "")).filter(Boolean);
  const covered = [];
  const missing = [];
  for (const detail of required) {
    const terms = detailTerms(detail);
    if (!terms.length) {
      if (haystack.includes(normalizeDetail(detail))) covered.push(detail);
      else missing.push(detail);
      continue;
    }
    if (terms.some((term) => haystack.includes(term))) covered.push(detail);
    else missing.push(detail);
  }
  return { covered, missing, required, min: Math.min(4, required.length) };
}
