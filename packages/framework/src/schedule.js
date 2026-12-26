import { registerAutomation } from "./automations.js";

function finite(value, fallback = 0) {
  const number = Number(value);
  return Number.isFinite(number) ? number : fallback;
}

function text(value, fallback = "") {
  return String(value ?? fallback).trim();
}

function normalizeEffects(value) {
  return (Array.isArray(value) ? value : []).filter((effect) => effect && typeof effect === "object" && effect.op).map((effect) => ({ ...effect }));
}

function normalizeList(value) {
  return (Array.isArray(value) ? value : []).map((item) => text(item)).filter(Boolean);
}

/**
 * Compile a declarative schedule table into engine automations.
 * The schedule is data, not character-specific engine logic.
 */
export function schedulePlanToAutomations(plan = {}) {
  const source = plan && typeof plan === "object" ? plan : {};
  const scheduleId = text(source.id || "schedule");
  const entries = (Array.isArray(source.entries) ? source.entries : []).map((entry, index) => {
    const actorId = text(entry?.actorId || entry?.ownerId);
    const at = finite(entry?.at, null);
    if (!actorId || at === null) return null;
    const id = text(entry.id || `${scheduleId}-${actorId}-${at}-${index + 1}`);
    return {
      id,
      kind: "schedule",
      label: text(entry.label || `${actorId} 排班行动`),
      ownerId: actorId,
      participants: normalizeList(entry.participants).length ? normalizeList(entry.participants) : [actorId],
      place: text(entry.place),
      at,
      effects: normalizeEffects(entry.effects),
      payload: {
        scheduleId,
        slot: text(entry.slot || entry.action || id),
        action: text(entry.action),
        ...(entry.payload && typeof entry.payload === "object" ? entry.payload : {})
      }
    };
  }).filter(Boolean);

  const recurrences = (Array.isArray(source.recurrences) ? source.recurrences : []).map((entry, index) => {
    const actorId = text(entry?.actorId || entry?.ownerId);
    const everyMinutes = finite(entry?.everyMinutes, 0);
    const startAt = finite(entry?.startAt, null);
    if (!actorId || everyMinutes <= 0 || startAt === null) return null;
    const id = text(entry.id || `${scheduleId}-${actorId}-repeat-${index + 1}`);
    return {
      id,
      kind: "schedule",
      label: text(entry.label || `${actorId} 周期排班`),
      ownerId: actorId,
      participants: normalizeList(entry.participants).length ? normalizeList(entry.participants) : [actorId],
      place: text(entry.place),
      at: null,
      recurrence: {
        everyMinutes: Math.max(1, Math.floor(everyMinutes)),
        startAt,
        ...(entry.endAt !== undefined && entry.endAt !== null ? { endAt: finite(entry.endAt, null) } : {})
      },
      effects: normalizeEffects(entry.effects),
      payload: {
        scheduleId,
        slot: text(entry.slot || entry.action || id),
        action: text(entry.action),
        ...(entry.payload && typeof entry.payload === "object" ? entry.payload : {})
      }
    };
  }).filter(Boolean);

  return [...entries, ...recurrences];
}

export function registerSchedulePlan(world, plan, { now = world?.time ?? 0 } = {}) {
  const automations = schedulePlanToAutomations(plan);
  const registered = [];
  for (const automation of automations) {
    const result = registerAutomation(world, automation, now);
    if (result) registered.push(result);
  }
  return registered;
}

export function schedulePlanMatrix(plan = {}) {
  const source = plan && typeof plan === "object" ? plan : {};
  return {
    id: text(source.id || "schedule"),
    entries: (Array.isArray(source.entries) ? source.entries : []).map((entry) => ({
      id: text(entry.id),
      actorId: text(entry.actorId),
      at: finite(entry.at, 0),
      label: text(entry.label),
      action: text(entry.action),
      place: text(entry.place)
    })),
    recurrences: (Array.isArray(source.recurrences) ? source.recurrences : []).map((entry) => ({
      id: text(entry.id),
      actorId: text(entry.actorId),
      everyMinutes: finite(entry.everyMinutes, 0),
      startAt: finite(entry.startAt, 0),
      endAt: entry.endAt === undefined || entry.endAt === null ? null : finite(entry.endAt, null),
      label: text(entry.label)
    }))
  };
}
