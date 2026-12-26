import { buildActionCards } from "./actions.js";
import { formatClock } from "./time.js";

export function buildViewModel(state, defs, actorId) {
  const self = state.actors.find((actor) => actor.id === actorId) || null;
  const actors = state.actors.map((actor) => ({
    id: actor.id,
    name: actor.name,
    tags: [...actor.tags],
    stats: { ...actor.stats },
    resources: { ...actor.resources },
    conditions: [...actor.conditions],
    inventory: { ...actor.inventory },
    isSelf: actor.id === actorId
  }));
  return {
    world: state.id,
    time: state.time,
    clock: formatClock(state.time),
    self,
    actors,
    actions: self ? buildActionCards(state, self, defs) : [],
    log: state.log.slice().reverse(),
    meta: { ...state.meta },
    flags: { ...state.flags }
  };
}
