import { locationsShareScene } from "./location.js";
import { recordCharacterEvent, recordCharacterFact, syncCharacterState } from "./character-state.js";

function text(value, fallback = "") {
  return String(value ?? fallback).trim();
}

function list(value) {
  return Array.isArray(value) ? value : [];
}

export function ensureActorKnowledge(world) {
  if (!world || typeof world !== "object") return {};
  if (!world.actorKnowledge || typeof world.actorKnowledge !== "object") world.actorKnowledge = {};
  for (const actor of Array.isArray(world.actors) ? world.actors : []) {
    if (!actor?.id) continue;
    if (!world.actorKnowledge[actor.id]) world.actorKnowledge[actor.id] = { eventIds: [], factIds: [], updatedAt: 0 };
    if (!Array.isArray(world.actorKnowledge[actor.id].eventIds)) world.actorKnowledge[actor.id].eventIds = [];
    if (!Array.isArray(world.actorKnowledge[actor.id].factIds)) world.actorKnowledge[actor.id].factIds = [];
  }
  return world.actorKnowledge;
}

export function perceivesEvent(world, actor, event) {
  if (!actor || !event) return false;
  const actorId = text(actor.id);
  const visibility = Array.isArray(event.visibility) ? event.visibility.map((item) => text(item)).filter(Boolean) : [];
  if ((event.participants || []).includes(actorId)) return true;
  if (visibility.includes(actorId)) return true;
  if (visibility.includes("public") && event.place && actor.location) return locationsShareScene(actor.location, event.place);
  if (visibility.length > 0) return false;
  if (event.place && actor.location) return locationsShareScene(actor.location, event.place);
  return false;
}

export function recordPerception(world, event) {
  if (!world || !event?.id) return [];
  const perceivedBy = [];
  for (const actor of Array.isArray(world.actors) ? world.actors : []) {
    if (!actor?.id || actor.lifecycleState === "dead") continue;
    if (!perceivesEvent(world, actor, event)) continue;
    perceivedBy.push(actor.id);
  }
  const existing = Array.isArray(event.observedBy) ? event.observedBy.map((id) => text(id)).filter(Boolean) : [];
  event.observedBy = [...new Set([...existing, ...perceivedBy])];
  return perceivedBy;
}

function factTruth(fact) {
  const status = text(fact?.status).toLowerCase();
  if (["established", "true", "verified"].includes(status)) return "true";
  if (["reported", "rumor"].includes(status)) return "rumor";
  return "unknown";
}

function factEventId(fact) {
  const direct = text(fact?.eventId);
  if (direct) return direct;
  for (const evidence of Array.isArray(fact?.evidence) ? fact.evidence : []) {
    const value = text(evidence);
    if (value.startsWith("timeline:")) return value.slice("timeline:".length);
    if (value.startsWith("event:")) return value.slice("event:".length);
  }
  return "";
}

function eventIsVisibleToActor(event, actorId, legacyEventIds) {
  if (!event?.id) return false;
  const observedBy = Array.isArray(event.observedBy) ? event.observedBy.map((id) => text(id)) : null;
  if (observedBy && observedBy.length) return observedBy.includes(actorId);
  if (legacyEventIds.has(text(event.id))) return true;
  const participants = Array.isArray(event.participants) ? event.participants.map((id) => text(id)) : [];
  const visibility = Array.isArray(event.visibility) ? event.visibility.map((id) => text(id)) : [];
  return participants.includes(actorId) || visibility.includes(actorId);
}

export function canKnowEvent(world, actorId, eventOrId) {
  const actor = (Array.isArray(world?.actors) ? world.actors : []).find((item) => item?.id === actorId) || null;
  const event = typeof eventOrId === "string"
    ? (Array.isArray(world?.timeline) ? world.timeline : []).find((item) => item?.id === eventOrId) || null
    : eventOrId;
  if (!actor || !event) return false;
  if (event.status === "scheduled" || event.status === "cancelled") return false;
  if (Number(event.at ?? event.startAt) > Number(world.time ?? 0)) return false;
  const legacy = new Set((world?.actorKnowledge?.[actorId]?.eventIds || []).map((id) => text(id)));
  return eventIsVisibleToActor(event, actor.id, legacy);
}

