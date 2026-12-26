import { createActor } from "./state.js";
import { syncActorObjectInstance, syncInventoryInstances } from "./object-instances.js";

function text(value, fallback = "") {
  return String(value ?? fallback).trim();
}

function unique(items) {
  return [...new Set((Array.isArray(items) ? items : []).map((item) => text(item)).filter(Boolean))];
}

export function actorFromTemporaryEntry(entry, { fallbackLocation = "" } = {}) {
  const source = entry && typeof entry === "object" ? entry : {};
  const state = source.state && typeof source.state === "object" ? source.state : {};
  const profile = source.profile && typeof source.profile === "object" ? source.profile : {};
  return createActor({
    id: source.id || "",
    name: source.name || source.id || "临时角色",
    temporary: true,
    location: source.location || profile.locationHint || fallbackLocation || "",
    tags: source.tags || [],
    stats: state.stats || profile.stats || {},
    resources: state.resources || {},
    conditions: state.conditions || [],
    reputation: state.reputation || {},
    descriptors: {
      health: state.health || profile.health || "健康",
      sanity: state.sanity || profile.sanity || "稳定",
      satiety: state.satiety || profile.satiety || "正常",
      ...(profile.descriptors || {}),
      ...(state.descriptors || {})
    },
    flags: { ...(profile.flags || {}), ...(state.flags || {}) },
    inventory: state.inventory || {},
    relations: source.relations || {},
    lifecycleState: source.lifecycleState,
    deadAt: source.deadAt,
    deathCause: source.deathCause,
    deathLocation: source.deathLocation
  });
}

function mergeActorState(actor, entry) {
  const state = entry?.state && typeof entry.state === "object" ? entry.state : {};
  const profile = entry?.profile && typeof entry.profile === "object" ? entry.profile : {};
  if (entry.location) actor.location = text(entry.location);
  if (Array.isArray(state.conditions)) actor.conditions = unique([...(actor.conditions || []), ...state.conditions]);
  if (Array.isArray(state.flags) ? false : state.flags && typeof state.flags === "object") actor.flags = { ...(actor.flags || {}), ...state.flags };
  if (profile.flags && typeof profile.flags === "object") actor.flags = { ...(actor.flags || {}), ...profile.flags };
  if (state.stats && typeof state.stats === "object") actor.stats = { ...(actor.stats || {}), ...state.stats };
  if (state.resources && typeof state.resources === "object") actor.resources = { ...(actor.resources || {}), ...state.resources };
  if (state.inventory && typeof state.inventory === "object") actor.inventory = { ...state.inventory };
  if (profile.descriptors && typeof profile.descriptors === "object") actor.descriptors = { ...(actor.descriptors || {}), ...profile.descriptors };
  if (state.descriptors && typeof state.descriptors === "object") actor.descriptors = { ...(actor.descriptors || {}), ...state.descriptors };
  if (state.health) actor.descriptors = { ...(actor.descriptors || {}), health: text(state.health) };
  if (state.sanity) actor.descriptors = { ...(actor.descriptors || {}), sanity: text(state.sanity) };
  if (state.satiety) actor.descriptors = { ...(actor.descriptors || {}), satiety: text(state.satiety) };
  if (entry.lifecycleState) actor.lifecycleState = entry.lifecycleState;
  if (entry.deadAt !== undefined) actor.deadAt = entry.deadAt;
  if (entry.deathCause !== undefined) actor.deathCause = text(entry.deathCause);
  if (entry.deathLocation !== undefined) actor.deathLocation = text(entry.deathLocation);
  return actor;
}

export function promoteTemporaryActor(world, entry, { at = world?.time ?? 0 } = {}) {
  if (!world || !entry?.id) return null;
  if (!["actor", "character"].includes(entry.kind)) return null;
  world.actors = Array.isArray(world.actors) ? world.actors : [];
  const existing = world.actors.find((actor) => actor.id === entry.id);
  if (existing) {
    mergeActorState(existing, entry);
    entry.promotedActorId = existing.id;
    syncActorObjectInstance(world, existing, { at });
    syncInventoryInstances(world, existing, { at });
    return existing;
  }
  const actor = actorFromTemporaryEntry(entry, { fallbackLocation: world.meta?.location || "" });
  if (!actor.id) return null;
  world.actors.push(actor);
  entry.promotedActorId = actor.id;
  syncActorObjectInstance(world, actor, { at });
  syncInventoryInstances(world, actor, { at });
  return actor;
}

export function syncTemporaryActors(world, { at = world?.time ?? 0 } = {}) {
  const created = [];
  for (const entry of world?.tempWorldbook?.entries || []) {
    const actor = promoteTemporaryActor(world, entry, { at });
    if (actor && !created.includes(actor)) created.push(actor);
  }
  return created;
}
