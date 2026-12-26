import { evaluateCondition } from "./conditions.js";
import { locationsShareScene } from "./location.js";

export const CHARACTER_STATE_SCHEMA = 1;

const BAND_CONFIG = {
  health: {
    bars: ["good", "minor", "serious", "critical"],
    labels: { good: "健康", minor: "轻伤", serious: "重伤", critical: "濒危" },
    thresholds: [80, 50, 20, 0],
    defaultBand: "good"
  },
  sanity: {
    bars: ["stable", "strained", "unstable", "broken"],
    labels: { stable: "稳定", strained: "紧张", unstable: "不稳", broken: "崩溃" },
    thresholds: [70, 40, 15, 0],
    defaultBand: "stable"
  },
  satiety: {
    bars: ["full", "normal", "hungry", "starving"],
    labels: { full: "饱足", normal: "正常", hungry: "饥饿", starving: "严重饥饿" },
    thresholds: [80, 50, 20, 0],
    defaultBand: "normal"
  }
};

const LABEL_TO_BAND = {
  health: {
    健康: "good", 良好: "good", 完好: "good",
    轻伤: "minor", 受伤: "minor", 不适: "minor",
    重伤: "serious", 严重受伤: "serious",
    濒危: "critical", 濒死: "critical", 危急: "critical"
  },
  sanity: {
    稳定: "stable", 正常: "stable", 良好: "stable",
    紧张: "strained", 焦虑: "strained", 不安: "strained",
    不稳: "unstable", 不稳定: "unstable", 恍惚: "unstable",
    崩溃: "broken", 失常: "broken", 精神崩溃: "broken"
  },
  satiety: {
    饱足: "full", 吃饱: "full", 很饱: "full",
    正常: "normal", 还行: "normal", "吃过热汤面，胃里暖": "normal",
    饥饿: "hungry", 饿: "hungry", 空腹: "hungry",
    严重饥饿: "starving", 濒饿: "starving", 饿坏了: "starving"
  }
};

function text(value, fallback = "") {
  return String(value ?? fallback).trim();
}

function clone(value, fallback = null) {
  if (value === undefined || value === null) return fallback;
  try { return JSON.parse(JSON.stringify(value)); } catch (_) { return fallback; }
}

function array(value) {
  return Array.isArray(value) ? value : [];
}

export function characterBandLabel(kind, band) {
  return BAND_CONFIG[kind]?.labels?.[band] || "";
}

export function characterBandFromNumeric(kind, numeric) {
  const config = BAND_CONFIG[kind];
  if (!config || !Number.isFinite(Number(numeric))) return null;
  const value = Number(numeric);
  const thresholds = config.thresholds;
  for (let index = 0; index < config.bars.length; index += 1) {
    if (value >= thresholds[index]) return config.bars[index];
  }
  return config.bars[config.bars.length - 1];
}

export function characterBandFromLabel(kind, label) {
  const value = text(label);
  if (!value) return null;
  if (LABEL_TO_BAND[kind]?.[value]) return LABEL_TO_BAND[kind][value];
  const config = BAND_CONFIG[kind];
  if (!config) return null;
  const match = Object.entries(config.labels).find(([, candidate]) => value === candidate || value.includes(candidate));
  return match ? match[0] : null;
}

function normalizeLabelBlock(kind, raw, fallbackLabel, numericValue, fallbackSource = "source-text") {
  const source = raw && typeof raw === "object" ? raw : {};
  const existingLabel = text(source.label || fallbackLabel);
  const existingBand = text(source.band) || characterBandFromLabel(kind, existingLabel) || BAND_CONFIG[kind].defaultBand;
  if (numericValue !== undefined && numericValue !== null && Number.isFinite(Number(numericValue))) {
    const band = characterBandFromNumeric(kind, numericValue) || existingBand;
    return {
      label: characterBandLabel(kind, band) || existingLabel || BAND_CONFIG[kind].labels[BAND_CONFIG[kind].defaultBand],
      band,
      numeric: Number(numericValue),
      labelSource: "derived"
    };
  }
  const label = existingLabel || BAND_CONFIG[kind].labels[existingBand] || "";
  return {
    label,
    band: existingBand,
    ...(source.numeric !== undefined ? { numeric: Number(source.numeric) } : {}),
    labelSource: source.labelSource || (existingLabel ? fallbackSource : "ai-context")
  };
}

