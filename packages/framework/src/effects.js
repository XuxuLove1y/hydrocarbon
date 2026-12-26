import { clamp } from "./utils.js";
import { registerObjectInstance, appendObjectEvent } from "./object-instances.js";
import { getItemMachineState, setItemMachineState, moveItemMachineState, sealItemMachineState, unsealItemMachineState, destroyItemMachineState } from "./item-state.js";
import { archiveObjectLifecycle, restoreObjectLifecycle } from "./lifecycle.js";
import { killActor } from "./death.js";
import { applyRecovery } from "./recovery.js";
import { itemAccessReason } from "./access.js";
import { createCommitment } from "./commitment.js";
import { recordTerminalChatMessage } from "./terminal-chat.js";
import { formatClock } from "./time.js";

function actorByRef(state, self, context, who) {
  if (!who || who === "self") return self;
  if (who === "target") return context.target || null;
  return state.actors.find((actor) => actor.id === who) || null;
}

function addItem(actor, item, count) {
  if (!actor) return false;
  actor.inventory[item] = (actor.inventory[item] || 0) + count;
  return true;
}

function syncActorItemCount(state, actor, name) {
  if (!actor?.id || !name) return;
  const active = Object.values(state.objectInstances || {}).filter((item) => item.kind === "item" && item.ownerId === actor.id && item.name === name && item.destroyedAt == null).length;
  if (!actor.inventory) actor.inventory = {};
  if (active > 0) actor.inventory[name] = active;
  else delete actor.inventory[name];
}

function removeItem(actor, item, count) {
  if (!actor) return false;
  const have = actor.inventory[item] || 0;
  if (have < count) return false;
  const next = have - count;
  if (next <= 0) delete actor.inventory[item];
  else actor.inventory[item] = next;
  return true;
}

function itemForAccess(state, effect) {
  const id = String(effect?.id ?? effect?.objectId ?? "").trim();
  const name = String(effect?.name ?? "").trim();
  if (id) {
    const item = state.objectInstances?.[id];
    return item?.kind === "item" && item.destroyedAt == null ? item : null;
  }
  if (name) return Object.values(state.objectInstances || {}).find((item) => item?.kind === "item" && item.name === name && item.destroyedAt == null) || null;
  return null;
}

function objectByEffect(state, effect, { includeSealed = false } = {}) {
  const id = String(effect?.id ?? effect?.objectId ?? "").trim();
  const name = String(effect?.name ?? "").trim();
  const instances = state.objectInstances || {};
  const usable = (target) => {
    if (!target || target.destroyedAt != null) return null;
    if (!includeSealed && target.lifecycleState === "sealed") return null;
    return target;
  };
  if (id) {
    const direct = usable(instances[id]);
    if (direct) return direct;
    // AI temporarily-created entities use "item-x" in effects while the
    // canonical instance key is "temp:item-x".
    if (!id.startsWith("temp:")) {
      const temporary = usable(instances[`temp:${id}`]);
      if (temporary) return temporary;
    } else {
      const base = usable(instances[id.slice(5)]);
      if (base) return base;
    }
  }
  if (name) return Object.values(instances).find((item) => item.name === name && item.destroyedAt == null && (includeSealed || item.lifecycleState !== "sealed")) || null;
  return null;
}

function removeOwnedItem(state, object) {
  const owner = (state.actors || []).find((actor) => actor.id === object?.ownerId);
  if (!owner || !object?.name) return false;
  return removeItem(owner, object.name, 1);
}

function addOwnedItem(state, object) {
  const owner = (state.actors || []).find((actor) => actor.id === object?.ownerId);
  if (!owner || !object?.name) return false;
  return addItem(owner, object.name, 1);
}

function objectEvent(state, id, kind, payload) {
  try {
    appendObjectEvent(state, id, {
      id: `${kind}-${id}-${Number(state.time) || 0}`,
      kind,
      at: Number(state.time) || 0,
      status: "occurred",
      place: payload?.location || payload?.to || "",
      payload: { objectId: id, ...payload }
    }, { at: state.time });
  } catch (_) {}
}

