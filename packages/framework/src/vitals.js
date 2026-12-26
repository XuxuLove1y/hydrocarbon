import { killActor } from "./death.js";

const BLEED_INTERVAL_MINUTES = 10;
const SEVERITY_DAMAGE = { minor: 5, major: 15, severe: 30 };

function number(value, fallback = 0) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

export function normalizeVitals(raw = {}) {
  const maxHealth = Math.max(1, number(raw.maxHealth, 100));
  return {
    health: Math.max(0, Math.min(maxHealth, number(raw.health, maxHealth))),
    maxHealth
  };
}

export function injuryHealthDamage(injury) {
  return SEVERITY_DAMAGE[injury?.severity] || 0;
}

export function applyInjuryHealthDamage(world, actor, injury, { at = world?.time ?? 0 } = {}) {
  if (!actor || actor.lifecycleState === "dead" || !injury) return { ok: false, health: actor?.vitals?.health ?? 0 };
  actor.vitals = normalizeVitals(actor.vitals);
  if (injury.id && !injury._damageApplied) {
    injury._damageApplied = true;
    actor.vitals.health = Math.max(0, actor.vitals.health - injuryHealthDamage(injury));
    if (actor.vitals.health <= 0) killActor(world, actor, { cause: injury.name || "伤势致死", site: actor.location, at });
    return { ok: true, health: actor.vitals.health, died: actor.lifecycleState === "dead" };
  }
  return { ok: false, health: actor.vitals.health };
}

export function applyVitalsCheck(action, actor) {
  if (!action?.check || action.check.type === "none" || !actor) return action;
  const health = number(actor.vitals?.health ?? 100, 100);
  const penalty = health <= 25 ? 3 : health <= 50 ? 2 : health <= 75 ? 1 : 0;
  if (!penalty) return action;
  const max = action.check.type === "d12" ? 12 : 20;
  return { ...action, check: { ...action.check, target: Math.max(1, Math.min(max, Number(action.check.target ?? 12) - penalty)) } };
}

export function advanceVitals(world, now = world?.time ?? 0) {
  const atNow = number(now, 0);
  for (const actor of Array.isArray(world?.actors) ? world.actors : []) {
    if (!actor || actor.lifecycleState === "dead") continue;
    actor.vitals = normalizeVitals(actor.vitals);
    let damage = 0;
    for (const injury of Array.isArray(world?.injuries) ? world.injuries : []) {
      if (injury.actorId !== actor.id || injury.status !== "active" || injury.bleeding !== true) continue;
      const last = number(injury.lastBleedAt, number(injury.startedAt, atNow));
      const intervals = Math.floor((Number(atNow) - last) / BLEED_INTERVAL_MINUTES);
      if (intervals <= 0) continue;
      damage += intervals;
      injury.lastBleedAt = last + intervals * BLEED_INTERVAL_MINUTES;
    }
    if (!damage) continue;
    actor.vitals.health = Math.max(0, actor.vitals.health - damage);
    if (actor.vitals.health <= 0) killActor(world, actor, { cause: "失血死亡", site: actor.location, at: atNow });
  }
  return world;
}

export function vitalsSummary(actor) {
  const vitals = normalizeVitals(actor?.vitals || {});
  return `${vitals.health}/${vitals.maxHealth}`;
}
