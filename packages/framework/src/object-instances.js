import { normalizeEntityState } from "./entity-state.js";
import { appendTimelineEvent } from "./timeline.js";
import { destroyItemMachineState, setItemMachineState } from "./item-state.js";

function text(value, fallback = "") {
  return String(value ?? fallback).trim();
}

function objectInstances(world) {
  if (!world || typeof world !== "object") throw new Error("world is required");
  if (!world.objectInstances || typeof world.objectInstances !== "object") world.objectInstances = {};
  return world.objectInstances;
}

export function normalizeObjectInstance(raw = {}, now = 0) {
  const source = raw && typeof raw === "object" ? raw : {};
  const entity = normalizeEntityState(source);
  const createdAt = Number(source.createdAt ?? source.at ?? now);
  return {
    ...entity,
    id: text(source.id || entity.id),
    kind: text(source.kind, "object"),
    name: text(source.name || entity.name, "未命名物件"),
    description: text(source.description || source.profile?.description),
    createdAt: Number.isFinite(createdAt) ? createdAt : Number(now) || 0,
    destroyedAt: source.destroyedAt === undefined || source.destroyedAt === null ? null : Number(source.destroyedAt) || null,
    sealedAt: source.sealedAt === undefined || source.sealedAt === null ? null : Number(source.sealedAt) || null,
    lifecycleState: ["active", "sealed", "destroyed"].includes(source.lifecycleState) ? source.lifecycleState : (source.destroyedAt != null ? "destroyed" : (source.sealedAt != null ? "sealed" : "active")),
    ownerId: text(source.ownerId || source.owner),
    location: text(source.location || source.place),
    containerId: text(source.containerId)
  };
}

export function registerObjectInstance(world, raw, { at = world?.time ?? 0, record = true } = {}) {
  const instances = objectInstances(world);
  const instance = normalizeObjectInstance(raw, at);
  if (!instance.id) throw new Error("object instance id is required");
  if (instances[instance.id]) return instances[instance.id];
  instances[instance.id] = instance;
  if (record) {
    appendTimelineEvent(world, {
      id: `object-created-${instance.id}`,
      kind: "object-created",
      at: Number(at) || 0,
      status: "occurred",
      place: instance.location || "",
      participants: instance.ownerId ? [instance.ownerId] : [],
      visibility: [],
      objectIds: [instance.id],
      payload: { instance }
    }, { allowPast: true });
  }
  return instance;
}

export function itemObjectId(actorId, name, index = 1) {
  return `item:${actorId}:${name}:${index}`;
}

export function initializeObjectInstances(world, { record = true, at } = {}) {
  const time = at ?? world?.meta?.initialTime ?? world?.time ?? 0;
  const instances = objectInstances(world);
  for (const object of world.objects || []) {
    if (!object?.id) continue;
    if (!instances[object.id]) {
      registerObjectInstance(world, {
        id: object.id,
        kind: "object",
        name: object.name || object.id,
        tags: object.tags,
        description: object.description || object.profile?.description || "",
        ownerId: object.owner || "",
        state: object.state,
        createdAt: time
      }, { at: time, record });
    }
  }
  for (const actor of world.actors || []) {
    const actorId = actor.id || "actor";
    const actorInstanceId = `actor:${actorId}`;
    if (!instances[actorInstanceId]) {
      registerObjectInstance(world, {
        id: actorInstanceId,
        kind: "actor",
        name: actor.name || actorId,
        ownerId: actorId,
        location: actor.location,
        state: { conditions: actor.conditions || [] },
        createdAt: time
      }, { at: time, record });
    }
    const counts = actor.inventory || {};
    for (const [name, value] of Object.entries(counts)) {
      const count = Math.max(0, Number(value) || 0);
      const existing = Object.values(instances).filter((item) => item.kind === "item" && item.ownerId === actorId && item.name === name).length;
      let missing = Math.max(0, count - existing);
      let index = 1;
      while (missing > 0) {
        const id = itemObjectId(actorId, name, index++);
        if (instances[id]) continue;
        registerObjectInstance(world, {
          id,
          kind: "item",
          name,
          ownerId: actorId,
          location: actor.location,
          createdAt: time
        }, { at: time, record });
        missing -= 1;
      }
    }
  }
  for (const place of world.places || []) {
    if (!place?.id) continue;
    const id = `place:${place.id}`;
    if (!instances[id]) registerObjectInstance(world, { id, kind: "place", name: place.name || place.id, location: place.name || place.id, state: place.state, createdAt: time }, { at: time, record });
    const doorId = `door:${place.id}`;
    if (!instances[doorId]) {
      registerObjectInstance(world, {
        id: doorId,
        kind: "door",
        name: `进出${place.name || place.id}的门`,
        ownerId: "",
        location: place.name || place.id,
        createdAt: time,
        state: { open: false, locked: Boolean(place.locked), target: place.id }
      }, { at: time, record });
    }
    const lockId = `lock:${place.id}`;
    if (!instances[lockId]) {
      registerObjectInstance(world, {
        id: lockId,
        kind: "lock",
        name: `${place.name || place.id}的门锁`,
        ownerId: doorId,
        location: place.name || place.id,
        createdAt: time,
        state: { locked: Boolean(place.locked), doorId }
      }, { at: time, record });
    }
  }
  for (const venue of world.venues || []) {
    if (!venue?.id) continue;
    const id = `venue:${venue.id}`;
    if (!instances[id]) registerObjectInstance(world, { ...venue, id, kind: venue.kind || "venue", createdAt: time }, { at: time, record });
  }
  for (const entry of world.tempWorldbook?.entries || []) {
    if (!entry?.id) continue;
    const id = `temp:${entry.id}`;
    if (!instances[id]) registerObjectInstance(world, { ...entry, id, kind: entry.kind || "temp", createdAt: entry.firstSeenAtWorldTime ?? time }, { at: entry.firstSeenAtWorldTime ?? time, record });
  }
  for (const entity of world.entities || []) {
    if (!entity?.id) continue;
    const id = `entity:${entity.id}`;
    if (!instances[id]) registerObjectInstance(world, { ...entity, id, kind: entity.kind || "entity", createdAt: time }, { at: time, record });
  }
  return instances;
}

