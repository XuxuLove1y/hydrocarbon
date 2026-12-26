export function ensureObjectLifecycles(world) {
  if (!world.objectLifecycles || typeof world.objectLifecycles !== "object") world.objectLifecycles = {};
  return world.objectLifecycles;
}

export function archiveObjectLifecycle(world, object, { state = "sealed", reason = "", at = world?.time ?? 0 } = {}) {
  if (!object?.id) return null;
  ensureObjectLifecycles(world);
  world.objectLifecycles[object.id] = {
    id: object.id,
    kind: object.kind || "object",
    name: object.name || object.id,
    state,
    at: Number(at) || 0,
    reason: String(reason || ""),
    snapshot: JSON.parse(JSON.stringify({
      id: object.id,
      kind: object.kind,
      name: object.name,
      ownerId: object.ownerId || "",
      location: object.location || "",
      state: object.state || {},
      memory: object.memory || {},
      relations: object.relations || {},
      facets: object.facets || {}
    }))
  };
  return world.objectLifecycles[object.id];
}

export function restoreObjectLifecycle(world, object) {
  if (!object?.id) return null;
  ensureObjectLifecycles(world);
  const archived = world.objectLifecycles[object.id] || null;
  delete world.objectLifecycles[object.id];
  return archived;
}

export function getObjectLifecycle(world, objectId) {
  ensureObjectLifecycles(world);
  return world.objectLifecycles[objectId] || null;
}