function normalizedConstraints(raw) {
  const source = raw && typeof raw === "object" ? raw : {};
  const normalizeList = (value) => array(value).filter((entry) => entry && typeof entry === "object").map((entry) => ({
    ...clone(entry, {}),
    active: entry.active !== false
  }));
  return {
    must: normalizeList(source.must),
    allow: normalizeList(source.allow || source.can),
    deny: normalizeList(source.deny || source.forbidden),
    other: "ai-check"
  };
}

function normalizeKnowledge(actor, world, context) {
  const raw = actor?.character?.knowledge && typeof actor.character.knowledge === "object" ? actor.character.knowledge : {};
  const existingEvents = array(raw.events).filter(Boolean).map((entry) => ({
    ...clone(entry, {}),
    known: true
  }));
  const eventIds = new Set(existingEvents.map((entry) => text(entry.eventId || entry.id)));
  const actorKnowledge = world?.actorKnowledge?.[actor?.id] || {};
  for (const eventId of array(actorKnowledge.eventIds)) {
    if (eventIds.has(text(eventId))) continue;
    const event = (world?.timeline || []).find((entry) => entry.id === eventId);
    if (event) {
      existingEvents.push({
        eventId: event.id,
        text: text(event.payload?.label || event.text || event.kind || event.id),
        at: Number(event.at ?? event.startAt ?? 0) || 0,
        source: "saw",
        known: true,
        factIds: array(event.payload?.factIds)
      });
      eventIds.add(text(eventId));
    }
  }
  const facts = array(raw.facts).filter(Boolean).map((entry) => ({
    ...clone(entry, {}),
    truth: ["true", "false", "rumor", "unknown"].includes(entry.truth) ? entry.truth : "unknown"
  }));
  return {
    facts,
    entities: array(raw.entities).map((entry) => clone(entry, {})),
    places: array(raw.places).map((entry) => clone(entry, {})),
    items: array(raw.items).map((entry) => clone(entry, {})),
    events: existingEvents
  };
}

/**
 * Build the canonical hard state from legacy actor fields.
 * Existing actor.character is authoritative and is only migrated where fields are missing.
 */
