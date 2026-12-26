import { RELATION_CATEGORIES } from "./relations.js";

const ALLOWED = new Set([
  "merge_entities",
  "rename_entity",
  "link_relation",
  "remove_relation",
  "add_relation",
  "merge_stats",
  "fill_state",
  "fill_value",
  "fill_stat",
  "quarantine"
]);

const CORE_STATE_KEYS = new Set(["health", "sanity", "stamina", "mood", "stability", "infection", "fatigue", "will", "identity", "contamination"]);

const NUMERIC_FIELDS = {
  weapon: ["damage", "range", "weight", "price"],
  ability: ["cost", "cooldown"],
  item: ["price", "weight", "cost"]
};

function inferOp(patch) {
  if (!patch || patch.op) return patch;
  if (patch.from && patch.to) return { ...patch, op: "add_relation" };
  if (patch.edgeId && patch.targetId) return { ...patch, op: "link_relation" };
  if (patch.edgeId) return { ...patch, op: "remove_relation" };
  if (patch.entityId && patch.state) return { ...patch, op: "fill_state" };
  if (patch.entityId && patch.field) return { ...patch, op: "fill_value" };
  if (patch.statId) return { ...patch, op: "fill_stat" };
  return patch;
}

function text(value) {
  return String(value || "").trim();
}

function mergeText(a, b) {
  const left = text(a);
  const right = text(b);
  if (!left) return right;
  if (!right) return left;
  return right.length > left.length ? right : left;
}

function mergeArrays(...values) {
  return [...new Set(values.flat().filter((item) => item != null).map(String).filter(Boolean))];
}

function mergeEntity(target, source) {
  const merged = { ...target };
  for (const key of Object.keys(source)) {
    if (["id", "kind", "source", "warnings", "missing", "mergedFrom", "mergedCount"].includes(key)) continue;
    if (Array.isArray(source[key])) merged[key] = mergeArrays(merged[key], source[key]);
    else if (typeof source[key] === "string") merged[key] = mergeText(merged[key], source[key]);
  }
  merged.aliases = mergeArrays(merged.aliases, source.aliases, [source.name]);
  merged.triggers = mergeArrays(merged.triggers, source.triggers);
  merged.source = [...(Array.isArray(target.source) ? target.source : [target.source]).filter(Boolean), ...(Array.isArray(source.source) ? source.source : [source.source]).filter(Boolean)];
  merged.mergedFrom = [...(target.mergedFrom || []), ...(source.mergedFrom || []), { id: source.id, name: source.name, source: source.source }];
  merged.mergedCount = (target.mergedCount || 1) + (source.mergedCount || 1);
  merged.confidence = Math.max(target.confidence || 0, source.confidence || 0);
  return merged;
}

export function validatePatch(patch) {
  const errors = [];
  if (!patch || !ALLOWED.has(patch.op)) errors.push("invalid op");
  if (!patch?.reason) errors.push("reason required");
  if (patch?.op === "merge_entities" && (!Array.isArray(patch.ids) || patch.ids.length < 2)) errors.push("merge_entities requires at least 2 ids");
  if (patch?.op === "rename_entity" && (!patch.id || !patch.name)) errors.push("rename_entity requires id and name");
  if (patch?.op === "link_relation" && (!patch.edgeId || !patch.targetId)) errors.push("link_relation requires edgeId and targetId");
  if (patch?.op === "remove_relation" && !patch.edgeId) errors.push("remove_relation requires edgeId");
  if (patch?.op === "add_relation") {
    if (!patch.from || !patch.to) errors.push("add_relation requires from and to");
    if (!RELATION_CATEGORIES.includes(patch.category)) errors.push("invalid relation category");
    if (!patch.evidence?.length) errors.push("add_relation requires evidence");
  }
  if (patch?.op === "merge_stats" && (!Array.isArray(patch.ids) || patch.ids.length < 2)) errors.push("merge_stats requires at least 2 ids");
  if (patch?.op === "fill_state") {
    if (!patch.entityId) errors.push("fill_state requires entityId");
    if (!patch.state || typeof patch.state !== "object" || !Object.keys(patch.state).length) errors.push("fill_state requires state object");
    if (!patch.evidence?.length) errors.push("fill_state requires evidence");
  }
  if (patch?.op === "fill_value") {
    if (!patch.entityId || !patch.field) errors.push("fill_value requires entityId and field");
    if (typeof patch.value !== "number" || !Number.isFinite(patch.value)) errors.push("fill_value requires numeric value");
    if (!patch.evidence?.length) errors.push("fill_value requires evidence");
  }
  if (patch?.op === "fill_stat") {
    if (!patch.statId) errors.push("fill_stat requires statId");
    if (typeof patch.value !== "number" || !Number.isFinite(patch.value)) errors.push("fill_stat requires numeric value");
    if (!patch.evidence?.length) errors.push("fill_stat requires evidence");
  }
  return { ok: errors.length === 0, errors };
}

