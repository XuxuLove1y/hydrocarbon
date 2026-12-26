import { clone } from "./utils.js";
import { normalizeVenue } from "./venue.js";
import { normalizeEntityState } from "./entity-state.js";
import { createSaveTree } from "./save-tree.js";
import { initializeObjectInstances } from "./object-instances.js";
import { syncWorldCharacterStates } from "./character-state.js";

export function createActor(input = {}) {
  const character = input.character && typeof input.character === "object" ? clone(input.character) : undefined;
  return {
    ...(character ? { character } : {}),
    ...(input.persistence ? { persistence: input.persistence } : {}),
    ...(input.temporary === true ? { temporary: true } : {}),
    ...(input.intentPolicy ? { intentPolicy: String(input.intentPolicy) } : {}),
    ...(Array.isArray(input.intentTrigger) ? { intentTrigger: clone(input.intentTrigger) } : {}),
    ...(input.intentEveryMinutes !== undefined ? { intentEveryMinutes: Math.max(0, Number(input.intentEveryMinutes) || 0) } : {}),
    id: String(input.id || ""),
    name: String(input.name || input.id || "Actor"),
    kind: ["player", "npc", "companion", "system"].includes(input.kind) ? input.kind : "npc",
    aliases: Array.isArray(input.aliases) ? input.aliases.map(String) : [],
    location: String(input.location || ""),
    tags: Array.isArray(input.tags) ? [...input.tags] : [],
    stats: { ...(input.stats || {}) },
    resources: { ...(input.resources || {}) },
    conditions: Array.isArray(input.conditions) ? [...input.conditions] : [],
    reputation: { public: 50, department: 50, local: 50, ...(input.reputation || {}) },
    descriptors: { health: "健康", sanity: "稳定", satiety: "正常", ...(input.descriptors || {}) },
    flags: { ...(input.flags || {}) },
    inventory: { ...(input.inventory || {}) },
    relations: { ...(input.relations || {}) },
    vitals: { health: Math.max(0, Math.min(100, Number(input.vitals?.health ?? 100) || 0)), maxHealth: Math.max(1, Number(input.vitals?.maxHealth ?? 100) || 100) },
    lifecycleState: ["alive", "dead"].includes(input.lifecycleState) ? input.lifecycleState : (input.deadAt != null ? "dead" : "alive"),
    deadAt: input.deadAt === undefined || input.deadAt === null ? null : Number(input.deadAt) || null,
    deathCause: String(input.deathCause || ""),
    deathLocation: String(input.deathLocation || "")
  };
}

export function createObject(input = {}) {
  return {
    id: String(input.id || ""),
    name: String(input.name || input.id || "Object"),
    tags: Array.isArray(input.tags) ? [...input.tags] : [],
    locked: Boolean(input.locked ?? input.state?.locked),
    state: { ...(input.state || {}) },
    owner: input.owner || null
  };
}

export function createPlace(input = {}) {
  return {
    id: String(input.id || ""),
    name: String(input.name || input.id || "Place"),
    tags: Array.isArray(input.tags) ? [...input.tags] : [],
    locked: Boolean(input.locked ?? input.state?.locked),
    state: { ...(input.state || {}) }
  };
}

export function createWorld(input = {}) {
  const actors = (input.actors || []).map(createActor);
  const objects = (input.objects || []).map(createObject);
  const places = (input.places || []).map(createPlace);
  const ids = new Set();
  for (const item of [...actors, ...objects, ...places]) {
    if (!item.id) throw new Error("entity id is required");
    if (ids.has(item.id)) throw new Error("duplicate entity id: " + item.id);
    ids.add(item.id);
  }
  const world = {
    id: String(input.id || "world"),
    time: Number(input.time) || 0,
    actors,
    objects,
    places,
    venues: (input.venues || []).map((venue) => normalizeVenue(venue)),
    activeShopId: String(input.activeShopId || ""),
    tempWorldbook: input.tempWorldbook && typeof input.tempWorldbook === "object" ? { schemaVersion: 1, entries: Array.isArray(input.tempWorldbook.entries) ? [...input.tempWorldbook.entries] : [] } : { schemaVersion: 1, entries: [] },
    orders: Array.isArray(input.orders) ? clone(input.orders) : [],
    automations: Array.isArray(input.automations) ? clone(input.automations) : [],
    timeline: Array.isArray(input.timeline) ? clone(input.timeline) : [],
    pendingEvents: Array.isArray(input.pendingEvents) ? clone(input.pendingEvents) : [],
    actorIntents: Array.isArray(input.actorIntents) ? clone(input.actorIntents) : [],
    intentRules: Array.isArray(input.intentRules) ? clone(input.intentRules) : [],
    commitments: Array.isArray(input.commitments) ? clone(input.commitments) : [],
    saveTree: (input.saveTree || input.timeTree) && typeof (input.saveTree || input.timeTree) === "object" ? clone(input.saveTree || input.timeTree) : createSaveTree("root", Number(input.time) || 0),
    debts: Array.isArray(input.debts) ? clone(input.debts) : [],
    entities: (input.entities || []).map((entity) => normalizeEntityState(entity)),
    injuries: Array.isArray(input.injuries) ? clone(input.injuries) : [],
    itemStates: input.itemStates && typeof input.itemStates === "object" ? clone(input.itemStates) : { player: { actorId: "", items: {} }, actors: {}, scene: {} },
    objectLifecycles: input.objectLifecycles && typeof input.objectLifecycles === "object" ? clone(input.objectLifecycles) : {},
    actorKnowledge: input.actorKnowledge && typeof input.actorKnowledge === "object" ? clone(input.actorKnowledge) : {},
    flags: { ...(input.flags || {}) },
    meta: { initialTime: Number(input.time) || 0, ...(input.meta || {}) },
    calendar: {
      weekdayOffset: 0,
      weekdays: ["星期一", "星期二", "星期三", "星期四", "星期五", "星期六", "星期日"],
      holidays: [],
      ...(input.calendar && typeof input.calendar === "object" ? input.calendar : {})
    },
    events: Array.isArray(input.events) ? clone(input.events) : [],
    log: Array.isArray(input.log) ? clone(input.log) : []
  };
  syncWorldCharacterStates(world);
  initializeObjectInstances(world, { at: world.meta.initialTime, record: true });
  return world;
}

export function getActor(state, id) {
  return state.actors.find((actor) => actor.id === id) || null;
}

export function getObject(state, id) {
  return state.objects.find((object) => object.id === id) || null;
}

export function getPlace(state, id) {
  return state.places.find((place) => place.id === id) || null;
}

export function cloneWorld(state) {
  return clone(state);
}