function activeItemInstances(world, actorId, name) {
  const instances = objectInstances(world);
  return Object.values(instances)
    .filter((item) => item.kind === "item" && item.ownerId === actorId && item.name === name && item.destroyedAt == null && item.lifecycleState !== "sealed")
    .sort((a, b) => String(a.id).localeCompare(String(b.id), undefined, { numeric: true }));
}

function nextItemIndex(world, actorId, name) {
  const instances = objectInstances(world);
  let max = 0;
  for (const item of Object.values(instances)) {
    if (item.kind !== "item" || item.ownerId !== actorId || item.name !== name) continue;
    const index = Number(String(item.id).split(":").pop());
    if (Number.isFinite(index)) max = Math.max(max, index);
  }
  return max + 1;
}

export function syncInventoryInstances(world, actor, { at = world?.time ?? 0, record = true } = {}) {
  if (!actor?.id) return;
  const actorId = actor.id;
  const inventory = actor.inventory || {};
  const names = new Set(Object.keys(inventory));
  const instances = objectInstances(world);
  for (const item of Object.values(instances)) {
    if (item.kind === "item" && item.ownerId === actorId) names.add(item.name);
  }
  for (const name of names) {
    const desired = Math.max(0, Number(inventory[name]) || 0);
    const active = activeItemInstances(world, actorId, name);
    if (active.length < desired) {
      let index = nextItemIndex(world, actorId, name);
      for (let count = active.length; count < desired; count++) {
        registerObjectInstance(world, {
          id: itemObjectId(actorId, name, index++),
          kind: "item",
          name,
          ownerId: actorId,
          location: actor.location || "",
          createdAt: at
        }, { at, record });
      }
    } else if (active.length > desired) {
      const extras = active.slice(desired);
      for (const item of extras) {
        item.destroyedAt = Number(at) || 0;
        destroyItemMachineState(world, item, { reason: "inventory-removed", at });
        if (record) {
          appendObjectEvent(world, item.id, {
            id: `object-destroyed-${item.id}-${Number(at) || 0}`,
            kind: "object-destroyed",
            at: Number(at) || 0,
            status: "occurred",
            place: item.location || "",
            payload: { objectId: item.id, name: item.name, reason: "inventory-removed" }
          }, { at });
        }
      }
    }
  }
  return instances;
}

function orderItemId(orderId, index) {
  return `order-item:${orderId}:${index}`;
}

export function createOrderItemInstances(world, order, { at = order?.orderedAt ?? world?.time ?? 0 } = {}) {
  if (!order?.id || !order.item) return [];
  const quantity = Math.max(1, Number(order.quantity) || 1);
  const ids = [];
  for (let index = 1; index <= quantity; index++) {
    const id = orderItemId(order.id, index);
    ids.push(id);
    if (world.objectInstances?.[id]) continue;
    registerObjectInstance(world, {
      id,
      kind: "item",
      name: order.item,
      ownerId: "",
      location: order.shopName || "商店",
      createdAt: Number(at) || 0,
      state: { orderId: order.id, shopId: order.shopId || "", status: "ordered", itemClass: order.itemClass || "" }
    }, { at, record: true });
  }
  order.itemInstanceIds = ids;
  return ids;
}

