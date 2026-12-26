import { applyEffects } from "./effects.js";
import { appendTimelineEvent } from "./timeline.js";
import { locationsShareScene } from "./location.js";
import { collectActorIntents } from "./actor-intents.js";

function text(value, fallback = "") {
  return String(value ?? fallback).trim();
}

function finite(value, fallback = 0) {
  const number = Number(value);
  return Number.isFinite(number) ? number : fallback;
}

function unique(values) {
  return [...new Set(values.map((item) => text(item)).filter(Boolean))];
}

export function ensureActorIntentResolutions(world) {
  if (!world || typeof world !== "object") return {};
  if (!world.actorIntentResolutions || typeof world.actorIntentResolutions !== "object") world.actorIntentResolutions = {};
  return world.actorIntentResolutions;
}

function actorById(world, id) {
  return (Array.isArray(world?.actors) ? world.actors : []).find((actor) => actor?.id === id) || null;
}

function interval(intent) {
  const start = Math.min(finite(intent.startAt, finite(intent.dueAt)), finite(intent.dueAt));
  const end = Math.max(finite(intent.endAt, finite(intent.dueAt)), finite(intent.dueAt));
  return { start, end };
}

function intervalsOverlap(first, second, windowMinutes) {
  return first.start <= second.end + windowMinutes && second.start <= first.end + windowMinutes;
}

function intentPlace(intent) {
  return text(intent.place || "");
}

function intentActors(intent) {
  return unique(intent.actorIds || (intent.actorId ? [intent.actorId] : []));
}

function pairIntents(dueIntents, { windowMinutes = 15 } = {}) {
  const pairs = [];
  for (let i = 0; i < dueIntents.length; i += 1) {
    const first = dueIntents[i];
    if (!intentPlace(first) || !intentActors(first).length) continue;
    for (let j = i + 1; j < dueIntents.length; j += 1) {
      const second = dueIntents[j];
      if (!intentPlace(second) || !intentActors(second).length) continue;
      const firstActors = new Set(intentActors(first));
      const secondActors = new Set(intentActors(second));
      const differentActors = [...firstActors].some((id) => !secondActors.has(id))
        || [...secondActors].some((id) => !firstActors.has(id));
      if (!differentActors) continue;
      if (!locationsShareScene(intentPlace(first), intentPlace(second))) continue;
      if (!intervalsOverlap(interval(first), interval(second), windowMinutes)) continue;
      pairs.push([first, second]);
    }
  }
  return pairs.sort((a, b) => finite(a[0].dueAt) - finite(b[0].dueAt) || text(a[0].id).localeCompare(text(b[0].id)));
}

function applyIntentEffects(world, intent) {
  const actor = actorById(world, intent.actorId);
  if (!actor) return [];
  const target = (intent.targetActorIds || []).map((id) => actorById(world, id)).find(Boolean) || null;
  try {
    return applyEffects(world, Array.isArray(intent.effects) ? intent.effects : [], { self: actor, target });
  } catch (error) {
    return [{ op: "error", message: error?.message || "intent effect failed", intentId: intent.id }];
  }
}

function commitIntentGroup(world, group, { now, intersection, resolutions }) {
  const actorIds = unique(group.map((intent) => intent.actorId));
  const targetActorIds = unique(group.flatMap((intent) => intent.targetActorIds || []));
  const participants = unique([...actorIds, ...targetActorIds]);
  const visibility = unique(group.flatMap((intent) => intent.visibility || []));
  const titles = group.map((intent) => intent.title || intent.kind || "角色意图");
  const title = titles.join(" × ");
  const place = group.map(intentPlace).find(Boolean) || actorById(world, actorIds[0])?.location || "";
  const effects = group.flatMap((intent) => applyIntentEffects(world, intent));
  const sortKey = group.map((intent) => intent.id).sort().join("+");
  const eventId = `intent-${intersection ? "intersection" : "single"}-${now}-${sortKey}`;
  const existing = (Array.isArray(world.timeline) ? world.timeline : []).find((event) => event.id === eventId);
  const event = existing || appendTimelineEvent(world, {
    id: eventId,
    kind: intersection ? "actor-intent-intersection" : "actor-intent",
    at: now,
    startAt: Math.min(...group.map((intent) => finite(intent.startAt, finite(intent.dueAt)))),
    endAt: Math.max(...group.map((intent) => finite(intent.endAt, finite(intent.dueAt))), now),
    place,
    participants,
    visibility,
    payload: {
      title,
      intersection: Boolean(intersection),
      actorIds,
      targetActorIds,
      intentIds: group.map((intent) => intent.id),
      intentKinds: group.map((intent) => intent.kind || ""),
      titles,
      ruleIds: unique(group.map((intent) => intent.provenance?.ruleId || "")),
      effects,
      provenance: group.map((intent) => ({ id: intent.id, actorId: intent.actorId, source: intent.source, provenance: intent.provenance || {} }))
    }
  });
  for (const intent of group) {
    resolutions[intent.id] = {
      status: "committed",
      at: finite(now),
      eventId: event.id,
      intersection: Boolean(intersection),
      groupIds: group.map((item) => item.id).sort()
    };
    const stored = (Array.isArray(world.actorIntents) ? world.actorIntents : []).find((item) => item?.id === intent.id);
    if (stored) stored.status = "resolved";
  }
  return event;
}

export function advanceActorIntents(world, now = world?.time ?? 0, { windowMinutes = 15, maxIntents = 64 } = {}) {
  if (!world || typeof world !== "object") return [];
  const resolutions = ensureActorIntentResolutions(world);
  const at = finite(now, finite(world.time));
  const due = collectActorIntents(world, { now: at, horizonTo: at, includeDue: true })
    .filter((intent) => !resolutions[intent.id])
    .sort((a, b) => finite(a.dueAt) - finite(b.dueAt) || text(a.id).localeCompare(text(b.id)))
    .slice(0, maxIntents);
  if (!due.length) return [];
  const pairs = pairIntents(due, { windowMinutes });
  const used = new Set();
  const events = [];
  for (const [first, second] of pairs) {
    if (used.has(first.id) || used.has(second.id)) continue;
    used.add(first.id);
    used.add(second.id);
    events.push(commitIntentGroup(world, [first, second], { now: at, intersection: true, resolutions }));
  }
  for (const intent of due) {
    if (used.has(intent.id)) continue;
    used.add(intent.id);
    events.push(commitIntentGroup(world, [intent], { now: at, intersection: false, resolutions }));
  }
  return events;
}
