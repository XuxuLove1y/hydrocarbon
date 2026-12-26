function emptyStates() {
  return { player: { actorId: "", items: {} }, actors: {}, scene: {}, sealed: {}, destroyed: {} };
}

export function ensureItemStates(world) {
  if (!world.itemStates || typeof world.itemStates !== "object") world.itemStates = emptyStates();
  if (!world.itemStates.player || typeof world.itemStates.player !== "object") world.itemStates.player = { actorId: "", items: {} };
  if (!world.itemStates.player.items || typeof world.itemStates.player.items !== "object") world.itemStates.player.items = {};
  if (!world.itemStates.actors || typeof world.itemStates.actors !== "object") world.itemStates.actors = {};
  if (!world.itemStates.scene || typeof world.itemStates.scene !== "object") world.itemStates.scene = {};
  if (!world.itemStates.sealed || typeof world.itemStates.sealed !== "object") world.itemStates.sealed = {};
  if (!world.itemStates.destroyed || typeof world.itemStates.destroyed !== "object") world.itemStates.destroyed = {};
  return world.itemStates;
}

export function setControlledActor(world, actorId) {
  ensureItemStates(world);
  world.meta = world.meta || {};
  world.meta.controlledActorId = String(actorId || "");
  world.itemStates.player.actorId = String(actorId || "");
  return world.itemStates.player.actorId;
}


export function switchControlledActor(world, actorId) {
  ensureItemStates(world);
  const next = String(actorId || "");
  const previous = String(world.meta?.controlledActorId || world.itemStates.player.actorId || "");
  if (!next || previous === next) {
    setControlledActor(world, next || previous);
    return world.itemStates.player;
  }
  if (previous) {
    world.itemStates.actors[previous] = world.itemStates.actors[previous] || { items: {} };
    world.itemStates.actors[previous].items = world.itemStates.actors[previous].items || {};
    for (const [id, machine] of Object.entries(world.itemStates.player.items || {})) {
      world.itemStates.actors[previous].items[id] = machine;
    }
    world.itemStates.player.items = {};
  }
  const incoming = world.itemStates.actors[next]?.items || {};
  world.itemStates.player.items = { ...incoming };
  delete world.itemStates.actors[next];
  setControlledActor(world, next);
  return world.itemStates.player;
}

export function itemStateScope(world, item) {
  ensureItemStates(world);
  const ownerId = String(item?.ownerId || "");
  const controlled = String(world.meta?.controlledActorId || world.itemStates.player.actorId || "");
  if (ownerId && controlled && ownerId === controlled) return { bucket: "player", key: "player" };
  if (ownerId) return { bucket: "actors", key: ownerId };
  return { bucket: "scene", key: String(item?.location || "unknown") };
}

function bucketFor(world, scope) {
  if (scope.bucket === "player") return world.itemStates.player.items;
  if (scope.bucket === "actors") return world.itemStates.actors[scope.key]?.items || null;
  return world.itemStates.scene[scope.key]?.items || null;
}

function removeMachine(world, id) {
  delete world.itemStates.player.items[id];
  for (const holder of Object.values(world.itemStates.actors)) if (holder?.items) delete holder.items[id];
  for (const holder of Object.values(world.itemStates.scene)) if (holder?.items) delete holder.items[id];
}

function putMachine(world, item, state) {
  ensureItemStates(world);
  const scope = itemStateScope(world, item);
  if (!state) return null;
  let bucket = null;
  if (scope.bucket === "player") bucket = world.itemStates.player.items;
  else if (scope.bucket === "actors") {
    world.itemStates.actors[scope.key] = world.itemStates.actors[scope.key] || { items: {} };
    world.itemStates.actors[scope.key].items = world.itemStates.actors[scope.key].items || {};
    bucket = world.itemStates.actors[scope.key].items;
  } else {
    world.itemStates.scene[scope.key] = world.itemStates.scene[scope.key] || { items: {} };
    world.itemStates.scene[scope.key].items = world.itemStates.scene[scope.key].items || {};
    bucket = world.itemStates.scene[scope.key].items;
  }
  bucket[item.id] = { state: { ...(state || {}) }, updatedAt: Number(world.time) || 0 };
  return bucket[item.id];
}