export function applyEffects(state, effects, context = {}) {
  const self = context.self || null;
  const target = context.target || null;
  const applied = [];

  for (const effect of effects || []) {
    if (!effect || !effect.op) throw new Error("effect op is required");
    const op = effect.op;
    if (!context.ignoreAccess && ["object-state", "object-move", "object-transfer", "object-destroy", "object-seal", "object-unseal", "object-recover"].includes(op)) {
      const item = itemForAccess(state, effect);
      if (item) {
        const accessReason = itemAccessReason(state, context.self, item, effect);
        if (accessReason) {
          applied.push({ op, objectId: item.id, ok: false, reason: accessReason });
          continue;
        }
      }
    }

    if (op === "actor-death") {
      const target = effect.actorId
        ? state.actors.find((actor) => actor.id === effect.actorId || actor.name === effect.actorId)
        : (effect.who === "self" ? (context.self || null) : state.actors.find((actor) => actor.id === effect.who || actor.id === effect.target || actor.name === effect.targetName || actor.name === effect.who));
      if (!target) {
        applied.push({ op, actorId: effect.actorId || effect.targetName || effect.who || "", ok: false });
        continue;
      }
      killActor(state, target, { cause: effect.cause || "死亡", site: effect.site || target.location, at: state.time, recoverability: effect.recoverability || "almost-none" });
      applied.push({ op, actorId: target.id, ok: true });
      continue;
    }

    if (op === "stat" || op === "resource") {
      const actor = actorByRef(state, self, context, effect.who);
      if (!actor) continue;
      const group = op === "stat" ? actor.stats : actor.resources;
      const before = Number(group[effect.key] || 0);
      const value = clamp(before + Number(effect.delta || 0), effect.min ?? -Infinity, effect.max ?? Infinity);
      group[effect.key] = value;
      applied.push({ op, actor: actor.id, key: effect.key, before, value });
      continue;
    }

    if (op === "location") {
      const actor = actorByRef(state, self, context, effect.who);
      if (!actor) continue;
      const before = String(actor.location || "");
      actor.location = String(effect.value ?? effect.location ?? "");
      applied.push({ op, actor: actor.id, before, value: actor.location });
      continue;
    }

    if (op === "reputation") {
      const actor = actorByRef(state, self, context, effect.who);
      if (!actor) continue;
      if (!actor.reputation) actor.reputation = { public: 50, department: 50, local: 50 };
      const key = String(effect.key || "public");
      const before = Number(actor.reputation[key] ?? 50);
      const value = clamp(before + Number(effect.delta || 0), 0, 100);
      actor.reputation[key] = value;
      applied.push({ op, actor: actor.id, key, before, value });
      continue;
    }

    if (op === "descriptor") {
      const actor = actorByRef(state, self, context, effect.who);
      if (!actor) continue;
      if (!actor.descriptors) actor.descriptors = { health: "健康", sanity: "稳定", satiety: "正常" };
      const key = String(effect.key || "");
      if (!key) continue;
      const before = actor.descriptors[key];
      actor.descriptors[key] = String(effect.value ?? "");
      applied.push({ op, actor: actor.id, key, before, value: actor.descriptors[key] });
      continue;
    }

    if (op === "flag") {
      const scope = effect.who === "world" ? state.flags : actorByRef(state, self, context, effect.who)?.flags;
      if (!scope) continue;
      scope[effect.key] = effect.value;
      applied.push({ op, key: effect.key, value: effect.value });
      continue;
    }

    if (op === "condition") {
      const actor = actorByRef(state, self, context, effect.who);
      if (!actor) continue;
      const add = effect.mode !== "remove";
      if (add && !actor.conditions.includes(effect.condition)) actor.conditions.push(effect.condition);
      if (!add) actor.conditions = actor.conditions.filter((item) => item !== effect.condition);
      applied.push({ op, actor: actor.id, condition: effect.condition, add });
      continue;
    }

    if (op === "item") {
      const count = Math.max(1, Number(effect.count) || 1);
      if (effect.mode === "remove") {
        const actor = actorByRef(state, self, context, effect.who);
        if (actor) applied.push({ op, actor: actor.id, item: effect.item, count: -count, ok: removeItem(actor, effect.item, count) });
        continue;
      }
      const fromId = effect.from === "self" ? self?.id : effect.from;
      const toId = effect.to === "target" ? context.target?.id : effect.to;
      const from = fromId ? state.actors.find((actor) => actor.id === fromId) : null;
      const to = toId ? state.actors.find((actor) => actor.id === toId) : null;
      if (from && !removeItem(from, effect.item, count)) {
        applied.push({ op, item: effect.item, count: 0, ok: false });
        continue;
      }
      if (to) addItem(to, effect.item, count);
      else if (!from) addItem(self, effect.item, count);
      applied.push({ op, item: effect.item, count, from: from?.id || null, to: to?.id || self?.id || null, ok: true });
      continue;
    }

    if (op === "object-create") {
      const source = effect.object && typeof effect.object === "object" ? effect.object : effect;
      const id = String(source.id || effect.id || effect.objectId || "").trim();
      if (!id) continue;
      const instance = registerObjectInstance(state, {
        ...source,
        id,
        kind: source.kind || "object",
        name: source.name || id,
        ownerId: source.ownerId || source.owner || effect.ownerId || "",
        location: source.location || effect.location || "",
        createdAt: Number(state.time) || 0,
        state: source.state || effect.state || {}
      }, { at: state.time, record: true });
      if (instance.kind === "item" && instance.state?.container) {
        setItemMachineState(state, instance, { container: instance.state.container });
        delete instance.state.container;
      }
      if (instance.kind === "item" && instance.ownerId) syncActorItemCount(state, state.actors?.find((actor) => actor.id === instance.ownerId), instance.name);
      applied.push({ op, objectId: instance.id, kind: instance.kind, name: instance.name });
      continue;
    }

    if (op === "object-recover") {
      const recoveryResult = applyRecovery(state, context.self, effect, { at: state.time });
      applied.push({ op, ...recoveryResult });
      continue;
    }

    if (op === "object-seal") {
      const object = objectByEffect(state, effect);
      if (!object || object.destroyedAt != null) {
        applied.push({ op, objectId: object?.id || effect.id || "", ok: false });
        continue;
      }
      if (object.kind === "item") {
        sealItemMachineState(state, object, { reason: effect.reason || "sealed", at: state.time });
        removeOwnedItem(state, object);
      }
      object.lifecycleState = "sealed";
      object.sealedAt = Number(state.time) || 0;
      object.sealedReason = String(effect.reason || "");
      archiveObjectLifecycle(state, object, { state: "sealed", reason: effect.reason || "", at: state.time });
      objectEvent(state, object.id, "object-sealed", { reason: effect.reason || "" });
      applied.push({ op, objectId: object.id, ok: true });
      continue;
    }

    if (op === "object-unseal") {
      const object = objectByEffect(state, effect, { includeSealed: true });
      if (!object || object.lifecycleState !== "sealed" || object.destroyedAt != null) {
        applied.push({ op, objectId: object?.id || effect.id || "", ok: false });
        continue;
      }
      if (object.kind === "item") {
        unsealItemMachineState(state, object);
        addOwnedItem(state, object);
      }
      object.lifecycleState = "active";
      delete object.sealedAt;
      delete object.sealedReason;
      restoreObjectLifecycle(state, object);
      objectEvent(state, object.id, "object-unsealed", { reason: effect.reason || "" });
      applied.push({ op, objectId: object.id, ok: true });
      continue;
    }

    if (op === "object-destroy") {
      const object = objectByEffect(state, effect);
      if (!object || object.destroyedAt != null) {
        applied.push({ op, objectId: object?.id || effect.id || "", ok: false });
        continue;
      }
      if (object.kind === "item" && object.lifecycleState === "sealed") {
        applied.push({ op, objectId: object.id, ok: false, reason: "object-sealed" });
        continue;
      }
      if (object.kind === "item") {
        destroyItemMachineState(state, object, { reason: effect.reason || "action", at: state.time });
        removeOwnedItem(state, object);
        if (object.lifecycleState !== "destroyed") object.destroyedAt = Number(state.time) || 0;
      } else {
        object.destroyedAt = Number(state.time) || 0;
        object.lifecycleState = "destroyed";
      }
      archiveObjectLifecycle(state, object, { state: "destroyed", reason: effect.reason || "action", at: state.time });
      objectEvent(state, object.id, "object-destroyed", { reason: effect.reason || "action" });
      applied.push({ op, objectId: object.id, ok: true });
      continue;
    }

    if (op === "object-state") {
      const object = objectByEffect(state, effect);
      if (!object || object.destroyedAt != null) {
        applied.push({ op, objectId: object?.id || effect.id || "", ok: false });
        continue;
      }
      const patch = effect.state && typeof effect.state === "object" ? effect.state : effect.patch && typeof effect.patch === "object" ? effect.patch : {};
      if (object.kind === "item" && patch.container) {
        const current = getItemMachineState(state, object) || {};
        const container = patch.container;
        const rest = { ...patch };
        delete rest.container;
        if (Object.keys(rest).length) object.state = { ...(object.state || {}), ...rest };
        setItemMachineState(state, object, { ...current, container });
        objectEvent(state, object.id, "object-modified", { state: { ...(object.state || {}), container }, scope: "item-state" });
        applied.push({ op, objectId: object.id, state: { container } });
        continue;
      }
      object.state = { ...(object.state || {}), ...patch };
      objectEvent(state, object.id, "object-modified", { state: object.state });
      if (object.kind === "lock" && Object.prototype.hasOwnProperty.call(patch, "locked")) {
        const door = state.objectInstances?.[object.ownerId || object.state?.doorId];
        if (door && door.kind === "door") {
          door.state = { ...(door.state || {}), locked: Boolean(patch.locked) };
          objectEvent(state, door.id, "object-modified", { state: door.state });
        }
      }
      if (object.kind === "door" && Object.prototype.hasOwnProperty.call(patch, "locked")) {
        for (const item of Object.values(state.objectInstances || {})) {
          if (item.kind === "lock" && (item.ownerId === object.id || item.state?.doorId === object.id)) {
            item.state = { ...(item.state || {}), locked: Boolean(patch.locked) };
            objectEvent(state, item.id, "object-modified", { state: item.state });
          }
        }
      }
      applied.push({ op, objectId: object.id, state: object.state });
      continue;
    }

    if (op === "object-move") {
      const object = objectByEffect(state, effect);
      if (!object || object.destroyedAt != null) {
        applied.push({ op, objectId: object?.id || effect.id || "", ok: false });
        continue;
      }
      const before = object.location || "";
      object.location = String(effect.location ?? effect.value ?? object.location ?? "");
      if (object.kind === "item") moveItemMachineState(state, object, object.ownerId || "", before);
      objectEvent(state, object.id, "object-moved", { before, location: object.location });
      applied.push({ op, objectId: object.id, before, value: object.location });
      continue;
    }

    if (op === "object-transfer") {
      const object = objectByEffect(state, effect);
      if (!object || object.destroyedAt != null) {
        applied.push({ op, objectId: object?.id || effect.id || "", ok: false });
        continue;
      }
      const before = object.ownerId || "";
      const beforeLocation = object.location || "";
      const transferMachine = object.kind === "item" ? getItemMachineState(state, object) : null;
      if (transferMachine?.recovery && transferMachine.recovery.status !== "recovered") {
        applied.push({ op, objectId: object.id, ok: false, reason: "item-scattered" });
        continue;
      }
      object.ownerId = String(effect.to ?? effect.ownerId ?? effect.value ?? "");
      if (effect.location) object.location = String(effect.location);
      if (object.kind === "object" && state.actors?.some((actor) => actor.id === object.ownerId)) {
        object.kind = "item";
        if (object.state?.container) {
          setItemMachineState(state, object, { container: object.state.container });
          delete object.state.container;
        }
      }
      if (object.kind === "item") {
        moveItemMachineState(state, object, before, beforeLocation);
        const targetActor = state.actors?.find((actor) => actor.id === object.ownerId);
        const previousActor = state.actors?.find((actor) => actor.id === before);
        syncActorItemCount(state, targetActor, object.name);
        if (previousActor && previousActor.id !== targetActor?.id) syncActorItemCount(state, previousActor, object.name);
      }
      objectEvent(state, object.id, "object-transferred", { before, to: object.ownerId, location: object.location || "" });
      applied.push({ op, objectId: object.id, before, value: object.ownerId });
      continue;
    }

    if (op === "log") {
      state.log.push({ time: state.time, text: String(effect.text || ""), kind: effect.kind || "effect" });
      applied.push({ op, text: effect.text });
      continue;
    }

    if (op === "terminal-message") {
      const selfActor = self || context.self || null;
      const contactName = String(effect.contact || effect.contactName || "").trim();
      const body = String(effect.text || effect.message || "").trim();
      if (!selfActor?.id || !contactName || !body) {
        applied.push({ op, ok: false, reason: "terminal-message requires actor, contact and text" });
        continue;
      }
      const contactActor = (state.actors || []).find((actor) => actor?.id === effect.contactId || actor?.name === contactName || actor?.id === contactName) || null;
      const contact = {
        id: contactActor?.id || effect.contactId || contactName,
        name: contactActor?.name || contactName,
        status: effect.contactStatus || "",
        persona: effect.contactPersona || ""
      };
      const direction = effect.direction === "outgoing" ? "outgoing" : "incoming";
      let recorded = null;
      try {
        recorded = recordTerminalChatMessage(state, {
          actor: selfActor,
          contact,
          message: { id: effect.messageId || "", from: direction === "outgoing" ? "me" : "them", text: body, read: effect.read !== false },
          at: Number(state.time) || 0,
          timeLabel: formatClock(Number(state.time) || 0)
        });
      } catch (error) {
        applied.push({ op, ok: false, contact: contact.name, direction, reason: error.message });
        continue;
      }
      applied.push({
        op,
        ok: Boolean(recorded && !recorded.duplicate),
        contact: contact.name,
        contactId: contact.id,
        direction,
        text: body,
        eventId: recorded?.eventId || "",
        duplicate: Boolean(recorded?.duplicate)
      });
      continue;
    }

    if (op === "commitment") {
      const payload = effect.commitment && typeof effect.commitment === "object" ? effect.commitment : effect;
      const id = String(payload.id || `commitment-${state.time}-${Math.random().toString(36).slice(2, 8)}`).trim();
      const created = createCommitment(state, { ...payload, id }, state.time);
      applied.push({ op, id: created.id, title: created.title });
      continue;
    }

    if (op === "event") {
      const at = state.time + Math.max(0, Number(effect.in) || 0);
      state.events.push({ id: effect.id, at, payload: effect.payload || {} });
      applied.push({ op, id: effect.id, at });
      continue;
    }

    throw new Error("unknown effect op: " + op);
  }

  return applied;
}
