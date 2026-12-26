import { evaluateCondition } from "./conditions.js";
import { knowsFact } from "./perception.js";

function text(value, fallback = "") {
  return String(value ?? fallback).trim();
}

function list(value) {
  return Array.isArray(value) ? value : [];
}

function conditions(value) {
  if (Array.isArray(value)) return value;
  if (value === undefined || value === null || value === false) return [];
  return [value];
}

function finite(value, fallback = 0) {
  const number = Number(value);
  return Number.isFinite(number) ? number : fallback;
}

function actorById(world, id) {
  const key = text(id);
  return (Array.isArray(world?.actors) ? world.actors : []).find((actor) => actor?.id === key || actor?.name === key) || null;
}

function compare(actual, operator = "eq", expected) {
  if (operator === "eq") return actual === expected;
  if (operator === "ne") return actual !== expected;
  if (operator === "gt") return Number(actual) > Number(expected);
  if (operator === "gte") return Number(actual) >= Number(expected);
  if (operator === "lt") return Number(actual) < Number(expected);
  if (operator === "lte") return Number(actual) <= Number(expected);
  if (operator === "includes") return Array.isArray(actual) ? actual.includes(expected) : String(actual ?? "").includes(String(expected));
  return false;
}

function actorKnows(world, actor, condition) {
  const rawFact = condition.fact;
  const factId = text(condition.factId || (typeof rawFact === "object" ? rawFact?.id : "") || (typeof rawFact === "string" && (world?.factLedger || []).some((fact) => fact.id === rawFact) ? rawFact : "") || condition.id);
  if (factId && knowsFact(world, actor.id, factId)) return true;
  const proposition = text(condition.proposition || condition.text || (typeof rawFact === "string" && !factId ? rawFact : ""));
  if (!proposition) return false;
  return list(actor.character?.knowledge?.facts).some((fact) => {
    const candidate = text(fact?.proposition || fact?.text || fact?.id);
    return candidate && (candidate === proposition || candidate.includes(proposition));
  });
}

function actorRelationValue(actor, condition) {
  const relations = actor?.relations && typeof actor.relations === "object" ? actor.relations : {};
  const social = actor?.character?.social?.relationships && typeof actor.character.social.relationships === "object" ? actor.character.social.relationships : {};
  const key = text(condition.key || condition.with || condition.otherActorId || condition.target);
  if (!key) return undefined;
  if (Object.prototype.hasOwnProperty.call(relations, key)) return relations[key];
  if (Object.prototype.hasOwnProperty.call(social, key)) return social[key];
  const direct = relations[condition.key];
  if (direct !== undefined) return direct;
  return undefined;
}

export function ensureActorIntents(world) {
  if (!world || typeof world !== "object") return [];
  if (!Array.isArray(world.actorIntents)) world.actorIntents = [];
  return world.actorIntents;
}

export function ensureIntentRules(world) {
  if (!world || typeof world !== "object") return [];
  if (!Array.isArray(world.intentRules)) world.intentRules = [];
  return world.intentRules;
}

export function evaluateIntentCondition(world, actor, condition, context = {}) {
  if (condition == null) return true;
  if (Array.isArray(condition)) return condition.every((item) => evaluateIntentCondition(world, actor, item, context));
  if (typeof condition === "boolean") return condition;
  if (condition.all) return condition.all.every((item) => evaluateIntentCondition(world, actor, item, context));
  if (condition.any) return condition.any.some((item) => evaluateIntentCondition(world, actor, item, context));
  if (condition.not) return !evaluateIntentCondition(world, actor, condition.not, context);
  const op = condition.op || condition.type;
  if (!op) return true;
  if (op === "knowledge") return actorKnows(world, actor, condition);
  if (op === "relation") {
    return compare(actorRelationValue(actor, condition), condition.cmp || "eq", condition.value ?? condition.relation ?? condition.to);
  }
  if (op === "role") {
    const role = text(actor?.character?.identity?.role || actor?.role || "");
    const tags = list(actor?.tags).map((item) => text(item));
    return compare(role, condition.cmp || "eq", condition.value) || tags.includes(text(condition.value));
  }
  if (op === "capability") {
    const key = text(condition.key || condition.value);
    const tags = list(actor?.tags).map((item) => text(item));
    return tags.includes(key) || Boolean(actor?.character?.attributes?.[key]) || Boolean(actor?.stats?.[key]);
  }
  return evaluateCondition(world, condition.op ? condition : { ...condition, op }, { ...context, self: actor });
}

export function intentConditionsPass(world, actor, conditionList, context = {}) {
  return conditions(conditionList).every((condition) => evaluateIntentCondition(world, actor, condition, context));
}

function resolvePlace(rawPlace, actor, targets) {
  if (rawPlace === undefined || rawPlace === null || rawPlace === "" || rawPlace === "self") return actor?.location || "";
  if (rawPlace === "target") return targets[0]?.location || actor?.location || "";
  if (typeof rawPlace === "object") {
    const follow = text(rawPlace.follow || rawPlace.actorId || rawPlace.target || rawPlace.who);
    if (follow === "target" || follow === "self") return follow === "self" ? (actor?.location || "") : (targets[0]?.location || actor?.location || "");
    if (follow) return actorById({ actors: targets }, follow)?.location || actorById({ actors: [actor] }, follow)?.location || text(rawPlace.location || rawPlace.name);
    return text(rawPlace.location || rawPlace.name);
  }
  return text(rawPlace);
}

