export function actorHasExited(actor) {
  if (!actor) return true;
  if (["dead", "exited", "retired"].includes(actor.lifecycleState)) return true;
  if (actor.flags?.exited === true || actor.flags?.retired === true) return true;
  return (actor.conditions || []).some((item) => /退场|离场|失能|死亡/.test(String(item)));
}

export function canSwitchControlledActor(mode, actor) {
  if (mode === "normal" || mode === "sandbox") return true;
  return actorHasExited(actor);
}