export function markOrderItemsDelivered(world, order, { at = order?.deliveredAt ?? world?.time ?? 0 } = {}) {
  const ids = order?.itemInstanceIds || [];
  for (const id of ids) {
    const item = world.objectInstances?.[id];
    if (!item || item.destroyedAt != null) continue;
    item.location = "待确认";
    item.state = { ...(item.state || {}), status: "delivered" };
    appendObjectEvent(world, id, {
      id: `object-delivered-${id}-${Number(at) || 0}`,
      kind: "object-modified",
      at: Number(at) || 0,
      status: "occurred",
      place: "待确认",
      payload: { objectId: id, status: "delivered", orderId: order.id }
    }, { at });
  }
}

export function transferOrderItemsToActor(world, order, actor, { at = world?.time ?? 0 } = {}) {
  const ids = order?.itemInstanceIds?.length ? order.itemInstanceIds : createOrderItemInstances(world, order, { at });
  for (const id of ids) {
    const item = world.objectInstances?.[id];
    if (!item || item.destroyedAt != null) continue;
    item.ownerId = actor?.id || "";
    item.location = actor?.location || "";
    item.state = { ...(item.state || {}), status: "confirmed" };
    appendObjectEvent(world, id, {
      id: `object-transferred-${id}-${Number(at) || 0}`,
      kind: "object-transferred",
      at: Number(at) || 0,
      status: "occurred",
      place: actor?.location || "",
      participants: [actor?.id || ""],
      payload: { objectId: id, from: order.shopId || order.shopName || "", to: actor?.id || "", orderId: order.id }
    }, { at });
  }
  return ids;
}

function offerObjectId(venueId, name) {
  return `offer:${venueId}:${name}`;
}

export function syncShopOffers(world, venue, items = [], { at = world?.time ?? 0 } = {}) {
  if (!venue?.id) return [];
  const ids = [];
  for (const item of Array.isArray(items) ? items : []) {
    const name = String(item?.name || "").trim();
    if (!name) continue;
    const id = offerObjectId(venue.id, name);
    ids.push(id);
    const state = {
      price: Math.max(0, Number(item.price) || 0),
      currency: item.currency || venue.commerce?.currency || "通用币",
      itemClass: item.itemClass || "",
      note: item.note || "",
      tag: item.tag || "",
      lastSeenAt: Number(at) || 0,
      venueId: venue.id
    };
    const previous = world.objectInstances?.[id];
    if (!previous) {
      registerObjectInstance(world, {
        id,
        kind: "offer",
        name,
        ownerId: venue.id,
        location: venue.name || "",
        createdAt: at,
        state
      }, { at, record: true });
      continue;
    }
    if (JSON.stringify(previous.state || {}) === JSON.stringify(state)) continue;
    previous.state = state;
    appendObjectEvent(world, id, {
      id: `object-modified-${id}-${Number(at) || 0}`,
      kind: "object-modified",
      at: Number(at) || 0,
      status: "occurred",
      place: venue.name || "",
      payload: { objectId: id, venueId: venue.id, offer: state }
    }, { at });
  }
  return ids;
}

export function syncActorObjectInstance(world, actor, { at = world?.time ?? 0 } = {}) {
  if (!actor?.id) return null;
  const id = `actor:${actor.id}`;
  const state = {
    conditions: actor.conditions || [],
    descriptors: actor.descriptors || {},
    stats: actor.stats || {},
    flags: actor.flags || {}
  };
  const previous = world.objectInstances?.[id];
  if (!previous) {
    return registerObjectInstance(world, {
      id,
      kind: "actor",
      name: actor.name || actor.id,
      ownerId: actor.id,
      location: actor.location || "",
      state,
      createdAt: at
    }, { at, record: true });
  }
  const locationChanged = (previous.location || "") !== (actor.location || "");
  const stateChanged = JSON.stringify(previous.state || {}) !== JSON.stringify(state);
  previous.name = actor.name || previous.name;
  previous.location = actor.location || "";
  previous.state = state;
  if (locationChanged) {
    appendObjectEvent(world, id, {
      id: `object-moved-${id}-${Number(at) || 0}`,
      kind: "object-moved",
      at: Number(at) || 0,
      status: "occurred",
      place: actor.location || "",
      payload: { objectId: id, location: actor.location || "" }
    }, { at });
  }
  if (stateChanged) {
    appendObjectEvent(world, id, {
      id: `object-modified-${id}-${Number(at) || 0}`,
      kind: "object-modified",
      at: Number(at) || 0,
      status: "occurred",
      place: actor.location || "",
      payload: { objectId: id, state }
    }, { at });
  }
  return previous;
}

