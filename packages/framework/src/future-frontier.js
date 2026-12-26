import { characterObligationMinute, characterObligationAppliesOnDay, characterObligationCompleted } from "./character-state.js";
import { locationsShareScene } from "./location.js";
import { collectActorIntents } from "./actor-intents.js";

const DAY_MINUTES = 1440;

function finite(value, fallback = 0) {
  const number = Number(value);
  return Number.isFinite(number) ? number : fallback;
}

function text(value, fallback = "") {
  return String(value ?? fallback).trim();
}

function list(value) {
  return Array.isArray(value) ? value : [];
}

function stableId(...parts) {
  return parts.map((part) => text(part)).filter(Boolean).join(":");
}

function candidateId(kind, sourceId, at) {
  return `frontier:${kind}:${sourceId}:${at}`;
}

function normalizeActors(ids) {
  return [...new Set(ids.map((id) => text(id)).filter(Boolean))];
}

function makeCandidate({
  kind,
  sourceType,
  sourceId,
  title,
  description = "",
  dueAt,
  place = "",
  actorIds = [],
  payload = {},
  provenance = {}
}) {
  const id = candidateId(kind, sourceId, dueAt);
  return {
    id,
    kind,
    sourceType,
    sourceId: text(sourceId),
    title: text(title, "未来事件"),
    description: text(description),
    dueAt: finite(dueAt, 0),
    place: text(place),
    actorIds: normalizeActors(actorIds),
    participants: normalizeActors(actorIds),
    status: "candidate",
    payload,
    provenance: {
      ...provenance,
      sourceType,
      sourceId: text(sourceId),
      at: finite(dueAt, 0)
    }
  };
}

function obligationCandidates(world, now, horizonTo) {
  const candidates = [];
  const startDay = Math.floor(now / DAY_MINUTES) + 1;
  const endDay = Math.floor(horizonTo / DAY_MINUTES) + 1;
  for (const actor of list(world.actors)) {
    if (!actor?.character) continue;
    for (const obligation of list(actor.character.constraints?.must)) {
      if (!obligation || obligation.active === false || obligation.resolved === true) continue;
      const dueMinute = characterObligationMinute(obligation.dueAt ?? obligation.at ?? obligation.time);
      if (dueMinute === null) continue;
      for (let day = startDay; day <= endDay; day += 1) {
        if (!characterObligationAppliesOnDay(obligation, { day })) continue;
        const dueAt = (day - 1) * DAY_MINUTES + dueMinute;
        if (dueAt <= now || dueAt > horizonTo) continue;
        if (characterObligationCompleted(obligation, { world, day })) continue;
        candidates.push(makeCandidate({
          kind: "obligation",
          sourceType: "character-obligation",
          sourceId: `${actor.id}:${obligation.id || obligation.label || dueMinute}`,
          title: obligation.label || obligation.title || obligation.text || "角色义务",
          description: obligation.description || obligation.note || "",
          dueAt,
          place: obligation.place || obligation.location || actor.location || "",
          actorIds: [actor.id],
          payload: { day, dueMinute, obligationId: obligation.id || "" },
          provenance: { producerId: actor.id, obligationId: obligation.id || "" }
        }));
      }
    }
  }
  return candidates;
}

function commitmentCandidates(world, now, horizonTo) {
  const candidates = [];
  for (const commitment of list(world.commitments)) {
    if (!commitment || commitment.outcome?.active === false) continue;
    const parties = list(commitment.parties).map((party) => party?.actorId).filter(Boolean);
    const checkpoints = list(commitment.checkpoints);
    if (checkpoints.length) {
      for (const checkpoint of checkpoints) {
        const dueAt = finite(checkpoint.at, 0);
        if (checkpoint.evaluatedAt !== undefined && checkpoint.evaluatedAt !== null) continue;
        if (dueAt <= now || dueAt > horizonTo) continue;
        candidates.push(makeCandidate({
          kind: "commitment-checkpoint",
          sourceType: "commitment",
          sourceId: `${commitment.id}:${checkpoint.id}`,
          title: `${commitment.title || "约定"} · ${checkpoint.instruction || "检查点"}`,
          description: commitment.description || "",
          dueAt,
          place: commitment.place || "",
          actorIds: parties,
          payload: { commitmentId: commitment.id, checkpointId: checkpoint.id },
          provenance: { producer: "commitment" }
        }));
      }
      continue;
    }
    const dueAt = finite(commitment.when?.at ?? commitment.when?.dueAt, 0);
    if (dueAt > now && dueAt <= horizonTo) {
      candidates.push(makeCandidate({
        kind: "commitment",
        sourceType: "commitment",
        sourceId: commitment.id,
        title: commitment.title || "约定",
        description: commitment.description || "",
        dueAt,
        place: commitment.place || "",
        actorIds: parties,
        payload: { commitmentId: commitment.id },
        provenance: { producer: "commitment" }
      }));
    }
  }
  return candidates;
}