export function materializeActorKnowledge(world, actorId, { at = world?.time ?? 0 } = {}) {
  if (!world || !actorId) return null;
  const actor = (Array.isArray(world.actors) ? world.actors : []).find((item) => item?.id === actorId) || null;
  if (!actor) return null;
  const knowledge = ensureActorKnowledge(world);
  const entry = knowledge[actorId] || { eventIds: [], factIds: [], updatedAt: 0 };
  const knownEventIds = new Set((entry.eventIds || []).map((id) => text(id)));
  const legacyEventIds = new Set(knownEventIds);
  const timeline = Array.isArray(world.timeline) ? world.timeline : [];
  let changed = false;
  for (const event of timeline) {
    if (!event?.id || event.status === "scheduled" || event.status === "cancelled") continue;
    if (Number(event.at ?? event.startAt ?? 0) > Number(at)) continue;
    if (!eventIsVisibleToActor(event, actorId, legacyEventIds)) continue;
    if (!knownEventIds.has(text(event.id))) {
      knownEventIds.add(text(event.id));
      entry.eventIds.push(event.id);
      changed = true;
    }
    if (!actor.character) continue;
    const known = (actor.character.knowledge?.events || []).some((item) => text(item.eventId || item.id) === text(event.id));
    if (!known) recordCharacterEvent(actor.character, event, { source: "saw" });
  }
  const knownFactIds = new Set((entry.factIds || []).map((id) => text(id)));
  for (const fact of Array.isArray(world.factLedger) ? world.factLedger : []) {
    if (!fact?.id) continue;
    if (Number(fact.at ?? 0) > Number(at)) continue;
    const status = text(fact.status).toLowerCase();
    if (["rejected", "not-established"].includes(status)) continue;
    const factEvent = factEventId(fact);
    const sourceSelf = text(fact.actorId) === actorId;
    const eventKnown = factEvent && knownEventIds.has(factEvent);
    if (!sourceSelf && !eventKnown) continue;
    if (!knownFactIds.has(text(fact.id))) {
      knownFactIds.add(text(fact.id));
      entry.factIds.push(fact.id);
      changed = true;
    }
    if (actor.character) {
      recordCharacterFact(actor.character, {
        id: fact.id,
        proposition: fact.text,
        truth: factTruth(fact),
        source: fact.source || (eventKnown ? "saw" : "self"),
        learnedAt: Number(fact.at ?? at) || 0,
        status: fact.status || "unknown",
        eventId: factEvent || "",
        evidence: fact.evidence || []
      });
    }
  }
  entry.updatedAt = Math.max(Number(entry.updatedAt) || 0, Number(at) || 0);
  entry.eventIds = [...knownEventIds];
  entry.factIds = [...knownFactIds];
  knowledge[actorId] = entry;
  if (!actor.character && (changed || !entry.updatedAt)) {
    syncCharacterState(actor, { world });
  }
  return entry;
}

export function knowsFact(world, actorId, factOrId, { at = world?.time ?? 0 } = {}) {
  const actor = (Array.isArray(world?.actors) ? world.actors : []).find((item) => item?.id === actorId) || null;
  const fact = typeof factOrId === "string"
    ? (Array.isArray(world?.factLedger) ? world.factLedger : []).find((item) => item?.id === factOrId) || null
    : factOrId;
  if (!actor || !fact?.id) return false;
  if (Number(fact.at ?? 0) > Number(at)) return false;
  if (["rejected", "not-established"].includes(text(fact.status).toLowerCase())) return false;
  if (text(fact.actorId) === actorId) return true;
  if ((world?.actorKnowledge?.[actorId]?.factIds || []).some((id) => text(id) === text(fact.id))) return true;
  if (list(actor.character?.knowledge?.facts).some((entry) => text(entry.id) === text(fact.id))) return true;
  const eventId = factEventId(fact);
  return Boolean(eventId && canKnowEvent(world, actorId, eventId));
}

export function canKnowFact(world, actorId, factOrId) {
  const fact = typeof factOrId === "string"
    ? (Array.isArray(world?.factLedger) ? world.factLedger : []).find((item) => item?.id === factOrId) || null
    : factOrId;
  if (!fact?.id) return false;
  materializeActorKnowledge(world, actorId);
  return Boolean((world?.actorKnowledge?.[actorId]?.factIds || []).map((id) => text(id)).includes(text(fact.id)));
}

export function knownEvents(world, actorId) {
  materializeActorKnowledge(world, actorId);
  const knowledge = ensureActorKnowledge(world);
  const ids = new Set(knowledge[actorId]?.eventIds || []);
  return (Array.isArray(world?.timeline) ? world.timeline : []).filter((event) => ids.has(event.id));
}
