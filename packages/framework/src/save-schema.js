import { syncWorldCharacterStates } from "./character-state.js";

export const SAVE_SCHEMA_VERSION = 5;

export function defaultCalendar() {
  return {
    weekdayOffset: 0,
    weekdays: ["星期一", "星期二", "星期三", "星期四", "星期五", "星期六", "星期日"],
    holidays: []
  };
}

export function migrateWorldState(world) {
  if (!world || typeof world !== "object") return world;
  if (world.saveTree && !world.timeTree) world.timeTree = undefined;
  if (world.timeTree && !world.saveTree) {
    world.saveTree = world.timeTree;
    delete world.timeTree;
  }
  if (!world.flags || typeof world.flags !== "object") world.flags = {};
  if (!Array.isArray(world.timeline)) world.timeline = [];
  if (!Array.isArray(world.pendingEvents)) world.pendingEvents = [];
  if (!Array.isArray(world.commitments)) world.commitments = [];
  if (!Array.isArray(world.movements)) world.movements = [];
  if (!Array.isArray(world.factLedger)) world.factLedger = [];
  if (!Array.isArray(world.injuries)) world.injuries = [];
  for (const actor of Array.isArray(world.actors) ? world.actors : []) {
    if (!["alive", "dead"].includes(actor.lifecycleState)) actor.lifecycleState = actor.deadAt != null ? "dead" : "alive";
    if (actor.deadAt === undefined) actor.deadAt = null;
    actor.vitals = { health: Math.max(0, Math.min(Number(actor.vitals?.maxHealth ?? 100) || 100, Number(actor.vitals?.health ?? 100) || 100)), maxHealth: Math.max(1, Number(actor.vitals?.maxHealth ?? 100) || 100) };
  }
  if (!world.itemStates || typeof world.itemStates !== "object") world.itemStates = { player: { actorId: "", items: {} }, actors: {}, scene: {} };
  if (!world.objectLifecycles || typeof world.objectLifecycles !== "object") world.objectLifecycles = {};
  if (!world.actorKnowledge || typeof world.actorKnowledge !== "object") world.actorKnowledge = {};
  if (!world.calendar || typeof world.calendar !== "object") world.calendar = defaultCalendar();
  else world.calendar = { ...defaultCalendar(), ...world.calendar };
  if (!world.objectInstances || typeof world.objectInstances !== "object") world.objectInstances = {};
  if (!world.tempWorldbook || typeof world.tempWorldbook !== "object") world.tempWorldbook = { schemaVersion: 1, entries: [] };
  if (!world.meta || typeof world.meta !== "object") world.meta = {};
  if (!["strict", "normal", "sandbox"].includes(world.meta.controlMode)) world.meta.controlMode = "strict";
  if (!Number.isFinite(Number(world.meta.initialTime))) world.meta.initialTime = Number(world.time) || 0;
  syncWorldCharacterStates(world);
  return world;
}

export function migrateSaveSnapshot(snapshot) {
  if (!snapshot || typeof snapshot !== "object") return snapshot;
  const next = { ...snapshot };
  next.version = SAVE_SCHEMA_VERSION;
  next.world = migrateWorldState(next.world && typeof next.world === "object" ? next.world : {});
  return next;
}