function nextAutomationAt(automation, now) {
  if (!automation || automation.active === false) return null;
  if (automation.recurrence) {
    const every = Math.max(1, finite(automation.recurrence.everyMinutes, 0));
    if (!every) return null;
    let next = automation.lastOccurrenceAt === null || automation.lastOccurrenceAt === undefined
      ? finite(automation.recurrence.startAt, finite(automation.at, now))
      : finite(automation.lastOccurrenceAt, 0) + every;
    if (!Number.isFinite(next)) return null;
    let guard = 0;
    while (next <= now && guard < 100000) {
      next += every;
      guard += 1;
    }
    const endAt = automation.recurrence.endAt === null || automation.recurrence.endAt === undefined
      ? null
      : finite(automation.recurrence.endAt, 0);
    if (endAt !== null && next > endAt) return null;
    return next > now ? next : null;
  }
  const at = finite(automation.at, 0);
  return at > now ? at : null;
}

function automationCandidates(world, now, horizonTo) {
  const candidates = [];
  for (const automation of list(world.automations)) {
    const dueAt = nextAutomationAt(automation, now);
    if (!dueAt || dueAt > horizonTo) continue;
    const actorIds = [automation.ownerId, ...list(automation.participants)].filter(Boolean);
    candidates.push(makeCandidate({
      kind: "automation",
      sourceType: "automation",
      sourceId: automation.id,
      title: automation.label || "自动事件",
      description: automation.payload?.label || "",
      dueAt,
      place: automation.place || "",
      actorIds,
      payload: { automationId: automation.id, automationKind: automation.kind || "", data: automation.payload || {} },
      provenance: { producer: "automation" }
    }));
  }
  return candidates;
}

function orderCandidates(world, now, horizonTo) {
  const candidates = [];
  for (const order of list(world.orders)) {
    if (!order || order.status !== "ordered") continue;
    const dueAt = finite(order.etaAt, 0);
    if (dueAt <= now || dueAt > horizonTo) continue;
    candidates.push(makeCandidate({
      kind: "order",
      sourceType: "order",
      sourceId: order.id,
      title: `订单送达：${order.item || "物品"}`,
      description: order.deliveryLocation || "",
      dueAt,
      place: order.deliveryLocation || order.venueName || "",
      actorIds: [order.actorId],
      payload: { orderId: order.id, item: order.item || "", quantity: Number(order.quantity) || 1 },
      provenance: { producer: "order" }
    }));
  }
  return candidates;
}

function pendingEventCandidates(world, now, horizonTo) {
  const candidates = [];
  for (const event of list(world.pendingEvents)) {
    if (!event) continue;
    const dueAt = finite(event.at, 0);
    if (dueAt <= now || dueAt > horizonTo) continue;
    candidates.push(makeCandidate({
      kind: "pending-event",
      sourceType: "pending-event",
      sourceId: event.id || `${event.actorId || "event"}:${dueAt}`,
      title: event.text || event.message || event.label || "待发生事件",
      description: event.kind || "",
      dueAt,
      place: event.place || "",
      actorIds: [event.actorId || ""],
      payload: { eventId: event.id || "", kind: event.kind || "" },
      provenance: { producer: "pending-event" }
    }));
  }
  return candidates;
}

function actorIntentCandidates(world, now, horizonTo) {
  const candidates = [];
  for (const intent of collectActorIntents(world, { now, horizonTo })) {
    if (!intent || !intent.actorId) continue;
    const dueAt = finite(intent.dueAt, 0);
    if (dueAt <= now || dueAt > horizonTo) continue;
    candidates.push(makeCandidate({
      kind: "actor-intent",
      sourceType: "actor-intent",
      sourceId: intent.id,
      title: intent.title || intent.kind || "角色意图",
      description: intent.description || "",
      dueAt,
      place: intent.place || "",
      actorIds: [intent.actorId],
      payload: {
        intentId: intent.id,
        intentKind: intent.kind || "",
        targetActorIds: intent.targetActorIds || [],
        durationMinutes: intent.durationMinutes || 0,
        endAt: intent.endAt,
        effects: intent.effects || [],
        preconditions: intent.preconditions || [],
        source: intent.source || "explicit"
      },
      provenance: {
        ...(intent.provenance || {}),
        producerId: intent.actorId,
        actorId: intent.actorId,
        ruleId: intent.provenance?.ruleId || intent.ruleId || ""
      }
    }));
  }
  return candidates;
}

