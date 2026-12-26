import { locationsShareScene } from "./location.js";

function text(value, fallback = "") {
  return String(value ?? fallback).trim();
}

function list(value) {
  return Array.isArray(value) ? value : [];
}

function finite(value, fallback = 0) {
  const number = Number(value);
  return Number.isFinite(number) ? number : fallback;
}

function queryTokens(query) {
  const raw = text(query).toLowerCase();
  const grams = new Set();
  for (const run of raw.match(/[\u3400-\u9fff]+/g) || []) {
    const chars = [...run];
    for (let index = 0; index < chars.length - 1; index += 1) grams.add(chars[index] + chars[index + 1]);
    if (chars.length === 1) grams.add(chars[0]);
  }
  for (const word of raw.match(/[a-z0-9_:-]{2,}/g) || []) grams.add(word);
  return { raw, grams: [...grams] };
}

function relevance(value, query) {
  const haystack = text(value).toLowerCase();
  if (!haystack) return 0;
  if (!query.raw) return 0;
  if (haystack === query.raw) return 100;
  if (query.raw.length >= 2 && haystack.includes(query.raw)) return 40;
  let score = 0;
  for (const gram of query.grams) {
    if (gram && haystack.includes(gram.toLowerCase())) score += 2;
  }
  return score;
}

function rank(items, { getText, getTime, query, max }) {
  const tokens = queryTokens(query);
  const scored = list(items).map((item, index) => ({
    item,
    index,
    score: relevance(getText(item), tokens),
    time: finite(getTime?.(item), 0)
  }));
  scored.sort((a, b) => (b.score - a.score) || (b.time - a.time) || (a.index - b.index));
  const selected = scored.slice(0, Math.max(0, max));
  return { selected: selected.map((entry) => entry.item), total: scored.length, omitted: Math.max(0, scored.length - selected.length), scored };
}

function compactFact(fact) {
  return {
    id: text(fact?.id),
    proposition: text(fact?.proposition || fact?.text),
    truth: ["true", "false", "rumor", "unknown"].includes(fact?.truth) ? fact.truth : "unknown",
    learnedAt: finite(fact?.learnedAt ?? fact?.at, 0)
  };
}

function compactEvent(event) {
  return {
    eventId: text(event?.eventId || event?.id),
    text: text(event?.text || event?.payload?.label || event?.kind),
    at: finite(event?.at, 0)
  };
}

function compactEntity(entity) {
  return { id: text(entity?.id), name: text(entity?.name || entity?.id), kind: text(entity?.kind) };
}

function compactPlace(place) {
  return { id: text(place?.id), name: text(place?.name || place?.id) };
}

export function compactKnowledgeForPrompt(knowledge, { query = "", maxFacts = 40, maxEvents = 24, maxEntities = 20, maxPlaces = 20, maxItems = 20 } = {}) {
  const source = knowledge && typeof knowledge === "object" ? knowledge : {};
  const factRank = rank(source.facts, { getText: (fact) => `${fact?.proposition || fact?.text || ""} ${fact?.id || ""}`, getTime: (fact) => fact?.learnedAt ?? fact?.at, query, max: maxFacts });
  const eventRank = rank(source.events, { getText: (event) => `${event?.text || event?.payload?.label || event?.kind || ""} ${event?.eventId || event?.id || ""}`, getTime: (event) => event?.at, query, max: maxEvents });
  const entityRank = rank(source.entities, { getText: (entity) => `${entity?.name || ""} ${entity?.id || ""}`, getTime: (entity) => entity?.learnedAt ?? entity?.at, query, max: maxEntities });
  const placeRank = rank(source.places, { getText: (place) => `${place?.name || ""} ${place?.id || ""}`, getTime: (place) => place?.learnedAt ?? place?.at, query, max: maxPlaces });
  const itemRank = rank(source.items, { getText: (item) => `${item?.name || ""} ${item?.id || ""}`, getTime: (item) => item?.learnedAt ?? item?.at, query, max: maxItems });
  const facts = factRank.selected.map(compactFact);
  const events = eventRank.selected.map(compactEvent);
  const entities = entityRank.selected.map(compactEntity);
  const places = placeRank.selected.map(compactPlace);
  const items = itemRank.selected.map(compactEntity);
  return {
    facts,
    events,
    entities,
    places,
    items,
    compression: {
      totalFacts: factRank.total,
      totalEvents: eventRank.total,
      totalEntities: entityRank.total,
      totalPlaces: placeRank.total,
      totalItems: itemRank.total,
      omittedFacts: factRank.omitted,
      omittedEvents: eventRank.omitted,
      omittedEntities: entityRank.omitted,
      omittedPlaces: placeRank.omitted,
      omittedItems: itemRank.omitted
    }
  };
}

export function compactCharacterForPrompt(character, options = {}) {
  if (!character || typeof character !== "object") return character;
  return {
    ...character,
    knowledge: compactKnowledgeForPrompt(character.knowledge, options)
  };
}

export function compactActorForPrompt(actor, options = {}) {
  if (!actor || typeof actor !== "object") return actor;
  return {
    ...actor,
    ...(actor.character ? { character: compactCharacterForPrompt(actor.character, options) } : {})
  };
}

export function compactPublicActorForPrompt(actor, { full = false, query = "" } = {}) {
  if (!actor || typeof actor !== "object") return actor;
  const { character, soft, knowledge, constraints, ...rest } = actor;
  const hardConstraints = character?.constraints || constraints;
  if (full) {
    return hardConstraints && typeof hardConstraints === "object" ? { ...rest, constraints: hardConstraints } : rest;
  }
  return {
    id: actor.id,
    name: actor.name,
    kind: actor.kind,
    location: actor.location,
    tags: list(actor.tags),
    lifecycleState: actor.lifecycleState || "alive",
    ...(hardConstraints && typeof hardConstraints === "object" ? { constraints: hardConstraints } : {}),
    ...(list(actor.conditions).length ? { conditions: list(actor.conditions) } : {})
  };
}

export function compactWorldActorsForPrompt(world, actor, { query = "" } = {}) {
  const focusLocation = text(actor?.location);
  return list(world?.actors).map((item) => {
    const nearby = Boolean(focusLocation && item?.location && locationsShareScene(focusLocation, item.location));
    return compactPublicActorForPrompt(item, { full: nearby, query });
  });
}

export function compactNarrationStateForPrompt(state, { focusActorId = "", focusLocation = "", maxActors = 24, maxObjects = 32 } = {}) {
  if (!state || typeof state !== "object") return state;
  const actors = list(state.actors);
  const relevantActors = actors.filter((actor) => actor?.id === focusActorId || (focusLocation && actor?.location && locationsShareScene(focusLocation, actor.location)));
  const otherActors = actors.filter((actor) => !relevantActors.includes(actor));
  const pickedActors = [...relevantActors, ...otherActors].slice(0, maxActors);
  const objectInstances = Object.values(state.objectInstances || {});
  const inFocus = objectInstances.filter((item) => focusLocation && item?.location && locationsShareScene(focusLocation, item.location));
  const otherObjects = objectInstances.filter((item) => !inFocus.includes(item));
  const pickedObjects = [...inFocus, ...otherObjects].slice(0, maxObjects);
  return {
    ...state,
    actors: pickedActors,
    objectInstances: Object.fromEntries(pickedObjects.map((item) => [item.id, item])),
    compression: {
      totalActors: actors.length,
      shownActors: pickedActors.length,
      totalObjectInstances: objectInstances.length,
      shownObjectInstances: pickedObjects.length
    }
  };
}
