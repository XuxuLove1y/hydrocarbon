import { applyEffects } from "./effects.js";
import { appendTimelineEvent } from "./timeline.js";

function finite(value, fallback = 0) {
  const number = Number(value);
  return Number.isFinite(number) ? number : fallback;
}

function normalizeEffects(value) {
  return (Array.isArray(value) ? value : []).filter((effect) => effect && typeof effect === "object" && effect.op).map((effect) => ({ ...effect }));
}

export function normalizeAutomation(raw = {}, now = 0) {
  const source = raw && typeof raw === "object" ? raw : {};
  const at = source.at === undefined || source.at === null ? null : finite(source.at, null);
  const recurrenceSource = source.recurrence && typeof source.recurrence === "object" ? source.recurrence : null;
  const everyMinutes = recurrenceSource ? finite(recurrenceSource.everyMinutes, 0) : 0;
  const recurrence = recurrenceSource && everyMinutes > 0
    ? {
        everyMinutes: Math.max(1, Math.floor(everyMinutes)),
        startAt: Math.max(finite(now, 0), finite(recurrenceSource.startAt, finite(at ?? now, 0))),
        endAt: recurrenceSource.endAt === undefined || recurrenceSource.endAt === null ? null : finite(recurrenceSource.endAt, null)
      }
    : null;
  return {
    id: String(source.id || "").trim(),
    kind: String(source.kind || "scheduled").trim().slice(0, 40),
    label: String(source.label || "").trim().slice(0, 120),
    ownerId: String(source.ownerId || "").trim(),
    participants: Array.isArray(source.participants) ? source.participants.map((item) => String(item || "").trim()).filter(Boolean) : [],
    place: String(source.place || "").trim(),
    at,
    recurrence,
    effects: normalizeEffects(source.effects),
    payload: source.payload && typeof source.payload === "object" ? { ...source.payload } : {},
    active: source.active !== false,
    createdAt: finite(now, 0),
    lastOccurrenceAt: null
  };
}

export function ensureAutomations(world) {
  if (!world || typeof world !== "object") throw new Error("world is required");
  if (!Array.isArray(world.automations)) world.automations = [];
  return world.automations;
}

export function registerAutomation(world, raw, now = world?.time ?? 0) {
  const automation = normalizeAutomation(raw, now);
  if (!automation.id) throw new Error("automation id is required");
  if (!automation.kind) throw new Error("automation kind is required");
  if (!automation.recurrence && automation.at === null) throw new Error("automation needs at or recurrence");
  if (automation.at !== null && automation.at < now) throw new Error("automation cannot be scheduled in the past");
  const automations = ensureAutomations(world);
  if (automations.some((item) => item.id === automation.id)) return null;
  automations.push(automation);
  return automation;
}

function occurrenceEvent(world, automation, at, now, owner) {
  const event = appendTimelineEvent(world, {
    id: `automation-${automation.id}-${at}`,
    kind: "automation",
    at,
    status: "occurred",
    place: automation.place || "",
    participants: automation.participants,
    visibility: automation.participants,
    createdBy: "automation",
    payload: {
      automationId: automation.id,
      automationKind: automation.kind,
      label: automation.label,
      effects: automation.effects,
      data: automation.payload
    }
  }, { allowPast: true });
  const applied = automation.effects.length && owner ? applyEffects(world, automation.effects, { self: owner }) : [];
  event.payload.applied = applied;
  return event;
}

export function advanceAutomations(world, now = world?.time ?? 0) {
  const automations = ensureAutomations(world);
  const generated = [];
  const atNow = finite(now, 0);
  const owner = (id) => (Array.isArray(world.actors) ? world.actors.find((actor) => actor.id === id || actor.name === id) || null : null);
  for (const automation of automations) {
    if (!automation.active) continue;
    if (automation.recurrence) {
      const { everyMinutes, startAt, endAt } = automation.recurrence;
      const stop = endAt === null ? atNow : Math.min(atNow, endAt);
      let last = automation.lastOccurrenceAt;
      if (last === null || last === undefined) last = startAt - everyMinutes;
      let next = last + everyMinutes;
      let guard = 0;
      while (next <= stop && guard < 200) {
        generated.push(occurrenceEvent(world, automation, next, atNow, owner(automation.ownerId)));
        automation.lastOccurrenceAt = next;
        last = next;
        next += everyMinutes;
        guard += 1;
      }
    } else if (automation.at !== null && automation.at <= atNow && (automation.lastOccurrenceAt === null || automation.at > automation.lastOccurrenceAt)) {
      generated.push(occurrenceEvent(world, automation, automation.at, atNow, owner(automation.ownerId)));
      automation.lastOccurrenceAt = automation.at;
    }
  }
  return generated;
}
