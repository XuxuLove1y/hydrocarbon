const OPERATORS = {
  eq: (a, b) => a === b,
  ne: (a, b) => a !== b,
  gt: (a, b) => Number(a) > Number(b),
  gte: (a, b) => Number(a) >= Number(b),
  lt: (a, b) => Number(a) < Number(b),
  lte: (a, b) => Number(a) <= Number(b),
  includes: (a, b) => Array.isArray(a) ? a.includes(b) : String(a ?? "").includes(String(b))
};

function actorFor(state, context, who) {
  if (!who || who === "self") return context.self || null;
  if (who === "target") return context.target || null;
  return state.actors.find((actor) => actor.id === who) || null;
}

function compare(actual, operator = "eq", expected) {
  const fn = OPERATORS[operator];
  if (!fn) throw new Error("unknown condition operator: " + operator);
  return fn(actual, expected);
}

export function evaluateCondition(state, condition, context = {}) {
  if (condition == null) return true;
  if (Array.isArray(condition)) return condition.every((item) => evaluateCondition(state, item, context));
  if (typeof condition === "boolean") return condition;
  if (condition.all) return condition.all.every((item) => evaluateCondition(state, item, context));
  if (condition.any) return condition.any.some((item) => evaluateCondition(state, item, context));
  if (condition.not) return !evaluateCondition(state, condition.not, context);

  const op = condition.op;
  if (!op) throw new Error("condition op is required");

  if (op === "tag") {
    const actor = actorFor(state, context, condition.who);
    return Boolean(actor && actor.tags.includes(condition.tag));
  }

  if (op === "stat" || op === "resource" || op === "relation") {
    const actor = actorFor(state, context, condition.who);
    if (!actor) return false;
    const group = op === "stat" ? actor.stats : op === "resource" ? actor.resources : actor.relations;
    return compare(group[condition.key], condition.cmp || "eq", condition.value);
  }

  if (op === "flag") {
    const scope = condition.who === "world" ? state.flags : (actorFor(state, context, condition.who)?.flags || {});
    const actual = scope[condition.key] === undefined && typeof condition.value === "boolean" ? false : scope[condition.key];
    return compare(actual, condition.cmp || "eq", condition.value);
  }

  if (op === "location") {
    const actor = actorFor(state, context, condition.who);
    return String(actor?.location || "") === String(condition.value ?? condition.location ?? "");
  }

  if (op === "condition") {
    const actor = actorFor(state, context, condition.who);
    return Boolean(actor && actor.conditions.includes(condition.condition));
  }

  if (op === "item") {
    const actor = actorFor(state, context, condition.who);
    const count = actor?.inventory?.[condition.item] || 0;
    return count >= (condition.min ?? 1);
  }

  if (op === "descriptor") {
    const actor = actorFor(state, context, condition.who);
    return compare(actor?.descriptors?.[condition.key], condition.cmp || "eq", condition.value);
  }

  if (op === "object") {
    const expected = String(condition.value ?? condition.name ?? condition.id ?? "");
    const instances = state.objectInstances || {};
    const found = instances[expected] || Object.values(instances).find((item) => item.name === expected || item.id === expected);
    if (!found || found.destroyedAt != null || found.lifecycleState === "sealed") return false;
    if (condition.location && String(found.location || "") !== String(condition.location)) return false;
    return true;
  }

  if (op === "actor") {
    const expected = String(condition.value ?? condition.name ?? condition.id ?? "");
    const matches = (item) => (item.id === expected || item.name === expected)
      && (!condition.location || String(item.location || "") === String(condition.location));
    return (state.actors || []).some(matches)
      || (state.tempWorldbook?.entries || []).some(matches)
      || (state.entities || []).some(matches);
  }

  if (op === "target") {
    return Boolean(context.target && (!condition.kind || context.target.kind === condition.kind));
  }

  throw new Error("unknown condition op: " + op);
}

export function conditionReasons(state, conditions, context) {
  const list = Array.isArray(conditions) ? conditions : conditions ? [conditions] : [];
  return list.filter((condition) => !evaluateCondition(state, condition, context));
}