export function applyConsistencyPatches(result, patches = []) {
  let entities = [...(result.entities || [])];
  let relations = [...(result.relations || [])];
  let rulePack = { ...(result.rulePack || {}), stats: [...(result.rulePack?.stats || [])] };
  const adjustments = [];
  const rejected = [];

  for (const rawPatch of patches) {
    const patch = inferOp(rawPatch);
    const check = validatePatch(patch);
    if (!check.ok) {
      rejected.push({ patch, errors: check.errors });
      continue;
    }

    if (patch.op === "merge_entities") {
      const matches = patch.ids.map((id) => entities.find((entity) => entity.id === id)).filter(Boolean);
      if (matches.length < 2) {
        rejected.push({ patch, errors: ["entity not found"] });
        continue;
      }
      const canonical = matches.find((entity) => entity.id === patch.canonicalId) || matches[0];
      let merged = canonical;
      for (const entity of matches) {
        if (entity.id === canonical.id) continue;
        merged = mergeEntity(merged, entity);
        relations = relations.map((edge) => ({
          ...edge,
          from: edge.from === entity.id ? canonical.id : edge.from,
          to: edge.to === entity.id ? canonical.id : edge.to
        }));
        entities = entities.filter((item) => item.id !== entity.id);
      }
      entities = entities.map((entity) => entity.id === canonical.id ? merged : entity);
      adjustments.push({ op: patch.op, ids: matches.map((entity) => entity.id), canonicalId: canonical.id, reason: patch.reason, evidence: patch.evidence || [], confidence: patch.confidence ?? 0.8 });
      continue;
    }

    if (patch.op === "rename_entity") {
      const entity = entities.find((item) => item.id === patch.id);
      if (!entity) { rejected.push({ patch, errors: ["entity not found"] }); continue; }
      entity.name = text(patch.name);
      entity.aliases = mergeArrays(entity.aliases || [], patch.aliases || []);
      adjustments.push({ op: patch.op, id: entity.id, name: entity.name, reason: patch.reason, evidence: patch.evidence || [], confidence: patch.confidence ?? 0.8 });
      continue;
    }

    if (patch.op === "link_relation") {
      const edge = relations.find((item) => item.id === patch.edgeId);
      const target = entities.find((item) => item.id === patch.targetId);
      if (!edge || !target) { rejected.push({ patch, errors: ["edge or target not found"] }); continue; }
      edge.to = target.id;
      edge.toKind = target.kind;
      adjustments.push({ op: patch.op, edgeId: edge.id, targetId: target.id, reason: patch.reason, evidence: patch.evidence || [], confidence: patch.confidence ?? 0.8 });
      continue;
    }

    if (patch.op === "remove_relation") {
      const edge = relations.find((item) => item.id === patch.edgeId);
      if (!edge) { rejected.push({ patch, errors: ["edge not found"] }); continue; }
      relations = relations.filter((item) => item.id !== edge.id);
      adjustments.push({ op: patch.op, edgeId: edge.id, reason: patch.reason, evidence: patch.evidence || [], confidence: patch.confidence ?? 0.8 });
      continue;
    }

    if (patch.op === "add_relation") {
      const from = entities.find((entity) => entity.id === patch.from || entity.name === patch.from);
      const to = entities.find((entity) => entity.id === patch.to || entity.name === patch.to);
      if (!from || !to || from.id === to.id) {
        rejected.push({ patch, errors: ["relation endpoints not found or self-loop"] });
        continue;
      }
      const edge = {
        id: "relation-" + Math.random().toString(36).slice(2, 8),
        from: from.id,
        to: to.id,
        toKind: to.kind,
        category: patch.category,
        subtype: patch.subtype || patch.category,
        directed: patch.directed !== false,
        mutual: patch.mutual === true,
        trust: Math.max(-100, Math.min(100, Number(patch.trust) || 0)),
        affection: Math.max(-100, Math.min(100, Number(patch.affection) || 0)),
        dependence: Math.max(0, Math.min(100, Number(patch.dependence) || 0)),
        power: Math.max(-1, Math.min(1, Number(patch.power) || 0)),
        intimacy: Math.max(0, Math.min(100, Number(patch.intimacy) || 0)),
        visibility: patch.visibility || "public",
        status: "inferred",
        evidence: patch.evidence || [],
        source: patch.source || {},
        confidence: Math.max(0, Math.min(1, Number(patch.confidence) || 0.5)),
        inferred: true
      };
      relations.push(edge);
      adjustments.push({ op: patch.op, edgeId: edge.id, from: from.id, to: to.id, reason: patch.reason, evidence: patch.evidence || [], confidence: edge.confidence });
      continue;
    }

    if (patch.op === "merge_stats") {
      const stats = patch.ids.map((id) => rulePack.stats.find((stat) => stat.id === id)).filter(Boolean);
      if (stats.length < 2) { rejected.push({ patch, errors: ["stats not found"] }); continue; }
      const canonical = stats.find((stat) => stat.id === patch.canonicalId) || stats[0];
      canonical.evidence = mergeArrays(canonical.evidence, ...stats.map((stat) => stat.evidence));
      rulePack.stats = rulePack.stats.filter((stat) => stat.id === canonical.id || !patch.ids.includes(stat.id));
      adjustments.push({ op: patch.op, ids: stats.map((stat) => stat.id), canonicalId: canonical.id, reason: patch.reason, evidence: patch.evidence || [], confidence: patch.confidence ?? 0.8 });
      continue;
    }

    if (patch.op === "fill_state") {
      const entity = entities.find((item) => item.id === patch.entityId);
      if (!entity || entity.kind !== "character") { rejected.push({ patch, errors: ["character not found"] }); continue; }
      const state = entity.state && typeof entity.state === "object" ? { ...entity.state } : {};
      const stats = new Map((rulePack.stats || []).map((stat) => [stat.id, stat]));
      const allowed = new Set([...CORE_STATE_KEYS, ...Object.keys(state), ...rulePack.stats?.map((stat) => stat.id) || []]);
      const changed = {};
      for (const [key, raw] of Object.entries(patch.state)) {
        if (!allowed.has(key)) continue;
        if (typeof raw !== "number" || !Number.isFinite(raw)) continue;
        if (state[key] !== undefined && state[key] !== null && state[key] !== "") continue;
        let value = raw;
        const stat = stats.get(key);
        if (stat && Number.isFinite(stat.min) && Number.isFinite(stat.max)) value = Math.max(stat.min, Math.min(stat.max, value));
        state[key] = value;
        changed[key] = value;
      }
      if (!Object.keys(changed).length) { rejected.push({ patch, errors: ["no missing allowed state fields"] }); continue; }
      entity.state = state;
      adjustments.push({ op: patch.op, entityId: entity.id, state: changed, reason: patch.reason, evidence: patch.evidence || [], confidence: patch.confidence ?? 0.7 });
      continue;
    }

    if (patch.op === "fill_value") {
      const entity = entities.find((item) => item.id === patch.entityId);
      if (!entity) { rejected.push({ patch, errors: ["entity not found"] }); continue; }
      const allowed = NUMERIC_FIELDS[entity.kind] || [];
      if (!allowed.includes(patch.field)) { rejected.push({ patch, errors: ["field not allowed for kind"] }); continue; }
      const current = entity[patch.field];
      if (current !== undefined && current !== null && current !== "") { rejected.push({ patch, errors: ["field already filled"] }); continue; }
      entity[patch.field] = patch.value;
      adjustments.push({ op: patch.op, entityId: entity.id, field: patch.field, value: patch.value, reason: patch.reason, evidence: patch.evidence || [], confidence: patch.confidence ?? 0.7 });
      continue;
    }

    if (patch.op === "fill_stat") {
      const stat = (rulePack.stats || []).find((item) => item.id === patch.statId);
      if (!stat) { rejected.push({ patch, errors: ["stat not found"] }); continue; }
      if (stat.default !== undefined && stat.default !== null && stat.default !== "") { rejected.push({ patch, errors: ["stat default already filled"] }); continue; }
      stat.default = patch.value;
      adjustments.push({ op: patch.op, statId: stat.id, value: patch.value, reason: patch.reason, evidence: patch.evidence || [], confidence: patch.confidence ?? 0.7 });
      continue;
    }

    if (patch.op === "quarantine") {
      for (const id of patch.ids || []) {
        const entity = entities.find((item) => item.id === id);
        if (entity) entity.quarantined = true;
      }
      adjustments.push({ op: patch.op, ids: patch.ids || [], reason: patch.reason, evidence: patch.evidence || [], confidence: patch.confidence ?? 0.5 });
    }
  }

  return { entities, relations, rulePack, adjustments, rejected };
}

export function summarizeAdjustments(adjustments = []) {
  return adjustments.reduce((acc, item) => {
    acc[item.op] = (acc[item.op] || 0) + 1;
    return acc;
  }, {});
}
