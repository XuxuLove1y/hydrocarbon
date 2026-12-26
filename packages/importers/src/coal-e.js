import { CHARACTER_STATE_SCHEMA, normalizeCharacterState } from "../../framework/src/character-state.js";
import { parseRelationText } from "./relations.js";

export const COAL_E_IMPORT_SCHEMA = "coal-e.import/1";
export const COAL_E_CONVERTER = { id: "coal-e-importer", version: "1.0.0" };

function object(value) {
  return value && typeof value === "object" && !Array.isArray(value) ? value : {};
}

function list(value) {
  if (Array.isArray(value)) return value.filter((item) => item != null);
  if (typeof value === "string" && value.trim()) return [value.trim()];
  return [];
}

function text(value) {
  return String(value ?? "").trim();
}

function hashName(value) {
  let hash = 2166136261;
  for (const char of String(value || "")) {
    hash ^= char.codePointAt(0);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(36);
}

function sourceList(raw) {
  if (Array.isArray(raw)) return raw.filter((entry) => entry && typeof entry === "object");
  return raw && typeof raw === "object" ? [raw] : [];
}

function sourceProvenance(source) {
  const entry = object(source);
  return {
    provider: text(entry.provider),
    bookId: text(entry.bookId),
    entryId: text(entry.entryId),
    title: text(entry.title),
    group: text(entry.group)
  };
}

function sourceLabel(source) {
  const row = sourceProvenance(source);
  const parts = [row.provider || "worldbook", row.bookId, row.entryId].filter(Boolean);
  return parts.join(":");
}

function factId(proposition, source) {
  return "fact-" + hashName(proposition + "\n" + sourceLabel(source));
}

function constraintId(label, index) {
  return "constraint-" + hashName(label + ":" + index);
}

function normalizeConstraintList(raw, sources) {
  return list(raw).map((entry, index) => {
    if (typeof entry === "string") {
      return {
        id: constraintId(entry, index),
        label: entry,
        active: true,
        source: "worldbook",
        provenance: sources.map(sourceProvenance)
      };
    }
    const row = object(entry);
    const label = text(row.label || row.description || row.reason || row.text);
    if (!label) return null;
    return {
      ...row,
      id: text(row.id || constraintId(label, index)),
      label,
      active: row.active !== false,
      source: text(row.source || "worldbook"),
      provenance: row.provenance || sources.map(sourceProvenance)
    };
  }).filter(Boolean);
}

function normalizeFacts(raw, sources, { defaultSource = "worldbook" } = {}) {
  return list(raw).map((entry, index) => {
    const row = typeof entry === "string" ? { proposition: entry } : object(entry);
    const proposition = text(row.proposition || row.text || row.name || row.content);
    if (!proposition) return null;
    return {
      id: text(row.id || factId(proposition, sources[0])),
      proposition,
      truth: ["true", "false", "rumor", "unknown"].includes(row.truth) ? row.truth : "unknown",
      source: text(row.source || defaultSource),
      learnedAt: Number(row.learnedAt) || 0,
      ...(row.confidence !== undefined ? { confidence: Number(row.confidence) || 0 } : {}),
      provenance: row.provenance || sources.map(sourceProvenance)
    };
  }).filter(Boolean);
}

function knownItems(raw, prefix, sources) {
  return list(raw).map((entry, index) => {
    const row = typeof entry === "string" ? { name: entry } : object(entry);
    const name = text(row.name || row.label || row.title || row.text || row.id);
    if (!name) return null;
    return {
      ...row,
      id: text(row.id || `${prefix}-${hashName(name)}-${index}`),
      name,
      known: true,
      source: text(row.source || "worldbook"),
      provenance: row.provenance || sources.map(sourceProvenance)
    };
  }).filter(Boolean);
}

function relationRows(entity) {
  if (Array.isArray(entity.relationEdges) && entity.relationEdges.length) return entity.relationEdges;
  return parseRelationText(list(entity.relations).join("\n"), { from: entity.name, source: entity.source });
}

function relationshipMap(entity, sources) {
  const relationships = {};
  for (const edge of relationRows(entity)) {
    const target = text(edge.to);
    if (!target) continue;
    const value = {
      type: text(edge.subtype || edge.category || "unspecified"),
      category: text(edge.category),
      label: text(edge.label || edge.subtype || edge.category),
      strength: Number(edge.strength) || 0,
      trust: Number(edge.trust) || 0,
      affection: Number(edge.affection) || 0,
      obligation: Number(edge.obligation) || 0,
      visibility: text(edge.visibility || "public"),
      source: "worldbook",
      provenance: sources.map(sourceProvenance)
    };
    if (!relationships[target]) relationships[target] = value;
    else if (Array.isArray(relationships[target].edges)) relationships[target].edges.push(value);
    else relationships[target] = { ...relationships[target], edges: [value] };
  }
  return relationships;
}

function inventoryItems(entity) {
  const counts = new Map();
  for (const raw of [...list(entity.inventory), ...list(entity.equipment), ...list(entity.possessions)]) {
    if (raw && typeof raw === "object") {
      const name = text(raw.name || raw.item || raw.label);
      if (!name) continue;
      counts.set(name, (counts.get(name) || 0) + (Number(raw.quantity ?? raw.count ?? 1) || 1));
    } else {
      const name = text(raw);
      if (name) counts.set(name, (counts.get(name) || 0) + 1);
    }
  }
  return [...counts.entries()].map(([name, count]) => ({
    id: "item-" + hashName(name),
    name,
    count,
    source: "worldbook"
  }));
}

function locationOf(entity, state) {
  const raw = entity.location ?? state.location ?? state.place ?? "";
  if (raw && typeof raw === "object") {
    return {
      placeId: text(raw.placeId || raw.id || raw.place || raw.name),
      placeName: text(raw.placeName || raw.name || raw.place || raw.location),
      ...(raw.subplace ? { subplace: text(raw.subplace) } : {}),
      ...(raw.zone ? { zone: text(raw.zone) } : {}),
      status: text(raw.status || (raw.placeId || raw.placeName || raw.name ? "at" : "unknown"))
    };
  }
  const name = text(raw);
  return {
    placeId: name,
    placeName: name,
    status: name ? "at" : "unknown"
  };
}

function softOf(entity) {
  const source = object(entity);
  const join = (...values) => values.map(text).filter(Boolean).join("\n\n");
  const line = (...values) => values.map(text).filter(Boolean).join(" ");
  return {
    personaSource: join(source.description, source.appearance, source.personality),
    personaContext: join(source.summary, source.background, source.motivation),
    persona: text(source.persona || source.personality),
    speechStyle: line(source.voice, source.mannerisms),
    values: list(source.values).map(String),
    goals: list(source.goals).map(String),
    fears: list(source.fears).map(String),
    currentMood: text(source.currentMood || source.mood),
    behaviorNotes: line(source.personality, source.conflicts, source.limitations, source.likes, source.dislikes),
    context: join(source.summary, source.background)
  };
}

/**
 * Build a Coal-E CharacterState seed directly from target drafts.
 * The old draft fields remain on the entity for the editor UI, but runtime and
 * commit consume this canonical characterState first.
 */
export function buildCoalECharacterState(entity, { generatedAt = new Date().toISOString() } = {}) {
  const raw = object(entity);
  const state = object(raw.state);
  const sources = sourceList(raw.source);
  const prior = object(raw.characterState);
  const constraintsSource = object(raw.constraints || state.constraints);
  const explicitConstraints = {
    must: normalizeConstraintList(constraintsSource.must || state.must || raw.must, sources),
    allow: normalizeConstraintList(constraintsSource.allow || constraintsSource.can || state.allow || state.can || raw.allow, sources),
    deny: normalizeConstraintList(constraintsSource.deny || constraintsSource.forbidden || state.deny || state.forbidden || raw.deny, sources),
    other: "ai-check"
  };
  const facts = normalizeFacts([...list(raw.knowledge), ...list(state.knowledge)], sources);
  const secretFacts = normalizeFacts(list(raw.secrets), sources, { defaultSource: "worldbook-secret" });
  const descriptors = {
    ...(text(raw.health || state.health) ? { health: text(raw.health || state.health) } : {}),
    ...(text(raw.sanity || state.sanity) ? { sanity: text(raw.sanity || state.sanity) } : {}),
    ...(text(raw.satiety || state.satiety) ? { satiety: text(raw.satiety || state.satiety) } : {})
  };
  const character = {
    ...prior,
    schemaVersion: CHARACTER_STATE_SCHEMA,
    id: text(raw.id || prior.id),
    name: text(raw.name || prior.name),
    kind: "npc",
    persistence: raw.persistence === "temporary" ? "temporary" : (prior.persistence || "persistent"),
    aliases: list(raw.aliases || prior.aliases).map(String),
    tags: list(raw.tags || prior.tags).map(String),
    identity: {
      ...object(prior.identity),
      role: text(raw.role || prior.identity?.role),
      ...(text(raw.occupation || prior.identity?.title) ? { title: text(raw.occupation || prior.identity?.title) } : {}),
      ...(text(raw.affiliation || prior.identity?.department || prior.identity?.faction) ? { department: text(raw.affiliation || prior.identity?.department), faction: text(raw.affiliation || prior.identity?.faction) } : {}),
      ...(text(raw.summary || prior.identity?.publicBio) ? { publicBio: text(raw.summary || prior.identity?.publicBio) } : {})
    },
    lifecycle: ["active", "exited", "dead", "sleeping"].includes(raw.lifecycle || prior.lifecycle) ? (raw.lifecycle || prior.lifecycle) : "active",
    location: locationOf(raw, state),
    constraints: explicitConstraints,
    knowledge: {
      ...object(prior.knowledge),
      facts: [...facts, ...secretFacts],
      entities: knownItems(raw.knowledgeEntities || state.knowledge?.entities || prior.knowledge?.entities, "knowledge-entity", sources),
      places: knownItems(raw.knowledgePlaces || state.knowledge?.places || prior.knowledge?.places, "knowledge-place", sources),
      items: knownItems(raw.knowledgeItems || state.knowledge?.items || prior.knowledge?.items, "knowledge-item", sources),
      events: knownItems(raw.knowledgeEvents || state.knowledge?.events || prior.knowledge?.events, "knowledge-event", sources)
    },
    social: {
      ...object(prior.social),
      faction: text(raw.affiliation || prior.social?.faction),
      reputation: object(prior.social?.reputation),
      relationships: relationshipMap(raw, sources)
    },
    inventory: {
      items: inventoryItems(raw),
      wallet: Number(prior.inventory?.wallet || raw.wallet || state.wallet || 0) || 0
    },
    soft: {
      ...object(prior.soft),
      ...softOf(raw)
    },
    body: {
      ...object(prior.body),
      ...(list(raw.conditions || state.conditions).length ? { conditions: list(raw.conditions || state.conditions).map(String) } : {})
    },
    mind: {
      ...object(prior.mind),
      ...(list(raw.mindConditions).length ? { conditions: list(raw.mindConditions).map(String) } : {})
    },
    status: {
      ...object(prior.status),
      ...(list(raw.statusConditions || raw.statusFlags).length ? { conditions: list(raw.statusConditions || raw.statusFlags).map(String) } : {})
    },
    attributes: object(raw.attributes || state.stats || state.attributes),
    resources: object(raw.resources || state.resources),
    meta: {
      ...object(prior.meta),
      source: "worldbook",
      import: {
        schemaVersion: COAL_E_IMPORT_SCHEMA,
        converter: COAL_E_CONVERTER,
        sources: sources.map(sourceProvenance),
        generatedAt
      }
    }
  };
  const actorLike = {
    id: character.id,
    name: character.name,
    kind: "npc",
    aliases: character.aliases,
    tags: character.tags,
    persistence: character.persistence,
    location: character.location.placeName || character.location.placeId,
    lifecycleState: character.lifecycle,
    stats: character.attributes,
    resources: character.resources,
    conditions: character.status.conditions,
    descriptors,
    character
  };
  const normalized = normalizeCharacterState(actorLike, { source: "worldbook" });
  normalized.meta = {
    ...normalized.meta,
    source: "worldbook",
    import: character.meta.import
  };
  return normalized;
}

export function buildCoalECharacterStates(entities, options = {}) {
  const characterStates = {};
  for (const entity of Array.isArray(entities) ? entities : []) {
    if (!entity || entity.kind !== "character" || !entity.id) continue;
    const state = buildCoalECharacterState(entity, options);
    entity.characterState = state;
    characterStates[entity.id] = state;
  }
  return characterStates;
}

export function validateCoalECharacterState(state) {
  const errors = [];
  const value = object(state);
  if (value.schemaVersion !== CHARACTER_STATE_SCHEMA) errors.push("characterState schemaVersion must be 1");
  if (!text(value.id)) errors.push("characterState id is required");
  if (!text(value.name)) errors.push("characterState name is required");
  for (const key of ["identity", "location", "body", "mind", "status", "attributes", "resources", "constraints", "knowledge", "social", "inventory", "soft", "meta"]) {
    if (!value[key] || typeof value[key] !== "object" || Array.isArray(value[key])) errors.push("characterState." + key + " must be an object");
  }
  if (!Array.isArray(value.constraints?.must) || !Array.isArray(value.constraints?.allow) || !Array.isArray(value.constraints?.deny)) {
    errors.push("characterState.constraints must contain must/allow/deny arrays");
  }
  if (!Array.isArray(value.knowledge?.facts)) errors.push("characterState.knowledge.facts must be an array");
  if (!Array.isArray(value.inventory?.items)) errors.push("characterState.inventory.items must be an array");
  return { ok: errors.length === 0, errors };
}
