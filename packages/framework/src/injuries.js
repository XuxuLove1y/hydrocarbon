import { appendTimelineEvent } from "./timeline.js";
import { normalizeVitals, applyInjuryHealthDamage } from "./vitals.js";

function text(value, fallback = "") {
  return String(value ?? fallback).trim();
}

function number(value, fallback = 0) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function idPart(value) {
  return text(value).replace(/\s+/g, "-").replace(/[^\w\u4e00-\u9fff-]/g, "") || "unknown";
}

export function normalizeInjury(raw = {}, { at = 0, actorId = "" } = {}) {
  const source = raw && typeof raw === "object" ? raw : {};
  const name = text(source.name || source.kind || "伤势");
  const bodyPart = text(source.bodyPart || source.part || "");
  const kind = text(source.kind || source.type || name);
  const severity = ["minor", "major", "severe"].includes(source.severity) ? source.severity : "minor";
  const startedAt = number(source.startedAt, number(at, 0));
  const rawHealingAt = source.healingAt !== undefined && source.healingAt !== null
    ? number(source.healingAt, 0)
    : (source.healingInMinutes !== undefined && source.healingInMinutes !== null ? number(at, 0) + number(source.healingInMinutes, 0) : 0);
  const healingAt = rawHealingAt > startedAt ? rawHealingAt : 0;
  return {
    id: text(source.id) || `injury-${idPart(actorId)}-${idPart(bodyPart)}-${idPart(kind)}`,
    actorId: text(source.actorId || actorId),
    name,
    kind,
    bodyPart,
    severity,
    status: source.status === "healed" || source.healed === true ? "healed" : "active",
    bleeding: source.bleeding === true,
    stabilized: source.stabilized === true,
    treated: source.treated === true,
    treatment: Array.isArray(source.treatment) ? source.treatment.map((item) => text(item)).filter(Boolean) : [],
    startedAt,
    lastBleedAt: number(source.lastBleedAt, startedAt),
    treatedAt: Number(source.treatedAt) > 0 ? number(source.treatedAt, 0) : null,
    healingAt,
    healedAt: Number(source.healedAt) > 0 ? number(source.healedAt, 0) : null,
    penalties: source.penalties && typeof source.penalties === "object" ? { ...source.penalties } : {},
    notes: text(source.notes)
  };
}

function sameInjury(a, b) {
  if (!a || !b) return false;
  if (a.id && b.id && a.id === b.id) return true;
  const actorMatch = !a.actorId || !b.actorId || a.actorId === b.actorId;
  if (!actorMatch) return false;
  if (a.bodyPart && b.bodyPart && a.bodyPart !== b.bodyPart) return false;
  return Boolean(a.name && b.name && a.name === b.name);
}

export function upsertInjury(world, raw, { at = world?.time ?? 0, actorId = "" } = {}) {
  world.injuries = Array.isArray(world.injuries) ? world.injuries : [];
  const incoming = normalizeInjury(raw, { at, actorId });
  if (incoming.treated && incoming.treatedAt == null) incoming.treatedAt = number(at, 0);
  const previous = world.injuries.find((item) => sameInjury(item, incoming)) || null;
  if (!previous) {
    world.injuries.push(incoming);
    const actor = (world.actors || []).find((item) => item.id === incoming.actorId);
    if (actor) {
      actor.vitals = normalizeVitals(actor.vitals);
      applyInjuryHealthDamage(world, actor, incoming, { at });
    }
    return { injury: incoming, created: true };
  }
  const merged = {
    ...previous,
    ...incoming,
    id: previous.id,
    actorId: incoming.actorId || previous.actorId,
    startedAt: previous.startedAt ?? incoming.startedAt,
    healingAt: Number(incoming.healingAt) > 0 ? incoming.healingAt : previous.healingAt,
    stabilized: incoming.stabilized || previous.stabilized === true,
    treated: incoming.treated || previous.treated === true,
    treatment: [...new Set([...(previous.treatment || []), ...(incoming.treatment || [])])],
    penalties: { ...(previous.penalties || {}), ...(incoming.penalties || {}) },
    status: incoming.status === "healed" ? "healed" : (previous.status === "healed" ? "healed" : incoming.status)
  };
  if (merged.treated && merged.treatedAt == null) merged.treatedAt = number(at, 0);
  if (previous.bleeding === true) merged.lastBleedAt = previous.lastBleedAt ?? incoming.lastBleedAt;
  else if (incoming.bleeding === true) merged.lastBleedAt = number(at, 0);
  const index = world.injuries.indexOf(previous);
  world.injuries[index] = merged;
  return { injury: merged, created: false };
}

export function advanceInjuries(world, now = world?.time ?? 0) {
  const healed = [];
  world.injuries = Array.isArray(world.injuries) ? world.injuries : [];
  for (const injury of world.injuries) {
    if (injury.status !== "active" || !(Number(injury.healingAt) > 0) || Number(now) < Number(injury.healingAt)) continue;
    injury.status = "healed";
    injury.healedAt = Number(now) || 0;
    healed.push(injury);
    try {
      const actor = (world.actors || []).find((item) => item.id === injury.actorId) || null;
      appendTimelineEvent(world, {
        id: `injury-healed-${injury.id}`,
        kind: "injury-healed",
        at: Number(now) || 0,
        place: actor?.location || "",
        participants: [injury.actorId].filter(Boolean),
        payload: { injuryId: injury.id, name: injury.name, bodyPart: injury.bodyPart }
      });
    } catch (_) {}
  }
  return healed;
}
