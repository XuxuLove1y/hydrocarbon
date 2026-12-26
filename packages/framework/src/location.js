export function normalizeLocation(value) {
  return String(value ?? "").trim().replace(/\s+/g, "").replace(/[，,。.、:：;；()（）【】\[\]-]/g, "").toLowerCase();
}

export function locationsMatch(current, required, aliases = []) {
  const a = normalizeLocation(current);
  const b = normalizeLocation(required);
  if (!a || !b) return true;
  if (a === b) return true;
  const known = new Set((aliases || []).map(normalizeLocation).filter(Boolean));
  return known.has(a) && known.has(b);
}


function locationStem(value) {
  return normalizeLocation(String(value ?? "").replace(/[（(][^）)]*[）)]/g, ""));
}

function startsWithSceneBoundary(longer, shorter) {
  if (!longer || !shorter || !longer.startsWith(shorter)) return false;
  if (longer === shorter) return true;
  const remainder = longer.slice(shorter.length);
  return !/^[0-9a-z_-]/.test(remainder);
}

export function isLocationSubset(playerLocation, sceneLocation) {
  const player = locationStem(playerLocation);
  const scene = locationStem(sceneLocation);
  if (!player || !scene) return false;
  return startsWithSceneBoundary(player, scene);
}

export function locationsShareScene(a, b) {
  return isLocationSubset(a, b) || isLocationSubset(b, a);
}