export function normalizeCharacterState(actor, context = {}) {
  const source = actor && typeof actor === "object" ? actor : {};
  const world = context.world || null;
  const entity = context.entity || null;
  const entitySeed = context.entity?.characterState && typeof context.entity.characterState === "object" ? clone(context.entity.characterState, {}) : {};
  const existing = { ...entitySeed, ...(source.character && typeof source.character === "object" ? source.character : {}) };
  if (entitySeed) {
    const manualConstraints = source.character?.meta?.manualConstraints === true;
    if (!manualConstraints) {
      existing.constraints = { ...(entitySeed.constraints || {}), ...(existing.constraints || {}) };
      for (const key of ["must", "allow", "deny"]) {
        if (!array(existing.constraints?.[key]).length) existing.constraints[key] = clone(entitySeed.constraints?.[key] || [], []);
      }
    }
    existing.knowledge = { ...(entitySeed.knowledge || {}), ...(existing.knowledge || {}) };
    for (const key of ["facts", "entities", "places", "items", "events"]) {
      if (!array(existing.knowledge?.[key]).length) existing.knowledge[key] = clone(entitySeed.knowledge?.[key] || [], []);
    }
    existing.identity = { ...(entitySeed.identity || {}), ...(existing.identity || {}) };
    existing.soft = { ...(entitySeed.soft || {}), ...(existing.soft || {}) };
    for (const [key, value] of Object.entries(entitySeed.soft || {})) {
      const current = existing.soft?.[key];
      if (current === undefined || current === null || current === "" || (Array.isArray(current) && !current.length)) existing.soft[key] = clone(value, value);
    }
  }
  const hp = existing.body?.hp || (source.vitals ? {
    current: Math.max(0, Number(source.vitals.health ?? 100) || 0),
    max: Math.max(1, Number(source.vitals.maxHealth ?? 100) || 100),
    source: "engine"
  } : null);
  const hpPercent = hp ? (Number(hp.current) / Math.max(1, Number(hp.max))) * 100 : undefined;
  const healthNumeric = existing.body?.health?.numeric ?? hpPercent;
  const health = normalizeLabelBlock("health", existing.body?.health, source.descriptors?.health || "健康", healthNumeric, "source-text");
  const sanity = normalizeLabelBlock("sanity", existing.mind?.sanity, source.descriptors?.sanity || "稳定", existing.mind?.sanity?.numeric, "source-text");
  const satiety = normalizeLabelBlock("satiety", existing.body?.satiety, source.descriptors?.satiety || "正常", existing.body?.satiety?.numeric, "source-text");
  const injuryList = array(context.injuries ?? world?.injuries).filter((injury) => injury?.actorId === source.id).map((injury) => clone(injury, {}));
  const soft = existing.soft && typeof existing.soft === "object" ? existing.soft : {};
  const entityDescription = text(entity?.description || entity?.profile?.description || entity?.role);
  const persistence = source.persistence === "temporary" || source.temporary === true ? "temporary" : "persistent";
  const controlledActor = world?.meta?.controlledActorId ? array(world.actors).find((item) => item.id === world.meta.controlledActorId) : null;
  const temporaryInScene = persistence === "temporary" && (source.id === controlledActor?.id || Boolean(source.location && controlledActor?.location && locationsShareScene(source.location, controlledActor.location)));
  const lifecycle = source.lifecycleState === "dead" ? "dead" : source.lifecycleState === "exited" ? "exited" : source.lifecycleState === "sleeping" ? "sleeping" : persistence === "temporary" ? (temporaryInScene ? "active" : "dormant") : (existing.lifecycle === "dormant" ? "dormant" : "active");
  const identity = existing.identity && typeof existing.identity === "object" ? existing.identity : {
    role: text(source.identity?.role || source.role),
    ...(source.identity?.title || source.title ? { title: text(source.identity?.title || source.title) } : {}),
    ...(source.identity?.department || source.department ? { department: text(source.identity?.department || source.department) } : {}),
    ...(source.identity?.faction || source.faction ? { faction: text(source.identity?.faction || source.faction) } : {}),
    ...(source.identity?.publicBio || source.publicBio ? { publicBio: text(source.identity?.publicBio || source.publicBio) } : {})
  };
  const legacyInventory = source.inventory && Object.values(source.inventory).some((count) => Number(count) > 0) ? source.inventory : null;
  const inventoryItems = legacyInventory
    ? Object.entries(legacyInventory).filter(([, count]) => Number(count) > 0).map(([name, count]) => ({ name, count: Number(count) }))
    : clone(existing.inventory?.items || [], []);
  return {
    schemaVersion: CHARACTER_STATE_SCHEMA,
    id: text(source.id || existing.id),
    name: text(source.name || existing.name),
    kind: ["player", "npc", "companion", "system"].includes(source.kind) ? source.kind : (source.id && source.id === world?.meta?.controlledActorId ? "player" : "npc"),
    persistence,
    aliases: array(source.aliases || existing.aliases).map(String),
    tags: array(source.tags || existing.tags).map(String),
    identity,
    lifecycle,
    location: {
      placeId: text(source.location || existing.location?.placeId),
      placeName: text(source.location || existing.location?.placeName),
      ...(existing.location?.subplace ? { subplace: text(existing.location.subplace) } : {}),
      ...(existing.location?.zone ? { zone: text(existing.location.zone) } : {}),
      status: source.location ? "at" : (existing.location?.status || "unknown")
    },
    body: {
      ...(hp ? { hp } : {}),
      health,
      satiety,
      injuries: existing.body?.injuries ? clone(existing.body.injuries, []) : injuryList,
      conditions: array(existing.body?.conditions)
    },
    mind: {
      sanity,
      ...(existing.mind?.stressValue !== undefined ? { stressValue: Number(existing.mind.stressValue) || 0 } : {}),
      conditions: array(existing.mind?.conditions)
    },
    status: {
      conditions: source.conditions?.length ? array(source.conditions).map(String) : array(existing.status?.conditions),
      effects: array(existing.status?.effects).map((entry) => clone(entry, {}))
    },
    attributes: { ...(existing.attributes || {}), ...(source.stats || {}) },
    resources: { ...(existing.resources || {}), ...(source.resources || {}) },
    constraints: normalizedConstraints(existing.constraints || source.constraints),
    knowledge: normalizeKnowledge(source, world, context),
    social: {
      ...(source.social || existing.social || {}),
      faction: text(existing.social?.faction || source.social?.faction || source.faction),
      reputation: { ...(existing.social?.reputation || {}), ...(source.reputation || {}) },
      relationships: { ...(existing.social?.relationships || {}), ...(source.relations || {}) }
    },
    inventory: {
      items: inventoryItems,
      wallet: Number(existing.inventory?.wallet ?? source.resources?.money ?? source.wallet ?? 0) || 0
    },
    soft: {
      personaSource: text(soft.personaSource || entityDescription || source.description),
      personaContext: text(soft.personaContext),
      persona: text(soft.persona),
      speechStyle: text(soft.speechStyle),
      values: array(soft.values).map(String),
      goals: array(soft.goals).map(String),
      fears: array(soft.fears).map(String),
      currentMood: text(soft.currentMood),
      behaviorNotes: text(soft.behaviorNotes),
      context: text(soft.context)
    },
    meta: {
      source: existing.meta?.source || context.source || (entity ? "worldbook" : "runtime"),
      createdAt: Number(existing.meta?.createdAt ?? world?.time ?? 0) || 0,
      updatedAt: Number(world?.time ?? source.updatedAt ?? 0) || 0,
      revision: Math.max(1, Number(existing.meta?.revision) || 1)
    }
  };
}

