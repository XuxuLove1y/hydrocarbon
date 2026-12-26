import { recordPerception } from "./perception.js";

function text(value, fallback = "") {
  return String(value ?? fallback).trim();
}

function finite(value, fallback = 0) {
  const number = Number(value);
  return Number.isFinite(number) ? number : fallback;
}

export function normalizeTimelineEvent(event = {}, now = 0) {
  const source = event && typeof event === "object" ? event : {};
  const at = finite(source.at, now);
  return {
    id: text(source.id),
    kind: text(source.kind, "event"),
    at,
    // Explicit null keeps "no start / no end" semantics; omitted fields keep legacy defaults.
    startAt: source.startAt === undefined ? at : (source.startAt === null ? null : finite(source.startAt, at)),
    endAt: source.endAt === undefined ? null : (source.endAt === null ? null : finite(source.endAt, at)),
    status: source.status || (at > finite(now, 0) ? "scheduled" : "occurred"),
    place: text(source.place),
    participants: Array.isArray(source.participants) ? source.participants.map((item) => text(item)).filter(Boolean) : [],
    causes: Array.isArray(source.causes) ? source.causes.map((item) => text(item)).filter(Boolean) : [],
    visibility: Array.isArray(source.visibility) ? source.visibility.map((item) => text(item)).filter(Boolean) : [],
    objectIds: Array.isArray(source.objectIds) ? [...new Set(source.objectIds.map((item) => text(item)).filter(Boolean))] : [],
    payload: source.payload && typeof source.payload === "object" ? { ...source.payload } : {},
    createdBy: text(source.createdBy, "system"),
    observedBy: Array.isArray(source.observedBy) ? [...new Set(source.observedBy.map((item) => text(item)).filter(Boolean))] : [],
    processedAt: source.processedAt ?? null
  };
}

export function ensureTimeline(world) {
  if (!world || typeof world !== "object") throw new Error("world is required");
  if (!Array.isArray(world.timeline)) world.timeline = [];
  return world.timeline;
}

export function appendTimelineEvent(world, event, { allowPast = false } = {}) {
  ensureTimeline(world);
  const now = finite(world.time, 0);
  const normalized = normalizeTimelineEvent(event, now);
  if (!normalized.id) throw new Error("event id is required");
  if (!normalized.kind) throw new Error("event kind is required");
  if (world.timeline.some((item) => item.id === normalized.id)) {
    throw new Error("duplicate timeline event id: " + normalized.id);
  }
  if (!allowPast && normalized.at < now) throw new Error("cannot create event in the past: " + normalized.at + " < " + now);
  for (const causeId of normalized.causes) {
    const cause = world.timeline.find((item) => item.id === causeId);
    if (!cause) throw new Error("timeline cause not found: " + causeId);
    if (cause.status === "scheduled") throw new Error("timeline cause has not happened: " + causeId);
  }
  if (normalized.at <= now && normalized.status === "scheduled") normalized.status = "occurred";
  world.timeline.push(normalized);
  world.timeline.sort((a, b) => a.at - b.at || String(a.id).localeCompare(String(b.id)));
  if (normalized.status === "occurred") recordPerception(world, normalized);
  return normalized;
}

export function scheduleTimelineEvent(world, event) {
  return appendTimelineEvent(world, { ...event, status: "scheduled" }, { allowPast: false });
}

export function dueTimelineEvents(world, now = world.time) {
  return ensureTimeline(world)
    .filter((event) => event.status === "scheduled" && event.at <= finite(now, 0))
    .sort((a, b) => a.at - b.at || String(a.id).localeCompare(String(b.id)));
}

export function advanceTimeline(world, now = world.time, { onEvent } = {}) {
  const due = dueTimelineEvents(world, now);
  const processed = [];
  for (const event of due) {
    event.status = "occurred";
    event.processedAt = finite(now, 0);
    recordPerception(world, event);
    processed.push(event);
    if (typeof onEvent === "function") onEvent(event, world);
  }
  return processed;
}

export function cancelTimelineEvent(world, id, reason = "") {
  const event = ensureTimeline(world).find((item) => item.id === id);
  if (!event) return null;
  if (event.status === "occurred") throw new Error("cannot cancel an event that already happened");
  event.status = "cancelled";
  event.payload = { ...event.payload, cancelReason: text(reason) };
  return event;
}
