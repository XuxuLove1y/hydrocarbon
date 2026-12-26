import { locationsShareScene } from "./location.js";

const OTHER_ACCESS = new Set(["consent", "search", "steal", "trade", "authorize", "grant", "remote"]);

function itemByEffect(world, effect) {
  const id = String(effect?.id ?? effect?.objectId ?? "").trim();
  const name = String(effect?.name ?? "").trim();
  const instances = world?.objectInstances || {};
  if (id) {
    const item = instances[id];
    return item?.kind === "item" ? item : null;
  }
  if (name) return Object.values(instances).find((item) => item?.kind === "item" && item.name === name) || null;
  return null;
}

function accessOf(effect) {
  return String(effect?.access || "").trim().toLowerCase();
}

export function itemAccessReason(world, actor, item, effect) {
  if (!actor || !item) return "item-actor-missing";
  if (item.ownerId && item.ownerId === actor.id) return "";
  const access = accessOf(effect);
  const sceneKnown = item.location && actor.location;
  if (sceneKnown && !locationsShareScene(actor.location, item.location) && access !== "remote") {
    return `item-not-here:${item.name}`;
  }
  if (!item.ownerId) return "";
  if (OTHER_ACCESS.has(access)) return "";
  return `item-access-denied:${item.name}`;
}

export function validateItemAccess(world, actor, effects = []) {
  const reasons = [];
  for (const effect of Array.isArray(effects) ? effects : []) {
    if (!["object-state", "object-move", "object-transfer", "object-destroy", "object-seal", "object-unseal", "object-recover"].includes(effect?.op)) continue;
    const item = itemByEffect(world, effect);
    if (!item || item.destroyedAt != null) continue;
    const reason = itemAccessReason(world, actor, item, effect);
    if (reason) reasons.push(reason);
  }
  return { ok: reasons.length === 0, reasons: [...new Set(reasons)] };
}