export function syncCharacterState(actor, context = {}) {
  if (!actor || typeof actor !== "object") return null;
  const state = normalizeCharacterState(actor, context);
  actor.character = state;
  actor.persistence = state.persistence;
  return state;
}

export function syncWorldCharacterStates(world, context = {}) {
  if (!world || typeof world !== "object") return world;
  const entities = array(context.entities || world.entities);
  for (const actor of array(world.actors)) {
    const entity = entities.find((item) => item.id === actor.id) || entities.find((item) => item.name === actor.name) || null;
    syncCharacterState(actor, { ...context, world, entity });
  }
  return world;
}

export function characterStateOf(actor, context = {}) {
  return actor?.character || normalizeCharacterState(actor, context);
}

/**
 * Explicit allow / deny wins. Everything else is left to AI feasibility/path checking.
 */
export function characterConstraintDecision(character, { action = "", target = "", world = null, actor = null } = {}) {
  const source = character || {};
  const constraints = source.constraints || {};
  const actionTexts = (Array.isArray(action) ? action : [action]).map((item) => text(item).toLowerCase()).filter(Boolean);
  const targetText = text(target).toLowerCase();
  const matches = (entry) => {
    if (!entry || entry.active === false) return false;
    const entryActions = (Array.isArray(entry.action) ? entry.action : [entry.action]).map((item) => text(item)).filter(Boolean);
    // 约束必须有作用域才参与行动硬拦截：
    // - 有 action：按动作类型匹配（如 "speak" / "move" / "access"）；
    // - 只有 target 或 condition：按目标/条件匹配；
    // - 既无 action 又无 target/condition 的条目属于知识/人设边界（例如“信息盲区：不知道自己编号的含义”），
    //   由 AI 在 CHARACTER_STATE 中遵守，不能当成“禁止一切行动”导致所有行动不可执行。
    const hasScope = entryActions.length > 0 || Boolean(entry.target) || Boolean(entry.condition);
    if (!hasScope) return false;
    const actionMatch = !entryActions.length || entryActions.some((item) => actionTexts.some((actionText) => actionText === item.toLowerCase() || actionText.includes(item.toLowerCase()) || item.toLowerCase().includes(actionText)));
    if (!actionMatch) return false;
    if (entry.target && text(entry.target).toLowerCase() !== targetText) return false;
    if (entry.condition) {
      if (!world) return false;
      try { if (!evaluateCondition(world, entry.condition, { self: actor })) return false; } catch (_) { return false; }
    }
    return true;
  };
  const deny = array(constraints.deny).find(matches);
  if (deny) return { decision: "deny", matched: deny, reason: text(deny.reason || deny.label || "明令禁止") };
  const allow = array(constraints.allow).find(matches);
  if (allow) return { decision: "allow", matched: allow, reason: text(allow.label || allow.reason) };
  return { decision: "ai-check", matched: null, reason: "没有明确 allow/deny，交给 AI 检查可行性与路径" };
}

export function recordCharacterEvent(character, event, { source = "saw" } = {}) {
  if (!character?.knowledge) return null;
  const eventId = text(event?.id || event?.eventId);
  if (!eventId) return null;
  const events = array(character.knowledge.events);
  const existing = events.find((entry) => text(entry.eventId || entry.id) === eventId);
  const next = {
    eventId,
    text: text(event.text || event.payload?.label || event.kind || eventId),
    at: Number(event.at ?? event.startAt ?? 0) || 0,
    source,
    known: true,
    factIds: array(event.factIds || event.payload?.factIds)
  };
  if (existing) Object.assign(existing, next, { known: true });
  else events.push(next);
  character.knowledge.events = events;
  return next;
}