export function syncTemporaryObjectInstance(world, entity, { at = world?.time ?? 0 } = {}) {
  if (!entity?.id) return null;
  const id = `temp:${entity.id}`;
  const previous = world.objectInstances?.[id];
  if (!previous) {
    return registerObjectInstance(world, {
      ...entity,
      id,
      kind: entity.kind || "temp",
      name: entity.name || entity.id,
      createdAt: entity.firstSeenAtWorldTime ?? at
    }, { at: entity.firstSeenAtWorldTime ?? at, record: true });
  }
  const state = {
    profile: entity.profile || {},
    state: entity.state || {},
    memory: entity.memory || {},
    relations: entity.relations || {},
    facets: entity.facets || {}
  };
  const previousState = {
    profile: previous.profile || {},
    state: previous.state || {},
    memory: previous.memory || {},
    relations: previous.relations || {},
    facets: previous.facets || {}
  };
  const changed = JSON.stringify(previousState) !== JSON.stringify(state)
    || previous.location !== (entity.location || "");
  previous.name = text(entity.name || previous.name);
  if (text(entity.description)) previous.description = text(entity.description);
  if (text(entity.ownerId)) previous.ownerId = text(entity.ownerId);
  if (entity.image) previous.image = entity.image;
  if (entity.visual && typeof entity.visual === "object") previous.visual = entity.visual;
  previous.profile = entity.profile || {};
  previous.state = entity.state || {};
  previous.memory = entity.memory || {};
  previous.relations = entity.relations || {};
  previous.facets = entity.facets || {};
  previous.location = entity.location || "";
  if (changed) {
    appendObjectEvent(world, id, {
      id: `object-modified-${id}-${Number(at) || 0}`,
      kind: "object-modified",
      at: Number(at) || 0,
      status: "occurred",
      place: entity.location || "",
      payload: { objectId: id, entityId: entity.id }
    }, { at });
  }
  return previous;
}

export function syncObjectProjections(world) {
  if (!world || typeof world !== "object") return world;
  const instances = Object.values(world.objectInstances || {});
  const actorIds = new Set((world.actors || []).map((actor) => actor?.id).filter(Boolean));
  for (const instance of instances) {
    if (instance.kind !== "item" || !instance.ownerId || !actorIds.has(instance.ownerId) || instance.destroyedAt == null) continue;
    if (instance.destroyedReason !== "inventory-removed" || Number(instance.createdAt) !== Number(instance.destroyedAt)) continue;
    const claimed = (world.log || []).some((entry) => entry?.kind === "effect" && String(entry.text || "").includes(instance.name) && /(收进|装进|放入|塞进).*(背包|包里)/.test(String(entry.text || "")));
    const active = instances.some((item) => item !== instance && item.kind === "item" && item.ownerId === instance.ownerId && item.name === instance.name && item.destroyedAt == null);
    if (!claimed || active) continue;
    instance.destroyedAt = null;
    instance.lifecycleState = "active";
    delete instance.destroyedReason;
    instance.promotedFromObjectAt = Number(instance.createdAt) || 0;
  }
  for (const instance of instances) {
    if (instance.kind !== "object" || !instance.ownerId || !actorIds.has(instance.ownerId) || instance.destroyedAt != null) continue;
    instance.kind = "item";
    if (instance.promotedFromObjectAt == null) instance.promotedFromObjectAt = Number(world.time) || 0;
    if (instance.state?.container) {
      setItemMachineState(world, instance, { container: instance.state.container });
      delete instance.state.container;
    }
  }
  const previousObjects = Array.isArray(world.objects) ? world.objects : [];
  const previousById = new Map(previousObjects.map((item) => [item?.id, item]));
  const projectedObjects = [];
  for (const instance of instances) {
    if (instance.kind !== "object" || instance.destroyedAt != null) continue;
    const previous = previousById.get(instance.id) || {};
    projectedObjects.push({
      ...previous,
      id: instance.id,
      name: instance.name || previous.name || instance.id,
      description: instance.description || previous.description || instance.profile?.description || "",
      tags: instance.tags || previous.tags || [],
      state: { ...(previous.state || {}), ...(instance.state || {}) }
    });
  }
  world.objects = projectedObjects;
  for (const actor of world.actors || []) {
    const counts = {};
    for (const instance of instances) {
      if (instance.kind !== "item" || instance.ownerId !== actor.id || instance.destroyedAt != null) continue;
      counts[instance.name] = (counts[instance.name] || 0) + 1;
    }
    actor.inventory = counts;
  }
  return world;
}

export function objectTimeline(world, objectId, { until } = {}) {
  const limit = until === undefined ? Infinity : Number(until);
  return (world.timeline || []).filter((event) => Array.isArray(event.objectIds) && event.objectIds.includes(objectId) && Number(event.at) <= limit);
}

export function appendObjectEvent(world, objectId, event, { at = world?.time ?? 0 } = {}) {
  return appendTimelineEvent(world, {
    ...event,
    at: event.at ?? at,
    objectIds: [...new Set([...(event.objectIds || []), objectId])],
    status: event.status || (Number(event.at ?? at) <= Number(world.time || 0) ? "occurred" : "scheduled")
  }, { allowPast: true });
}
