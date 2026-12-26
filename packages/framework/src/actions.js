import { evaluateCondition } from "./conditions.js";
import { applyEffects } from "./effects.js";
import { advanceTime } from "./time.js";
import { defaultCheckSystem } from "./checks.js";
import { resolveQuality } from "./quality.js";
import { characterConstraintDecision, characterStateOf, syncCharacterState } from "./character-state.js";

function targetContext(state, target) {
  if (!target) return null;
  if (target.kind === "actor") return state.actors.find((actor) => actor.id === target.id) || null;
  if (target.kind === "object") return state.objects.find((object) => object.id === target.id) || null;
  if (target.kind === "place") return state.places.find((place) => place.id === target.id) || null;
  return null;
}

export function listTargets(state, def, self) {
  const spec = def.target;
  if (!spec || spec.kind === "none" || spec.kind === "self") {
    return spec?.kind === "self" ? [{ kind: "actor", id: self.id, name: self.name }] : [null];
  }
  if (spec.kind === "actor") return state.actors.filter((actor) => !spec.excludeSelf || actor.id !== self.id).map((actor) => ({ kind: "actor", id: actor.id, name: actor.name }));
  if (spec.kind === "object") return state.objects.map((object) => ({ kind: "object", id: object.id, name: object.name }));
  if (spec.kind === "place") return state.places.map((place) => ({ kind: "place", id: place.id, name: place.name }));
  return [];
}

export function actionAvailability(state, def, self, target = null) {
  const targets = listTargets(state, def, self);
  const targetSpec = def.target || {};
  const requiresTarget = ["actor", "object", "place"].includes(targetSpec.kind);
  if (requiresTarget && !target) {
    return { available: false, reasons: [{ op: "target", kind: targetSpec.kind }], targets };
  }
  const context = { self, target: targetContext(state, target), targetKind: target?.kind || null };
  const reasons = [];
  for (const condition of def.requirements || []) {
    if (!evaluateCondition(state, condition, context)) reasons.push(condition);
  }
  return { available: reasons.length === 0, reasons, targets };
}

export function buildActionCards(state, self, defs) {
  return defs.map((def) => {
    const targets = listTargets(state, def, self);
    const evaluations = targets.map((target) => actionAvailability(state, def, self, target));
    const available = targets.length > 0 && evaluations.some((item) => item.available);
    const availability = evaluations.find((item) => item.available) || evaluations[0] || { reasons: [], targets };
    return {
      id: def.id,
      label: def.label,
      icon: def.icon || null,
      category: def.category || "general",
      description: def.description || "",
      time: Number(def.time) || 0,
      risk: def.risk || "safe",
      targetType: def.target?.kind || "none",
      targets,
      available,
      reasons: availability.reasons
    };
  });
}

export function resolveAction(state, defs, input = {}) {
  const def = defs.find((item) => item.id === input.actionId);
  if (!def) return { ok: false, error: "action_not_found" };
  const self = state.actors.find((actor) => actor.id === input.actorId);
  if (!self) return { ok: false, error: "actor_not_found" };
  const target = input.target || null;
  const bypassRules = input.bypassRules === true;
  const availability = bypassRules ? { available: true, reasons: [] } : actionAvailability(state, def, self, target);
  if (!bypassRules && !availability.available) return { ok: false, error: "unavailable", reasons: availability.reasons };
  if (target && !targetContext(state, target)) return { ok: false, error: "target_not_found" };
  const constraintTarget = targetContext(state, target);
  const character = characterStateOf(self, { world: state });
  const constraintDecision = characterConstraintDecision(character, {
    action: [def.action, def.id, def.label].filter(Boolean),
    target: constraintTarget?.id || constraintTarget?.name || target?.id || target?.name || "",
    world: state,
    actor: self
  });
  if (!bypassRules && constraintDecision.decision === "deny") return { ok: false, error: "forbidden_by_character", reasons: [constraintDecision.reason], constraint: constraintDecision };

  const context = { self, target: targetContext(state, target), targetKind: target?.kind || null, ignoreAccess: bypassRules };
  const check = (input.checkSystem || defaultCheckSystem).resolve(def.check, context, input.random || Math.random);
  const timeCost = Math.max(0, Number(def.time) || 0);
  const dueEvents = advanceTime(state, timeCost);
  const quality = def.quality?.enabled ? resolveQuality(def.quality, input.random || Math.random) : null;
  const baseEffects = check.success ? (def.effects || []) : (def.failureEffects || []);
  const effects = quality ? baseEffects.filter((effect) => effect.op !== "log") : baseEffects;
  const applied = applyEffects(state, effects, context);
  if (quality?.band?.effects?.length) {
    const bandEffects = quality.band.effects.filter((effect) => effect.op !== "log");
    applied.push(...applyEffects(state, bandEffects, context));
  }
  syncCharacterState(self, { world: state });
  state.log.push({
    time: state.time,
    kind: "action",
    action: def.id,
    target: target?.id || null,
    success: check.success,
    text: quality?.band?.text || (check.success ? (def.successText || def.label) : (def.failureText || def.label + "：失败"))
  });
  return { ok: true, action: def, target, check, quality, timeCost, applied, dueEvents };
}