export function getItemMachineState(world, item) {
  if (!item?.id) return null;
  ensureItemStates(world);
  if (item.lifecycleState && item.lifecycleState !== "active") return null;
  const scope = itemStateScope(world, item);
  const bucket = bucketFor(world, scope);
  const existing = bucket?.[item.id];
  if (existing?.state) return existing.state;
  if (item.state?.container) {
    const state = { container: item.state.container };
    putMachine(world, item, state);
    delete item.state.container;
    return state;
  }
  return null;
}

export function setItemMachineState(world, item, state) {
  if (!item?.id) return null;
  ensureItemStates(world);
  removeMachine(world, item.id);
  if (!state) return null;
  if (item.state?.container) delete item.state.container;
  return putMachine(world, item, state);
}

export function moveItemMachineState(world, item, previousOwner = "", previousLocation = "") {
  if (!item?.id) return null;
  ensureItemStates(world);
  const previous = previousOwner || previousLocation
    ? (() => {
        const scope = previousOwner && previousOwner === (world.meta?.controlledActorId || world.itemStates.player.actorId)
          ? { bucket: "player", key: "player" }
          : previousOwner ? { bucket: "actors", key: previousOwner } : { bucket: "scene", key: previousLocation || "unknown" };
        return bucketFor(world, scope)?.[item.id]?.state || null;
      })()
    : (bucketFor(world, itemStateScope(world, item))?.[item.id]?.state || null);
  if (!previous) return null;
  removeMachine(world, item.id);
  return putMachine(world, item, previous);
}

export function deleteItemMachineState(world, item) {
  if (!item?.id) return;
  ensureItemStates(world);
  removeMachine(world, item.id);
}

function archiveItemState(world, item, state, kind, reason = "", at = world?.time ?? 0) {
  const scope = itemStateScope(world, item);
  world.itemStates[kind][item.id] = {
    id: item.id,
    kind: "item",
    name: item.name || item.id,
    ownerId: item.ownerId || "",
    location: item.location || "",
    scope: { bucket: scope.bucket, key: scope.key },
    state: state ? { ...state } : null,
    at: Number(at) || 0,
    reason: String(reason || "")
  };
}

export function seekSealedItemMachineState(world, item) {
  if (!item?.id) return null;
  ensureItemStates(world);
  return world.itemStates.sealed[item.id] || null;
}

export function seekDestroyedItemMachineState(world, item) {
  if (!item?.id) return null;
  ensureItemStates(world);
  return world.itemStates.destroyed[item.id] || null;
}

export function sealItemMachineState(world, item, { reason = "", at = world?.time ?? 0 } = {}) {
  if (!item?.id) return null;
  ensureItemStates(world);
  if (item.lifecycleState === "destroyed") return null;
  const state = getItemMachineState(world, item);
  removeMachine(world, item.id);
  archiveItemState(world, item, state, "sealed", reason, at);
  item.lifecycleState = "sealed";
  item.sealedAt = Number(at) || 0;
  item.sealedReason = String(reason || "");
  return world.itemStates.sealed[item.id];
}

export function unsealItemMachineState(world, item) {
  if (!item?.id) return null;
  ensureItemStates(world);
  const archived = world.itemStates.sealed[item.id] || null;
  delete world.itemStates.sealed[item.id];
  if (archived?.state) putMachine(world, item, archived.state);
  item.lifecycleState = "active";
  delete item.sealedAt;
  delete item.sealedReason;
  return archived;
}

export function destroyItemMachineState(world, item, { reason = "", at = world?.time ?? 0 } = {}) {
  if (!item?.id) return null;
  ensureItemStates(world);
  const state = getItemMachineState(world, item);
  removeMachine(world, item.id);
  archiveItemState(world, item, state, "destroyed", reason, at);
  item.lifecycleState = "destroyed";
  item.destroyedAt = Number(at) || 0;
  item.destroyedReason = String(reason || "");
  return world.itemStates.destroyed[item.id];
}

export function migrateItemStates(world, controlledActorId = "") {
  ensureItemStates(world);
  if (controlledActorId) setControlledActor(world, controlledActorId);
  for (const item of Object.values(world.objectInstances || {})) {
    if (item?.kind !== "item" || item.destroyedAt != null) continue;
    if (item.state?.container) {
      const existing = bucketFor(world, itemStateScope(world, item))?.[item.id]?.state;
      putMachine(world, item, { ...(existing || {}), container: item.state.container });
      delete item.state.container;
    }
  }
  return world.itemStates;
}
