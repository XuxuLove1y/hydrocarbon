// Canonical visual-style parsing. Style is a hard selector dimension, not a loose topic tag.

const STYLE_ALIASES = new Map([
  ["scifi", "scifi"],
  ["sci-fi", "scifi"],
  ["sci fi", "scifi"],
  ["science fiction", "scifi"],
  ["science-fiction", "scifi"],
  ["科幻", "scifi"],
  ["科幻特化", "scifi"],
  ["科幻特化版", "scifi"],
  ["generic", "generic"],
  ["general", "generic"],
  ["modern", "generic"],
  ["modern-generic", "generic"],
  ["通用", "generic"],
  ["现代", "generic"],
  ["通用补充", "generic"],
  ["通用版", "generic"]
]);

function normalizeKey(value) {
  return String(value ?? "")
    .trim()
    .toLowerCase()
    .replace(/[（）()]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function normalizeVisualStyle(value) {
  return STYLE_ALIASES.get(normalizeKey(value)) || "";
}

export function parseVisualStyleFromFilename(value) {
  const name = String(value ?? "").split(/[\\/]/).pop().toLowerCase();
  if (/科幻特化/.test(name)) return "scifi";
  if (/(?:^|[_.-])generic(?:[_.-]|$)/.test(name)) return "generic";
  if (/(?:^|[_.-])sci[-_]?fi(?:[_.-]|$)/.test(name)) return "scifi";
  if (/(?:^|[_.-])通用(?:[_.-]|$)/.test(name)) return "generic";
  return "";
}

export function resolveVisualAssetStyle(asset, pack = {}) {
  const fromPack = normalizeVisualStyle(pack?.style);
  if (fromPack) return fromPack;
  const fromAsset = normalizeVisualStyle(asset?.style) || normalizeVisualStyle(asset?.tags?.style) || normalizeVisualStyle(asset?.variation?.style);
  if (fromAsset) return fromAsset;
  return parseVisualStyleFromFilename(asset?.file || asset?.url || asset?.src || "");
}
