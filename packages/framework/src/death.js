import { appendTimelineEvent } from "./timeline.js";
import { appendObjectEvent, syncActorObjectInstance, syncInventoryInstances } from "./object-instances.js";
import { archiveObjectLifecycle } from "./lifecycle.js";
import { getItemMachineState, setItemMachineState } from "./item-state.js";

function text(value, fallback = "") {
  return String(value ?? fallback).trim();
}

export function killActor(world, actorOrId, { cause = "处决", site = "", at = world?.time ?? 0, recoverability = "almost-none" } = {}) {
  if (!world) return null;
  const actor = typeof actorOrId === "string"
    ? (world.actors || []).find((item) => item.id === actorOrId || item.name === actorOrId)
    : actorOrId;
  if (!actor?.id) return null;
  if (actor.lifecycleState === "dead") return actor;
  const deathAt = Number(at) || Number(world.time) || 0;
  const deathSite = text(site || actor.location);
  actor.lifecycleState = "dead";
  actor.deadAt = deathAt;
  actor.deathCause = text(cause, "死亡");
  actor.deathLocation = deathSite;
  actor.conditions = [...new Set([...(actor.conditions || []), "死亡"])];
  actor.descriptors = { ...(actor.descriptors || {}), health: "已死亡" };
  actor.flags = { ...(actor.flags || {}), dead: true };
  actor.vitals = { ...(actor.vitals || { maxHealth: 100, health: 100 }), health: 0 };
  syncInventoryInstances(world, actor, { at: deathAt });
  const items = Object.values(world.objectInstances || {}).filter((item) => item?.kind === "item" && item.ownerId === actor.id && item.destroyedAt == null);
  for (const item of items) {
    const machine = getItemMachineState(world, item) || {};
    item.ownerId = "";
    item.location = deathSite;
    setItemMachineState(world, item, {
      ...machine,
      recovery: {
        status: "scattered",
        recoverability: text(recoverability, "almost-none"),
        site: deathSite,
        at: deathAt,
        cause: actor.deathCause
      }
    });
    try {
      appendObjectEvent(world, item.id, {
        id: `item-scattered-${item.id}-${deathAt}`,
        kind: "item-scattered",
        at: deathAt,
        status: "occurred",
        place: deathSite,
        payload: { objectId: item.id, from: actor.id, site: deathSite, recoverability }
      }, { at: deathAt });
    } catch (_) {}
  }
  actor.inventory = {};
  const actorObject = syncActorObjectInstance(world, actor, { at: deathAt });
  if (actorObject) {
    actorObject.lifecycleState = "destroyed";
    actorObject.destroyedAt = deathAt;
    archiveObjectLifecycle(world, actorObject, { state: "destroyed", reason: actor.deathCause, at: deathAt });
  }
  try {
    appendTimelineEvent(world, {
      id: `actor-death-${actor.id}-${deathAt}`,
      kind: "actor-death",
      at: deathAt,
      place: deathSite,
      participants: [actor.id],
      payload: { actorId: actor.id, name: actor.name, cause: actor.deathCause, site: deathSite }
    }, { allowPast: true });
  } catch (_) {}
  return actor;
}
