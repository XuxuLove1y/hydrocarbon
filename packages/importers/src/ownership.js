export const OWNERSHIP_KINDS = ["character", "faction", "department", "dorm", "location", "party", "none"];
export const AFFILIATION_KINDS = ["department", "dorm", "faction", "team", "organization", "location"];
export const AFFILIATION_STATUS = ["current", "former", "planned", "unknown"];

function text(value, fallback = "") {
  return String(value ?? fallback).trim();
}

function id(value, fallback) {
  return String(value || fallback).toLowerCase().replace(/[^a-z0-9_-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 64) || fallback;
}

export function normalizeOwnerships(value = []) {
  if (!Array.isArray(value)) return [];
  return value.map((item, index) => ({
    id: id(item?.id, "ownership-" + (index + 1)),
    itemId: text(item?.itemId),
    itemName: text(item?.itemName),
    ownerKind: OWNERSHIP_KINDS.includes(item?.ownerKind) ? item.ownerKind : "none",
    ownerId: text(item?.ownerId),
    ownerName: text(item?.ownerName),
    quantity: Number.isFinite(Number(item?.quantity)) ? Math.max(0, Number(item.quantity)) : 1,
    custody: text(item?.custody, "owned"),
    exclusive: item?.exclusive === true,
    visibility: text(item?.visibility, "public"),
    source: item?.source && typeof item.source === "object" ? { ...item.source } : {},
    evidence: Array.isArray(item?.evidence) ? item.evidence.map((entry) => text(entry)).filter(Boolean) : [],
    confidence: Number.isFinite(Number(item?.confidence)) ? Number(item.confidence) : 0.5
  }));
}

export function normalizeAffiliations(value = []) {
  if (!Array.isArray(value)) return [];
  return value.map((item, index) => ({
    id: id(item?.id, "affiliation-" + (index + 1)),
    characterId: text(item?.characterId),
    characterName: text(item?.characterName),
    groupKind: AFFILIATION_KINDS.includes(item?.groupKind) ? item.groupKind : "organization",
    groupId: text(item?.groupId),
    groupName: text(item?.groupName),
    role: text(item?.role),
    status: AFFILIATION_STATUS.includes(item?.status) ? item.status : "unknown",
    since: text(item?.since),
    until: text(item?.until),
    visibility: text(item?.visibility, "public"),
    source: item?.source && typeof item.source === "object" ? { ...item.source } : {},
    evidence: Array.isArray(item?.evidence) ? item.evidence.map((entry) => text(entry)).filter(Boolean) : [],
    confidence: Number.isFinite(Number(item?.confidence)) ? Number(item.confidence) : 0.5
  }));
}

export function validateOwnerships(value = []) {
  const errors = [];
  const ids = new Set();
  for (const item of value) {
    if (!item.id) errors.push("ownership missing id");
    if (ids.has(item.id)) errors.push("ownership duplicate id: " + item.id);
    ids.add(item.id);
    if (!item.itemId && !item.itemName) errors.push("ownership missing item");
    if (!OWNERSHIP_KINDS.includes(item.ownerKind)) errors.push("invalid ownership kind: " + item.ownerKind);
    if (item.ownerKind !== "none" && !item.ownerId && !item.ownerName) errors.push("ownership missing owner");
  }
  return errors;
}

export function validateAffiliations(value = []) {
  const errors = [];
  const ids = new Set();
  for (const item of value) {
    if (!item.id) errors.push("affiliation missing id");
    if (ids.has(item.id)) errors.push("affiliation duplicate id: " + item.id);
    ids.add(item.id);
    if (!item.characterId && !item.characterName) errors.push("affiliation missing character");
    if (!AFFILIATION_KINDS.includes(item.groupKind)) errors.push("invalid group kind: " + item.groupKind);
    if (!item.groupId && !item.groupName) errors.push("affiliation missing group");
    if (!AFFILIATION_STATUS.includes(item.status)) errors.push("invalid affiliation status: " + item.status);
  }
  return errors;
}