function buildIntersections(baseCandidates, now, { windowMinutes = 15, limit = 32 } = {}) {
  const eligible = baseCandidates.filter((candidate) => candidate.place && candidate.actorIds.length);
  const intersections = [];
  const seen = new Set();
  for (let i = 0; i < eligible.length; i += 1) {
    for (let j = i + 1; j < eligible.length; j += 1) {
      if (intersections.length >= limit) break;
      const first = eligible[i];
      const second = eligible[j];
      if (Math.abs(first.dueAt - second.dueAt) > windowMinutes) continue;
      if (!locationsShareScene(first.place, second.place)) continue;
      const firstActors = new Set(first.actorIds);
      const secondActors = new Set(second.actorIds);
      const differentActors = first.actorIds.some((id) => !secondActors.has(id))
        || second.actorIds.some((id) => !firstActors.has(id));
      if (!differentActors) continue;
      const pairKey = [first.id, second.id].sort().join("|");
      if (seen.has(pairKey)) continue;
      seen.add(pairKey);
      const dueAt = Math.max(first.dueAt, second.dueAt);
      if (dueAt <= now) continue;
      const actorIds = normalizeActors([...first.actorIds, ...second.actorIds]);
      intersections.push({
        id: `frontier:intersection:${pairKey}`,
        kind: "intersection",
        sourceType: "intersection",
        sourceId: pairKey,
        title: `${first.title} × ${second.title}`,
        description: "两个状态机在同一时空相交，等待玩家行动或下一 tick 进一步处理。",
        dueAt,
        place: first.place,
        actorIds,
        participants: actorIds,
        status: "candidate",
        dependsOn: [first.id, second.id],
        payload: { sourceIds: [first.sourceId, second.sourceId] },
        provenance: {
          sourceType: "intersection",
          rule: "same-place-near-time",
          sources: [first.id, second.id],
          at: dueAt
        }
      });
    }
    if (intersections.length >= limit) break;
  }
  return intersections;
}

export function buildFutureFrontier(world, { now = world?.time ?? 0, horizonMinutes = DAY_MINUTES, maxCandidates = 200, maxIntersections = 32, intersectionWindowMinutes = 15 } = {}) {
  const from = finite(now, 0);
  const horizon = Math.max(0, finite(horizonMinutes, DAY_MINUTES));
  const horizonTo = from + horizon;
  if (!world || typeof world !== "object") {
    return {
      schemaVersion: 1,
      generatedAt: from,
      horizonTo,
      horizonMinutes: horizon,
      baseCandidates: [],
      intersections: [],
      candidates: [],
      stats: { base: 0, intersections: 0, total: 0 }
    };
  }
  const base = [
    ...obligationCandidates(world, from, horizonTo),
    ...commitmentCandidates(world, from, horizonTo),
    ...automationCandidates(world, from, horizonTo),
    ...orderCandidates(world, from, horizonTo),
    ...pendingEventCandidates(world, from, horizonTo),
    ...actorIntentCandidates(world, from, horizonTo)
  ];
  const deduped = [...new Map(base.map((candidate) => [candidate.id, candidate])).values()]
    .sort((a, b) => a.dueAt - b.dueAt || a.id.localeCompare(b.id))
    .slice(0, maxCandidates);
  const intersections = buildIntersections(deduped, from, { windowMinutes: intersectionWindowMinutes, limit: maxIntersections });
  const candidates = [...deduped, ...intersections].sort((a, b) => a.dueAt - b.dueAt || a.id.localeCompare(b.id));
  return {
    schemaVersion: 1,
    generatedAt: from,
    horizonTo,
    horizonMinutes: horizon,
    baseCandidates: deduped,
    intersections,
    candidates,
    stats: { base: deduped.length, intersections: intersections.length, total: candidates.length }
  };
}

export function collapseFutureFrontier(frontier, { at = frontier?.generatedAt ?? 0, actionId = "", selectedIds = [] } = {}) {
  if (!frontier || !Array.isArray(frontier.candidates)) return { ...frontier, collapsed: [], discarded: [], candidates: [] };
  const now = finite(at, 0);
  const selected = new Set(list(selectedIds).map((id) => text(id)).filter(Boolean));
  const selectedMode = selected.size > 0;
  const collapsed = [];
  const discarded = [];
  const remaining = [];
  for (const candidate of frontier.candidates) {
    if (!candidate) continue;
    const due = finite(candidate.dueAt, 0) <= now;
    const chosen = selected.has(candidate.id);
    if (chosen || (!selectedMode && due)) {
      collapsed.push({
        ...candidate,
        status: "collapsed",
        collapsedAt: now,
        collapsedBy: text(actionId)
      });
    } else if (due && selectedMode) {
      discarded.push({
        ...candidate,
        status: "discarded",
        discardedAt: now,
        discardedBy: text(actionId)
      });
    } else {
      remaining.push({ ...candidate, status: candidate.status || "candidate" });
    }
  }
  return {
    ...frontier,
    generatedAt: now,
    candidates: remaining,
    collapsed,
    discarded,
    collapsedAt: now,
    collapseActionId: text(actionId),
    stats: { ...(frontier.stats || {}), collapsed: collapsed.length, discarded: discarded.length, remaining: remaining.length }
  };
}

export function dueFutureFrontier(frontier, now = frontier?.generatedAt ?? 0) {
  const atNow = finite(now, 0);
  return list(frontier?.candidates).filter((candidate) => finite(candidate.dueAt, 0) <= atNow);
}

export function summarizeFutureFrontier(frontier) {
  if (!frontier) return { total: 0, due: 0, kinds: {} };
  const kinds = {};
  for (const candidate of list(frontier.candidates)) {
    kinds[candidate.kind || "unknown"] = (kinds[candidate.kind || "unknown"] || 0) + 1;
  }
  return {
    total: list(frontier.candidates).length,
    due: dueFutureFrontier(frontier, frontier.generatedAt).length,
    kinds
  };
}
