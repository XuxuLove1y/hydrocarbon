import { normalizeCharacterState } from "./character-state.js";

export const INSTANCE_PACK_SCHEMA = 1;

function text(value, fallback = "") {
  return String(value ?? fallback).trim();
}

function object(value, fallback = {}) {
  return value && typeof value === "object" && !Array.isArray(value) ? value : fallback;
}

function list(value) {
  if (Array.isArray(value)) return value.filter((item) => item != null).map((item) => typeof item === "string" ? item : item);
  if (typeof value === "string" && value.trim()) return [value.trim()];
  return [];
}

function clone(value, fallback = null) {
  if (value === undefined || value === null) return fallback;
  try { return JSON.parse(JSON.stringify(value)); } catch (_) { return fallback; }
}

function inventoryCounts(raw) {
  if (!raw) return {};
  if (!Array.isArray(raw)) return { ...raw };
  const counts = {};
  for (const item of raw) {
    const name = text(item?.name || item?.item || item?.label);
    if (!name) continue;
    counts[name] = (counts[name] || 0) + (Number(item.quantity ?? item.count ?? 1) || 1);
  }
  return counts;
}

function factList(raw, { source = "worldbook", defaultTruth = "unknown" } = {}) {
  return list(raw).map((entry, index) => {
    if (typeof entry === "string") {
      return { id: `seed-${source}-${index + 1}`, proposition: entry, truth: defaultTruth, source, learnedAt: 0 };
    }
    const proposition = text(entry?.proposition || entry?.text || entry?.name || entry?.content);
    if (!proposition) return null;
    return {
      id: text(entry?.id || `seed-${source}-${index + 1}`),
      proposition,
      truth: ["true", "false", "rumor", "unknown"].includes(entry?.truth) ? entry.truth : defaultTruth,
      source: text(entry?.source || source),
      learnedAt: Number(entry?.learnedAt) || 0,
      ...(entry?.confidence !== undefined ? { confidence: Number(entry.confidence) || 0 } : {})
    };
  }).filter(Boolean);
}

function mergeFacts(...groups) {
  const byKey = new Map();
  for (const facts of groups) {
    for (const fact of facts) {
      const key = `${fact.id}|${fact.proposition}`;
      if (!byKey.has(key)) byKey.set(key, fact);
    }
  }
  return [...byKey.values()];
}

export function extractCharacterSchedule(entity) {
  const source = object(entity);
  const state = object(source.state);
  return list(state.schedule || source.schedule).map((entry) => {
    if (typeof entry === "string") return { time: entry, title: "", note: "" };
    return {
      id: text(entry?.id),
      time: text(entry?.time || entry?.at),
      title: text(entry?.title || entry?.label),
      note: text(entry?.note || entry?.description),
      ...(entry?.obligation !== undefined ? { obligation: entry.obligation === true } : {}),
      ...(entry?.dueAt ? { dueAt: text(entry.dueAt) } : {})
    };
  });
}

/**
 * Convert worldbook / character-card material into the engine's generic hard state seed.
 * Constraints are never invented here: they are taken only from explicit source fields.
 */