export function recordCharacterFact(character, fact) {
  if (!character?.knowledge) return null;
  const id = text(fact?.id || fact?.factId);
  if (!id) return null;
  const facts = array(character.knowledge.facts);
  const existing = facts.find((entry) => text(entry.id) === id);
  const next = {
    id,
    proposition: text(fact.proposition || fact.text),
    truth: ["true", "false", "rumor", "unknown"].includes(fact.truth) ? fact.truth : "unknown",
    source: text(fact.source || "told"),
    learnedAt: Number(fact.learnedAt ?? 0) || 0,
    ...(fact.status ? { status: text(fact.status) } : {}),
    ...(fact.eventId ? { eventId: text(fact.eventId) } : {}),
    ...(Array.isArray(fact.evidence) ? { evidence: fact.evidence.map((item) => text(item)).filter(Boolean) } : {}),
    ...(fact.confidence !== undefined ? { confidence: Number(fact.confidence) || 0 } : {})
  };
  if (existing) Object.assign(existing, next);
  else facts.push(next);
  character.knowledge.facts = facts;
  return next;
}

export function characterKnowsEvent(character, eventId) {
  return array(character?.knowledge?.events).some((entry) => text(entry.eventId || entry.id) === text(eventId) && entry.known !== false);
}

export { BAND_CONFIG, LABEL_TO_BAND };

export function characterObligationMinute(dueAt) {
  const match = text(dueAt).match(/^([01]?\d|2[0-3]):([0-5]\d)$/);
  if (!match) return null;
  return Number(match[1]) * 60 + Number(match[2]);
}

export function characterObligationCompleted(obligation, { world = null, day = 1 } = {}) {
  if (!obligation) return false;
  if (obligation.completionFlag && world?.flags) return Boolean(world.flags[`${obligation.completionFlag}:${day}`]);
  return array(obligation.completedDays).map(Number).includes(Number(day));
}

export function characterObligationAppliesOnDay(obligation, { day = 1 } = {}) {
  if (!obligation || obligation.active === false || obligation.resolved === true) return false;
  const recurrence = obligation.recurrence || "daily";
  if (recurrence === "once") return !obligation.resolved;
  if (recurrence === "interval") {
    const start = Math.max(1, Number(obligation.startDay) || 1);
    const interval = Math.max(1, Number(obligation.intervalDays) || 7);
    return Number(day) >= start && (Number(day) - start) % interval === 0;
  }
  if (recurrence === "weekly") {
    const start = Math.max(1, Number(obligation.startDay) || 1);
    return Number(day) >= start && (Number(day) - start) % 7 === 0;
  }
  return true;
}

export function characterDueObligations(character, { minute = 0, day = 1, world = null, includeCompleted = false } = {}) {
  return array(character?.constraints?.must).filter((entry) => {
    if (!entry || entry.active === false) return false;
    if (!characterObligationAppliesOnDay(entry, { day })) return false;
    const dueMinute = characterObligationMinute(entry.dueAt);
    if (dueMinute === null || Number(minute) < dueMinute) return false;
    if (includeCompleted) return true;
    return !characterObligationCompleted(entry, { world, day });
  });
}

export function completeCharacterObligation(character, obligationId, { day = 1 } = {}) {
  const obligation = array(character?.constraints?.must).find((entry) => entry.id === obligationId);
  if (!obligation) return null;
  obligation.completedDays = [...new Set([...array(obligation.completedDays).map(Number), Number(day)])];
  if (obligation.recurrence === "once") {
    obligation.resolved = true;
    obligation.resolvedDay = Number(day);
  }
  return obligation;
}

export function resolveCharacterObligation(character, obligationId, { day = 1, completed = false } = {}) {
  const obligation = array(character?.constraints?.must).find((entry) => entry.id === obligationId);
  if (!obligation) return null;
  obligation.lastTriggeredDay = Number(day);
  obligation.lastOutcome = completed ? "completed" : "missed";
  if (obligation.recurrence === "once") {
    obligation.resolved = true;
    obligation.resolvedDay = Number(day);
  }
  return obligation;
}
