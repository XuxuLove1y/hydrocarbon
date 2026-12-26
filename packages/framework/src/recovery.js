import { getItemMachineState, setItemMachineState } from "./item-state.js";
import { locationsShareScene } from "./location.js";
import { appendObjectEvent } from "./object-instances.js";

const REQUIRED_BEFORE_RECOVER = { high: null, normal: ["search"], low: ["search", "prepare"], "almost-none": ["search", "prepare"] };

export function recoveryOf(world, item) {
  const machine = getItemMachineState(world, item);
  return machine?.recovery || null;
}

export function validateRecoveryEffects(world, actor, effects = [], action = {}) {
  const reasons = [];
  for (const effect of Array.isArray(effects) ? effects : []) {
    if (effect?.op !== "object-recover") continue;
    const item = Object.values(world?.objectInstances || {}).find((entry) => entry.kind === "item" && entry.destroyedAt == null && ((effect.id && entry.id === effect.id) || (effect.name && entry.name === effect.name)));
    if (!item) {
      reasons.push("recovery-target-not-found");
      continue;
    }
    const recovery = recoveryOf(world, item);
    if (!recovery) {
      reasons.push("recovery-state-missing");
      continue;
    }
    if (recovery.recoverability === "none" || recovery.status === "recovered") {
      reasons.push("recovery-not-possible");
      continue;
    }
    if (recovery.site && actor?.location && !locationsShareScene(actor.location, recovery.site)) {
      reasons.push("recovery-location-mismatch");
      continue;
    }
    const risk = String(action?.risk || "safe");
    if (recovery.recoverability === "almost-none" && risk !== "high") reasons.push("recovery-requires-high-risk");
    if (recovery.recoverability === "low" && !["high", "medium"].includes(risk)) reasons.push("recovery-requires-medium-risk");
    if (effect.phase === "recover" && recovery.recoverability !== "high" && action?.check?.type === "none") {
      reasons.push("recovery-requires-check");
    }
  }
  return { ok: reasons.length === 0, reasons: [...new Set(reasons)] };
}

export function applyRecovery(world, actor, effect, { at = world?.time ?? 0 } = {}) {
  const item = Object.values(world?.objectInstances || {}).find((entry) => entry.kind === "item" && ((effect?.id && entry.id === effect.id) || (effect?.name && entry.name === effect.name)));
  if (!item || item.destroyedAt != null) return { ok: false, reason: "recovery-target-not-found" };
  const recovery = recoveryOf(world, item);
  if (!recovery) return { ok: false, reason: "recovery-state-missing" };
  if (recovery.recoverability === "none" || recovery.status === "recovered") return { ok: false, reason: "recovery-not-possible" };
  if (recovery.site && actor?.location && !locationsShareScene(actor.location, recovery.site)) return { ok: false, reason: "recovery-location-mismatch" };
  const phase = ["search", "prepare", "recover"].includes(effect?.phase) ? effect.phase : "recover";
  const machine = getItemMachineState(world, item) || {};
  const status = recovery.status || "scattered";
  const required = REQUIRED_BEFORE_RECOVER[recovery.recoverability] || [];
  const next = { ...recovery, updatedAt: Number(at) || 0, actorId: actor?.id || "" };
  if (phase === "search") {
    if (status !== "scattered") return { ok: false, reason: "recovery-search-already-done" };
    next.status = "discoverable";
    next.discoveredAt = Number(at) || 0;
  } else if (phase === "prepare") {
    if (status !== "discoverable") return { ok: false, reason: "recovery-not-discoverable" };
    next.status = "recoverable";
    next.preparedAt = Number(at) || 0;
  } else {
    if (required) {
      const currentIndex = ["scattered", "discoverable", "recoverable"].indexOf(status);
      const neededIndex = ["scattered", ...required].indexOf(required[required.length - 1]);
      if (currentIndex < neededIndex) return { ok: false, reason: "recovery-phase-missing" };
    }
    next.status = "recovered";
    next.recoveredAt = Number(at) || 0;
    item.ownerId = actor?.id || "";
    item.location = actor?.location || item.location || "";
    if (actor) {
      actor.inventory = actor.inventory || {};
      actor.inventory[item.name] = (actor.inventory[item.name] || 0) + 1;
    }
  }
  setItemMachineState(world, item, { ...machine, recovery: next });
  try {
    appendObjectEvent(world, item.id, {
      id: `item-recovery-${phase}-${item.id}-${Number(at) || 0}`,
      kind: phase === "recover" ? "item-recovered" : "item-recovery-progress",
      at: Number(at) || 0,
      status: "occurred",
      place: actor?.location || recovery.site || "",
      payload: { objectId: item.id, phase, status: next.status, recoverability: recovery.recoverability }
    }, { at });
  } catch (_) {}
  return { ok: true, phase, recovery: next };
}
