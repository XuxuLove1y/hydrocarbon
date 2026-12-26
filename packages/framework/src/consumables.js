import { containerState } from "./container-state.js";
import { getItemMachineState } from "./item-state.js";

function number(value) {
  return Number(value);
}

function findObject(world, effect) {
  const id = String(effect?.id || effect?.objectId || "").trim();
  if (id && world?.objectInstances?.[id]) return world.objectInstances[id];
  const name = String(effect?.name || "").trim();
  if (!name) return null;
  return Object.values(world?.objectInstances || {}).find((item) => item?.name === name && item.destroyedAt == null) || null;
}

function itemInstances(world, actor, name) {
  return Object.values(world?.objectInstances || {}).filter((item) => item?.kind === "item" && item.ownerId === actor?.id && item.name === name && item.destroyedAt == null);
}

export function validateContainerState(state) {
  const container = containerState(state);
  if (!container) return { ok: true, reasons: [] };
  const reasons = [];
  const capacity = number(container.capacity);
  const remaining = number(container.remaining);
  if (!Number.isFinite(capacity) || capacity <= 0) reasons.push("container-capacity-invalid");
  if (!Number.isFinite(remaining) || remaining < 0) reasons.push("container-remaining-invalid");
  if (Number.isFinite(capacity) && Number.isFinite(remaining) && remaining > capacity) reasons.push("container-remaining-exceeds-capacity");
  if (container.components !== undefined) {
    if (!Array.isArray(container.components)) reasons.push("container-components-invalid");
    else {
      for (const component of container.components) {
        if (!component || typeof component !== "object") {
          reasons.push("container-component-invalid");
          continue;
        }
        const left = number(component.remaining ?? component.quantity ?? component.count);
        const quantity = number(component.quantity);
        if (Number.isFinite(left) && left < 0) reasons.push("container-component-negative");
        if (Number.isFinite(quantity) && Number.isFinite(left) && left > quantity) reasons.push("container-component-exceeds-quantity");
      }
    }
  }
  return { ok: reasons.length === 0, reasons: [...new Set(reasons)] };
}

export function validateConsumableEffects(world, actor, effects = []) {
  const reasons = [];
  for (const effect of Array.isArray(effects) ? effects : []) {
    if (effect?.op === "object-state" && effect.state?.container) {
      const target = findObject(world, effect);
      if (!target) {
        reasons.push("container-target-not-found");
        continue;
      }
      const validation = validateContainerState(effect.state);
      if (!validation.ok) reasons.push(...validation.reasons);
    }
    if (effect?.op === "item" && effect.mode === "remove" && effect.discard !== true) {
      const instances = itemInstances(world, actor, effect.item);
      const container = instances.map((item) => containerState(getItemMachineState(world, item) || item.state)).find((value) => value && Number(value.remaining) > 0);
      if (container) reasons.push(`item-container-not-empty:${effect.item}`);
    }
  }
  return { ok: reasons.length === 0, reasons: [...new Set(reasons)] };
}


export function consumedContainerComponents(effects = []) {
  const names = [];
  for (const effect of Array.isArray(effects) ? effects : []) {
    const container = effect?.state?.container || effect?.patch?.container;
    if (!container || !Array.isArray(container.components)) continue;
    for (const component of container.components) {
      const remaining = Number(component?.remaining ?? component?.quantity);
      const quantity = Number(component?.quantity);
      if (Number.isFinite(remaining) && Number.isFinite(quantity) && remaining < quantity) {
        const name = String(component?.name || "").trim();
        if (name) names.push(name);
      }
    }
  }
  return [...new Set(names)];
}
