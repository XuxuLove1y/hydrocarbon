function text(value, fallback = "") {
  return String(value ?? fallback).trim();
}

function isPlainObject(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function deepMerge(oldValue, nextValue) {
  if (nextValue === undefined) return oldValue;
  if (Array.isArray(nextValue) || !isPlainObject(nextValue)) return nextValue;
  const base = isPlainObject(oldValue) ? oldValue : {};
  const result = { ...base };
  for (const [key, value] of Object.entries(nextValue)) {
    result[key] = deepMerge(base[key], value);
  }
  return result;
}

function section(previous, incoming, key) {
  const old = previous?.[key] && typeof previous[key] === "object" ? previous[key] : {};
  const next = incoming?.[key] && typeof incoming[key] === "object" ? incoming[key] : {};
  return deepMerge(old, next);
}

export function mergeTemporaryEntity(previous, incoming, now = 0) {
  const next = incoming && typeof incoming === "object" ? incoming : {};
  const old = previous && typeof previous === "object" ? previous : {};
  return {
    ...old,
    ...next,
    id: text(next.id || old.id),
    kind: text(next.kind || old.kind, "scene"),
    name: text(next.name || old.name || next.id || old.id),
    description: text(next.description ?? old.description),
    location: text(next.location || old.location),
    profile: section(old, next, "profile"),
    state: section(old, next, "state"),
    memory: section(old, next, "memory"),
    relations: section(old, next, "relations"),
    facets: section(old, next, "facets"),
    temporary: true,
    source: text(next.source || old.source, "ai-generated"),
    firstSeenAtWorldTime: previous?.firstSeenAtWorldTime ?? now,
    updatedAtWorldTime: Number(now) || 0
  };
}

export function upsertTemporaryEntity(entries, incoming, now = 0) {
  const list = Array.isArray(entries) ? entries : [];
  const id = text(incoming?.id);
  if (!id) return { entry: null, entries: list, created: false, updated: false };
  const index = list.findIndex((item) => item?.id === id);
  if (index >= 0) {
    const entry = mergeTemporaryEntity(list[index], incoming, now);
    const next = list.slice();
    next[index] = entry;
    return { entry, entries: next, created: false, updated: true };
  }
  const entry = mergeTemporaryEntity(null, incoming, now);
  return { entry, entries: [...list, entry], created: true, updated: false };
}

function key(value) {
  return String(value ?? "").replace(/\s+/g, "").replace(/[，,。.、:：;；()（）【】\[\]/-]/g, "").toLowerCase();
}

function nameMatches(a, b) {
  if (!a || !b) return false;
  if (a === b) return true;
  return a.includes(b) || b.includes(a);
}

export function findTemporaryEntity(entries, { id = "", name = "", location = "", aliases = [] } = {}) {
  const list = Array.isArray(entries) ? entries : [];
  if (id) {
    const exactId = list.find((item) => item?.id === id);
    if (exactId) return exactId;
  }
  const wantedName = key(name);
  const wantedLocation = key(location);
  const wantedAliases = (Array.isArray(aliases) ? aliases : []).map(key).filter(Boolean);
  if (!wantedName && !wantedAliases.length) return null;
  let best = null;
  let bestScore = 0;
  for (const item of list) {
    const names = [item?.name, ...(Array.isArray(item?.aliases) ? item.aliases : [])].map(key).filter(Boolean);
    let score = 0;
    if (wantedName && names.includes(wantedName)) score += 80;
    if (wantedName && names.some((candidate) => nameMatches(candidate, wantedName))) score += 40;
    if (wantedAliases.some((alias) => names.includes(alias))) score += 60;
    const itemLocation = key(item?.location);
    if (wantedLocation && itemLocation) {
      if (wantedLocation === itemLocation) score += 20;
      else if (itemLocation.includes(wantedLocation) || wantedLocation.includes(itemLocation)) score += 10;
    }
    if (score > bestScore) {
      best = item;
      bestScore = score;
    }
  }
  return bestScore > 0 ? best : null;
}
