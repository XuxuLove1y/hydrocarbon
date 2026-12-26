function text(value, fallback = "") {
  return String(value ?? fallback).trim();
}

export function ensureFactLedger(world) {
  if (!world || typeof world !== "object") throw new Error("world is required");
  if (!Array.isArray(world.factLedger)) world.factLedger = [];
  return world.factLedger;
}

export function normalizeFactEntry(raw = {}, world = null) {
  const source = raw && typeof raw === "object" ? raw : {};
  const at = Number(source.at ?? world?.time ?? 0) || 0;
  return {
    id: text(source.id) || `fact-${(ensureFactLedger(world).length + 1).toString().padStart(4, "0")}-${at}`,
    text: text(source.text),
    source: text(source.source, "unknown"),
    status: text(source.status, "unverified"),
    at,
    actionId: text(source.actionId),
    eventId: text(source.eventId),
    entityId: text(source.entityId),
    actorId: text(source.actorId),
    evidence: Array.isArray(source.evidence) ? source.evidence.map((item) => text(item)).filter(Boolean) : []
  };
}

export function recordFact(world, raw = {}) {
  const ledger = ensureFactLedger(world);
  const entry = normalizeFactEntry(raw, world);
  if (!entry.text && !entry.entityId) return null;
  ledger.push(entry);
  return entry;
}

export function recordPlayerClaims(world, claims = [], { at = world?.time ?? 0, actionId = "", eventId = "", actorId = "", attempt = false } = {}) {
  const list = Array.isArray(claims) ? claims : [];
  return list.map((claim) => recordFact(world, {
    text: claim,
    source: "player-claim",
    status: attempt ? "not-established" : "unverified",
    at,
    actionId,
    eventId,
    actorId,
    evidence: eventId ? [`timeline:${eventId}`] : []
  })).filter(Boolean);
}

export function recordAiCandidates(world, entities = [], { at = world?.time ?? 0, actionId = "", eventId = "", actorId = "" } = {}) {
  const list = Array.isArray(entities) ? entities : [];
  return list.map((entity) => recordFact(world, {
    text: text(entity.name || entity.id),
    source: "ai-generated",
    status: "candidate",
    at,
    actionId,
    eventId,
    actorId,
    entityId: text(entity.id),
    evidence: eventId ? [`timeline:${eventId}`] : []
  })).filter(Boolean);
}

export function factLedgerEntries(world, { source, status } = {}) {
  return ensureFactLedger(world).filter((entry) => (!source || entry.source === source) && (!status || entry.status === status));
}
