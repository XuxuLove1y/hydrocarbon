import { appendTimelineEvent } from "./timeline.js";

function text(value, fallback = "") {
  return String(value ?? fallback).trim();
}

export function ensureMovements(world) {
  if (!world || typeof world !== "object") throw new Error("world is required");
  if (!Array.isArray(world.movements)) world.movements = [];
  return world.movements;
}

export function beginMovement(world, raw = {}, { at = world?.time ?? 0 } = {}) {
  const list = ensureMovements(world);
  const actorId = text(raw.actorId);
  const from = text(raw.from);
  const to = text(raw.to);
  if (!actorId || !from || !to) throw new Error("movement requires actorId, from and to");
  const startAt = Number(raw.startAt ?? at) || 0;
  const etaAt = Number(raw.etaAt ?? startAt + Number(raw.minutes || 0)) || startAt;
  const movement = {
    id: text(raw.id) || `movement-${list.length + 1}-${startAt}`,
    actorId,
    from,
    to,
    startAt,
    etaAt,
    arrivedAt: null,
    status: "in-transit",
    movementEventId: "",
    reason: ""
  };
  list.push(movement);
  const event = appendTimelineEvent(world, {
    id: `movement-started-${movement.id}`,
    kind: "movement-started",
    at: startAt,
    startAt,
    endAt: etaAt,
    place: to,
    participants: [actorId],
    visibility: [actorId],
    objectIds: [`actor:${actorId}`],
    payload: { ...movement }
  }, { allowPast: true });
  movement.movementEventId = event.id;
  return movement;
}

export function arriveMovement(world, movementId, { at = world?.time ?? 0 } = {}) {
  const movement = ensureMovements(world).find((item) => item.id === text(movementId));
  if (!movement) throw new Error("movement not found: " + movementId);
  if (movement.status !== "in-transit") return movement;
  movement.status = "arrived";
  movement.arrivedAt = Number(at) || 0;
  const actor = world.actors?.find((item) => item.id === movement.actorId);
  if (actor) actor.location = movement.to;
  appendTimelineEvent(world, {
    id: `movement-arrived-${movement.id}`,
    kind: "movement",
    at: movement.arrivedAt,
    startAt: movement.startAt,
    endAt: movement.arrivedAt,
    place: movement.to,
    participants: [movement.actorId],
    visibility: [movement.actorId],
    objectIds: [`actor:${movement.actorId}`],
    payload: { ...movement }
  }, { allowPast: true });
  return movement;
}

export function interruptMovement(world, movementId, { at = world?.time ?? 0, reason = "interrupted" } = {}) {
  const movement = ensureMovements(world).find((item) => item.id === text(movementId));
  if (!movement) throw new Error("movement not found: " + movementId);
  if (movement.status !== "in-transit") return movement;
  movement.status = "interrupted";
  movement.reason = text(reason, "interrupted");
  appendTimelineEvent(world, {
    id: `movement-interrupted-${movement.id}-${Number(at) || 0}`,
    kind: "movement-interrupted",
    at: Number(at) || 0,
    startAt: movement.startAt,
    endAt: Number(at) || 0,
    place: movement.from,
    participants: [movement.actorId],
    visibility: [movement.actorId],
    objectIds: [`actor:${movement.actorId}`],
    payload: { ...movement }
  }, { allowPast: true });
  return movement;
}

export function movementForActor(world, actorId) {
  return ensureMovements(world).find((item) => item.actorId === actorId && item.status === "in-transit") || null;
}

export function interruptActorMovement(world, actorId, { at = world?.time ?? 0, reason = "new-action" } = {}) {
  const active = movementForActor(world, actorId);
  if (!active) return null;
  return interruptMovement(world, active.id, { at, reason });
}

export function advanceMovements(world, now = world?.time ?? 0) {
  const arrived = [];
  for (const movement of ensureMovements(world)) {
    if (movement.status === "in-transit" && Number(movement.etaAt) <= Number(now)) {
      arriveMovement(world, movement.id, { at: Number(movement.etaAt) });
      arrived.push(movement);
    }
  }
  return arrived;
}
