// 兜底物品图标匹配：别名/关键词精确命中 → 关键词包含 → generic 包裹。
// 纯函数、无 DOM/网络依赖，visual-assets.js 与测试共用，避免匹配规则分叉。

const text = (value) => String(value ?? "").trim();
const haystack = (value) => text(value).toLowerCase();

export function itemMatchScore(asset, itemName) {
  const target = haystack(itemName);
  if (!target) return 0;
  const names = [
    asset?.entityName, asset?.label, asset?.name, asset?.file,
    ...(Array.isArray(asset?.aliases) ? asset.aliases : []),
    ...(Array.isArray(asset?.keywords) ? asset.keywords : [])
  ]
    .map((value) => haystack(String(value || "").replace(/\.[a-z0-9]+$/i, "")))
    .filter(Boolean);
  let score = 0;
  for (const name of names) {
    if (name === target) score = Math.max(score, 8);
    else if (name.includes(target) || target.includes(name)) score = Math.max(score, 4);
  }
  return score;
}

export function resolveItemIcon(icons, itemName = "", description = "") {
  const list = Array.isArray(icons) ? icons : [];
  const target = text(itemName);
  const searchText = `${target} ${text(description)}`.toLowerCase();
  const scored = list
    .map((icon) => ({ icon, score: itemMatchScore(icon, target) }))
    .filter((entry) => entry.score > 0)
    .sort((a, b) => b.score - a.score);
  const exact = scored[0]?.icon || null;
  if (exact) return { icon: exact, fallback: false, reason: "exact" };
  const keyword = list.find((icon) => {
    const labels = [icon.name, icon.label, ...(Array.isArray(icon.aliases) ? icon.aliases : []), ...(Array.isArray(icon.keywords) ? icon.keywords : [])];
    const tokens = labels.flatMap((label) => String(label || "").toLowerCase().split(/[\s\-—/·]+/)).filter((token) => token.length >= 2);
    return tokens.some((token) => searchText.includes(token));
  });
  if (keyword) return { icon: keyword, fallback: false, reason: "keyword" };
  const generic = list.find((icon) => icon.generic === true) || list.find((icon) => /工具|tool/i.test(`${icon.name || ""} ${icon.file || ""}`)) || list[0];
  return generic ? { icon: generic, fallback: true, reason: "generic" } : null;
}