export function buildCharacterStateSeed(entity) {
  const source = object(entity);
  const prior = object(source.characterState);
  const state = object(source.state);
  const identity = {
    ...object(prior.identity),
    role: text(prior.identity?.role || source.role),
    ...(prior.identity?.title || source.occupation ? { title: text(prior.identity?.title || source.occupation) } : {}),
    ...(prior.identity?.department || source.affiliation ? { department: text(prior.identity?.department || source.affiliation) } : {}),
    ...(prior.identity?.faction || source.affiliation ? { faction: text(prior.identity?.faction || source.affiliation) } : {}),
    ...(prior.identity?.publicBio || source.summary ? { publicBio: text(prior.identity?.publicBio || source.summary) } : {})
  };
  const explicitConstraints = object(prior.constraints || source.constraints || state.constraints);
  const constraints = {
    must: list(explicitConstraints.must || state.must),
    allow: list(explicitConstraints.allow || explicitConstraints.can || state.allow || state.can),
    deny: list(explicitConstraints.deny || explicitConstraints.forbidden || state.deny || state.forbidden),
    other: "ai-check"
  };
  const knownFacts = mergeFacts(
    factList(prior.knowledge?.facts),
    factList(source.knowledge),
    factList(state.knowledge),
    factList(source.secrets, { source: "worldbook-secret" })
  );
  const soft = {
    ...object(prior.soft),
    personaSource: text(prior.soft?.personaSource || source.description || source.personality),
    personaContext: text(prior.soft?.personaContext || [source.summary, source.background, source.motivation].filter(Boolean).join("\n\n")),
    persona: text(prior.soft?.persona),
    speechStyle: text(prior.soft?.speechStyle || [source.voice, source.mannerisms].filter(Boolean).join(" ")),
    values: list(prior.soft?.values || source.values),
    goals: list(prior.soft?.goals || source.goals),
    fears: list(prior.soft?.fears || source.fears),
    currentMood: text(prior.soft?.currentMood || source.currentMood),
    behaviorNotes: text(prior.soft?.behaviorNotes || [source.personality, source.conflicts, source.limitations, source.likes, source.dislikes].filter(Boolean).join(" ")),
    context: text(prior.soft?.context || source.summary || source.background)
  };
  const raw = {
    ...prior,
    id: text(source.id || prior.id),
    name: text(source.name || prior.name),
    kind: prior.kind || "npc",
    persistence: prior.persistence || source.persistence || "persistent",
    aliases: list(source.aliases || prior.aliases),
    tags: list(source.tags || prior.tags),
    identity,
    location: {
      placeId: text(prior.location?.placeId || state.location || source.location),
      placeName: text(prior.location?.placeName || state.location || source.location),
      ...(prior.location?.subplace ? { subplace: prior.location.subplace } : {}),
      ...(prior.location?.zone ? { zone: prior.location.zone } : {}),
      status: prior.location?.status || (state.location || source.location ? "at" : "unknown")
    },
    constraints,
    knowledge: {
      ...(prior.knowledge && typeof prior.knowledge === "object" ? prior.knowledge : {}),
      facts: knownFacts,
      entities: list(prior.knowledge?.entities || source.knowledgeEntities),
      places: list(prior.knowledge?.places || source.knowledgePlaces),
      items: list(prior.knowledge?.items || source.knowledgeItems),
      events: list(prior.knowledge?.events || state.events).map((entry) => typeof entry === "string" ? { eventId: entry, text: entry, known: true } : { ...entry, known: true })
    },
    soft
  };
  const actorLike = {
    id: raw.id,
    name: raw.name,
    kind: raw.kind,
    aliases: raw.aliases,
    tags: raw.tags,
    location: raw.location.placeName || raw.location.placeId,
    stats: object(state.stats || source.stats),
    resources: object(state.resources || source.resources),
    conditions: list(state.conditions || source.conditions).map(String),
    inventory: inventoryCounts(source.inventory || state.inventory),
    descriptors: {
      ...(text(state.health || source.health) ? { health: text(state.health || source.health) } : {}),
      ...(text(state.sanity || source.sanity) ? { sanity: text(state.sanity || source.sanity) } : {}),
      ...(text(state.satiety || source.satiety) ? { satiety: text(state.satiety || source.satiety) } : {})
    },
    character: raw
  };
  return normalizeCharacterState(actorLike, {});
}

export function characterSourceFromEntity(entity) {
  const source = object(entity);
  return {
    id: text(source.id),
    name: text(source.name),
    aliases: list(source.aliases),
    tags: list(source.tags),
    role: text(source.role),
    occupation: text(source.occupation),
    affiliation: text(source.affiliation),
    summary: text(source.summary),
    description: text(source.description),
    appearance: text(source.appearance),
    personality: text(source.personality),
    background: text(source.background),
    motivation: text(source.motivation),
    goals: text(source.goals),
    fears: text(source.fears),
    desires: text(source.desires),
    secrets: text(source.secrets),
    voice: text(source.voice),
    mannerisms: text(source.mannerisms),
    values: text(source.values),
    conflicts: text(source.conflicts),
    limitations: text(source.limitations),
    likes: text(source.likes),
    dislikes: text(source.dislikes),
    state: clone(source.state, {}),
    inventory: clone(source.inventory, []),
    schedule: extractCharacterSchedule(source),
    characterState: buildCharacterStateSeed(source)
  };
}

