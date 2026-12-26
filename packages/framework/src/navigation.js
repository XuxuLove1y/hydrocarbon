function text(value, fallback = "") {
  return String(value ?? fallback).trim();
}

export function normalizeMovementPlan(raw) {
  if (!raw || typeof raw !== "object") return null;
  const path = (Array.isArray(raw.path) ? raw.path : []).map((segment) => ({
    from: text(segment?.from),
    to: text(segment?.to),
    doorId: text(segment?.doorId),
    doorName: text(segment?.doorName),
    minutes: Math.max(0, Number(segment?.minutes) || 0)
  })).filter((segment) => segment.from && segment.to);
  const plan = {
    from: text(raw.from),
    to: text(raw.to),
    path,
    reason: text(raw.reason)
  };
  return plan.path.length ? plan : null;
}

function objectByRef(world, ref) {
  const expected = text(ref);
  if (!expected) return null;
  const instances = world?.objectInstances || {};
  return instances[expected] || Object.values(instances).find((item) => item.name === expected && item.destroyedAt == null && item.lifecycleState !== "sealed") || null;
}


export function validateMovementPlan(world, actorId, targetLocation, rawPlan, { maxMinutes } = {}) {
  const plan = normalizeMovementPlan(rawPlan);
  const actor = (world?.actors || []).find((item) => item.id === actorId);
  const reasons = [];
  if (!plan) return { ok: false, reasons: ["missing-movement-plan"], plan: null };
  if (!actor) return { ok: false, reasons: ["actor-not-found"], plan };
  if (!plan.from) reasons.push("plan-from-missing");
  else if (plan.from !== actor.location) reasons.push("plan-from-location-mismatch");
  if (!plan.to) reasons.push("plan-to-missing");
  else if (targetLocation && plan.to !== targetLocation) reasons.push("plan-to-location-mismatch");
  if (plan.path[0].from !== actor.location) reasons.push("plan-path-does-not-start-at-current-location");
  for (let index = 1; index < plan.path.length; index++) {
    if (plan.path[index].from !== plan.path[index - 1].to) {
      reasons.push("plan-path-not-contiguous");
      break;
    }
  }
  if (targetLocation && plan.path[plan.path.length - 1].to !== targetLocation) reasons.push("plan-path-does-not-reach-target");
  const visited = new Set([actor.location]);
  for (const segment of plan.path) {
    if (visited.has(segment.to) && segment.to !== targetLocation) {
      reasons.push("plan-path-loop");
      break;
    }
    visited.add(segment.to);
  }
  let totalMinutes = 0;
  for (const segment of plan.path) {
    totalMinutes += Number(segment.minutes) || 0;
    if (segment.doorId || segment.doorName) {
      const door = objectByRef(world, segment.doorId) || objectByRef(world, segment.doorName);
      if (!door) {
        reasons.push(`movement-door-not-found:${segment.doorId || segment.doorName}`);
        continue;
      }
      if (door.destroyedAt != null) reasons.push(`door-destroyed:${door.id}`);
      if (door.lifecycleState === "sealed") reasons.push(`door-sealed:${door.id}`);
      if (door.state?.locked) reasons.push(`door-locked:${door.id}`);
      const locks = Object.values(world?.objectInstances || {}).filter((item) => item.kind === "lock" && (item.ownerId === door.id || item.state?.doorId === door.id));
      for (const lock of locks) {
        if (lock.destroyedAt != null) continue;
        if (lock.state?.locked) reasons.push(`lock-locked:${lock.id}`);
      }
    }
  }
  if (Number.isFinite(Number(maxMinutes)) && totalMinutes > Number(maxMinutes)) reasons.push("movement-plan-time-exceeds-action-time");
  return { ok: reasons.length === 0, reasons: [...new Set(reasons)], plan, totalMinutes };
}