export function normalizeActorIntent(raw = {}, { now = 0, world = null, actor = null } = {}) {
  const source = raw && typeof raw === "object" ? raw : {};
  const owner = actor || actorById(world, source.actorId || source.ownerId) || null;
  const actorId = text(source.actorId || source.ownerId || owner?.id);
  const targetIds = [...new Set([
    ...(Array.isArray(source.targetActorIds) ? source.targetActorIds : []),
    ...(Array.isArray(source.targets) ? source.targets : []),
    ...(source.targetActorId ? [source.targetActorId] : []),
    ...(source.target ? [source.target] : [])
  ].map((item) => text(typeof item === "object" ? item.id : item)).filter(Boolean))];
  const targets = targetIds.map((id) => actorById(world, id)).filter(Boolean);
  const dueAt = finite(source.at ?? source.dueAt, finite(now, 0) + finite(source.delayMinutes ?? source.delay, 0));
  const durationMinutes = Math.max(0, finite(source.durationMinutes ?? source.duration, 0));
  const kind = text(source.kind || source.type || source.intentKind, "intent");
  const place = resolvePlace(source.place ?? source.location, owner, targets);
  return {
    id: text(source.id) || `intent:${actorId}:${kind}:${dueAt}`,
    actorId,
    kind,
    title: text(source.title || source.label || source.name, kind || "角色意图"),
    description: text(source.description || source.note),
    dueAt,
    startAt: finite(source.startAt, dueAt),
    endAt: finite(source.endAt, dueAt + durationMinutes),
    durationMinutes,
    place,
    targetActorIds: targetIds,
    preconditions: conditions(source.preconditions ?? source.requires ?? source.when),
    effects: list(source.effects),
    visibility: [...new Set(list(source.visibility).map((item) => text(item)).filter(Boolean))],
    status: text(source.status, "planned"),
    priority: finite(source.priority, 0.5),
    confidence: finite(source.confidence, 1),
    source: text(source.source, "explicit"),
    provenance: {
      ...(source.provenance && typeof source.provenance === "object" ? source.provenance : {}),
      actorId,
      kind,
      at: dueAt
    }
  };
}

export function addActorIntent(world, raw = {}, options = {}) {
  if (!world || typeof world !== "object") return null;
  const intent = normalizeActorIntent(raw, { now: options.now ?? world.time ?? 0, world, actor: options.actor || null });
  if (!intent.actorId || !actorById(world, intent.actorId)) return null;
  const intents = ensureActorIntents(world);
  if (intents.some((entry) => entry.id === intent.id)) return intents.find((entry) => entry.id === intent.id);
  intents.push(intent);
  return intent;
}

export function deriveRuleIntents(world, { now = world?.time ?? 0, horizonTo = null } = {}) {
  const rules = Array.isArray(world?.intentRules) ? world.intentRules : [];
  const derived = [];
  for (const rule of rules) {
    if (!rule || rule.enabled === false) continue;
    const actor = actorById(world, rule.actorId || rule.actor);
    if (!actor || actor.lifecycleState === "dead") continue;
    if (!intentConditionsPass(world, actor, rule.when ?? rule.requires ?? rule.preconditions ?? [])) continue;
    const template = rule.intent && typeof rule.intent === "object" ? rule.intent : null;
    if (!template) continue;
    const dueAt = finite(template.at ?? template.dueAt, finite(now) + finite(template.delayMinutes ?? rule.delayMinutes ?? rule.delay, 0));
    if (horizonTo !== null && dueAt > horizonTo) continue;
    const intent = normalizeActorIntent({
      ...template,
      id: template.id || `intent:${rule.id || "rule"}:${actor.id}:${dueAt}`,
      actorId: actor.id,
      at: dueAt,
      targetActorIds: template.targetActorIds ?? rule.targetActorIds,
      targetActorId: template.targetActorId ?? rule.targetActorId,
      place: template.place ?? rule.place,
      source: "rule",
      provenance: { ruleId: rule.id || "", actorId: actor.id, ...(template.provenance || {}) }
    }, { now, world, actor });
    derived.push(intent);
  }
  return derived;
}

export function collectActorIntents(world, { now = world?.time ?? 0, horizonTo = null, includeDue = false } = {}) {
  const resolutions = world?.actorIntentResolutions && typeof world.actorIntentResolutions === "object" ? world.actorIntentResolutions : {};
  const isResolved = (intent) => Boolean(resolutions[intent.id] || ["resolved", "cancelled"].includes(intent.status));
  const intents = deriveRuleIntents(world, { now, horizonTo }).filter((intent) => !isResolved(intent)
    && (includeDue ? intent.dueAt <= now : intent.dueAt > now)
    && (horizonTo === null || intent.dueAt <= horizonTo));
  const explicit = Array.isArray(world?.actorIntents) ? world.actorIntents : [];
  for (const rawIntent of explicit) {
    if (!rawIntent || ["cancelled", "resolved"].includes(rawIntent.status)) continue;
    const intent = normalizeActorIntent(rawIntent, { now, world });
    if (!includeDue && intent.dueAt <= now) continue;
    if (includeDue && intent.dueAt > now) continue;
    if (horizonTo !== null && intent.dueAt > horizonTo) continue;
    const actor = actorById(world, intent.actorId);
    if (!actor || actor.lifecycleState === "dead") continue;
    if (isResolved(intent)) continue;
    if (!intentConditionsPass(world, actor, intent.preconditions)) continue;
    if (!intents.some((entry) => entry.id === intent.id)) intents.push(intent);
  }
  return intents;
}