export function normalizeInstancePack(input = {}) {
  const source = object(input);
  const characters = list(source.characters).map((entry) => {
    if (typeof entry === "string") return { id: entry, name: entry };
    return { ...entry, id: text(entry.id), name: text(entry.name || entry.id) };
  });
  const characterStates = { ...(object(source.characterStates)) };
  for (const character of characters) {
    if (character.characterState && !characterStates[character.id]) characterStates[character.id] = character.characterState;
  }
  return {
    schemaVersion: INSTANCE_PACK_SCHEMA,
    id: text(source.id),
    name: text(source.name),
    description: text(source.description),
    worldbooks: clone(list(source.worldbooks), []),
    characters,
    characterStates,
    items: clone(list(source.items), []),
    visualAssets: clone(object(source.visualAssets), {}),
    schedules: clone(list(source.schedules), []),
    constraints: clone(object(source.constraints), {}),
    initialKnowledge: clone(object(source.initialKnowledge), {}),
    scenario: source.scenario && typeof source.scenario === "object" ? clone(source.scenario, null) : null,
    meta: clone(object(source.meta), {})
  };
}

export function validateInstancePack(input) {
  const pack = normalizeInstancePack(input);
  const errors = [];
  if (!pack.id) errors.push("instance pack id is required");
  if (!pack.name) errors.push("instance pack name is required");
  if (!Array.isArray(pack.characters) || !pack.characters.length) errors.push("at least one character is required");
  if (!Array.isArray(pack.worldbooks)) errors.push("worldbooks must be an array");
  const ids = new Set();
  for (const character of pack.characters) {
    if (!character.id) errors.push("character id is required");
    if (!character.name) errors.push(`character ${character.id || "?"} name is required`);
    if (character.id && ids.has(character.id)) errors.push(`duplicate character id: ${character.id}`);
    if (character.id) ids.add(character.id);
  }
  return { ok: errors.length === 0, errors, pack };
}

export function instancePackFromBootstrap(input = {}) {
  const source = object(input);
  const characterSources = list(source.characterSources);
  const entities = list(source.entities);
  const characters = characterSources.length
    ? characterSources.map((entry) => ({ ...entry, schedule: entry.schedule || extractCharacterSchedule(entry), characterState: entry.characterState || buildCharacterStateSeed(entry) }))
    : entities.filter((entry) => entry.kind === "character").map(characterSourceFromEntity);
  return normalizeInstancePack({
    id: text(source.bundle?.id || source.library?.id),
    name: text(source.library?.name || source.bundle?.name || "Instance"),
    worldbooks: source.worldbooks || [],
    characters,
    characterStates: Object.fromEntries(characters.map((character) => [character.id, character.characterState])),
    items: entities.filter((entry) => ["item", "weapon", "ability"].includes(entry.kind)),
    visualAssets: source.visualAssets || {},
    schedules: characters.filter((character) => character.schedule?.length).map((character) => ({ characterId: character.id, entries: character.schedule })),
    constraints: Object.fromEntries(characters.map((character) => [character.id, character.characterState?.constraints || { must: [], allow: [], deny: [], other: "ai-check" }])),
    initialKnowledge: Object.fromEntries(characters.map((character) => [character.id, character.characterState?.knowledge || null])),
    scenario: source.scenario || null,
    meta: { generatedBy: "preprocess", library: source.library || null, bundle: source.bundle || null }
  });
}

function normalizeConstraintList(value, prefix) {
  return list(value).filter((entry) => entry && typeof entry === "object").map((entry, index) => ({
    ...entry,
    id: text(entry.id || `${prefix}-${index + 1}`),
    label: text(entry.label || entry.description || entry.reason || "约束"),
    active: entry.active !== false,
    source: entry.source || "ai-extracted"
  }));
}

export function mergeCharacterConstraints(existing, extracted) {
  const merge = (current, incoming) => {
    const rows = [...list(current)];
    const seen = new Set(rows.map((entry) => `${text(entry.id)}|${text(entry.label)}|${text(entry.action)}|${text(entry.target)}`));
    for (const entry of list(incoming)) {
      const key = `${text(entry.id)}|${text(entry.label)}|${text(entry.action)}|${text(entry.target)}`;
      if (seen.has(key)) continue;
      rows.push(entry);
      seen.add(key);
    }
    return rows;
  };
  const base = object(existing);
  const extra = object(extracted);
  return {
    must: merge(base.must, normalizeConstraintList(extra.must, "ai-must")),
    allow: merge(base.allow, normalizeConstraintList(extra.allow, "ai-allow")),
    deny: merge(base.deny, normalizeConstraintList(extra.deny, "ai-deny")),
    other: "ai-check"
  };
}
