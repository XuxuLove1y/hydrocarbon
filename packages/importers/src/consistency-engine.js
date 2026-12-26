import { applyConsistencyPatches, summarizeAdjustments, validatePatch } from "./consistency.js";

const MAX_CONTEXT_ENTITIES = 400;
const MAX_CONTEXT_RELATIONS = 1000;
const MAX_PATCHES = 80;
const CORE_STATE_KEYS = ["health", "sanity", "stamina", "mood", "stability", "infection", "fatigue", "will", "identity", "contamination"];

function clip(value, length) {
  return String(value || "").slice(0, length);
}

function recoverPatches(raw) {
  const patches = [];
  for (let i = 0; i < raw.length; i += 1) {
    if (raw[i] !== "{") continue;
    let depth = 0;
    let inString = false;
    let escaped = false;
    for (let j = i; j < raw.length; j += 1) {
      const char = raw[j];
      if (inString) {
        if (escaped) escaped = false;
        else if (char === "\\") escaped = true;
        else if (char === '"') inString = false;
        continue;
      }
      if (char === '"') { inString = true; continue; }
      if (char === "{") depth += 1;
      if (char === "}") depth -= 1;
      if (depth === 0) {
        try {
          const object = JSON.parse(raw.slice(i, j + 1));
          if (Array.isArray(object.patches)) return object.patches;
          if (object && object.op) patches.push(object);
        } catch (_) {}
        break;
      }
    }
  }
  return patches;
}

function parseObject(text) {
  const raw = String(text || "").trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
  const start = raw.indexOf("{");
  const end = raw.lastIndexOf("}");
  if (start < 0 || end <= start) throw new Error("consistency provider returned no JSON object");
  try {
    return JSON.parse(raw.slice(start, end + 1));
  } catch (error) {
    const recovered = recoverPatches(raw);
    if (recovered.length) return { patches: recovered };
    throw new Error("consistency provider returned invalid JSON: " + error.message);
  }
}

export function createConsistencyContext({ entities = [], relations = [], rulePack = {}, issues = [] }) {
  return {
    entities: entities.slice(0, MAX_CONTEXT_ENTITIES).map((entity) => ({
      id: entity.id,
      kind: entity.kind,
      name: entity.name,
      aliases: entity.aliases || [],
      triggers: (entity.triggers || []).slice(0, 12),
      description: clip(entity.description, 600),
      state: entity.state || {},
      inventory: entity.inventory || [],
      abilities: entity.abilities || [],
      damage: entity.damage ?? null,
      range: entity.range ?? null,
      cost: entity.cost ?? null,
      cooldown: entity.cooldown ?? null,
      weight: entity.weight ?? null,
      price: entity.price ?? null,
      confidence: entity.confidence,
      mergedCount: entity.mergedCount || 1
    })),
    relations: relations.slice(0, MAX_CONTEXT_RELATIONS),
    stats: (rulePack.stats || []).map((stat) => ({ id: stat.id, label: stat.label, type: stat.type, unit: stat.unit, default: stat.default ?? null, min: stat.min ?? null, max: stat.max ?? null })),
    stateKeys: [...new Set([...CORE_STATE_KEYS, ...(rulePack.stats || []).map((stat) => stat.id)])],
    rules: (rulePack.rules || []).slice(0, 200),
    unresolvedRules: (rulePack.unresolvedRules || []).slice(0, 200),
    issues: (issues || []).slice(0, 200)
  };
}

export const CONSISTENCY_SYSTEM_PROMPT = [
  "你是 V-model 的全局自洽编辑器。",
  "你会收到一个完整 Bundle 的实体、关系、规则和问题。",
  "你的任务不是列问题，而是提出最小、可验证的修正补丁。",
  "只返回 JSON：{\"patches\":[...]}。",
  "每个 patch 必须包含 op 字段；没有 op 的 patch 会被拒绝。",
  "允许的 patch：",
  "merge_entities {ids:[>=2], canonicalId, reason, evidence, confidence}",
  "rename_entity {id, name, aliases, reason, evidence, confidence}",
  "link_relation {edgeId, targetId, reason, evidence, confidence}",
  "add_relation {from, to, category, subtype, trust, affection, dependence, power, directed, mutual, evidence, reason, confidence}",
  "remove_relation {edgeId, reason, evidence, confidence}",
  "merge_stats {ids:[>=2], canonicalId, reason, evidence, confidence}",
  "fill_state {entityId, state:{statId:number}, reason, evidence, confidence}",
  "fill_value {entityId, field, value, reason, evidence, confidence}",
  "fill_stat {statId, value, reason, evidence, confidence}",
  "quarantine {ids, reason, evidence, confidence}",
  "不得创造实体、物品或数值；不得修改运行时的已有数值；不得删除唯一来源。",
  "fill_state / fill_value / fill_stat 只允许补缺失，不能覆盖已有值。",
  "fill_state 的 key 只能来自 stateKeys 或角色已有 state；数值必须在 stat 范围内。",
  "fill_value 只允许 weapon 的 damage/range/weight/price、ability 的 cost/cooldown、item 的 price/weight/cost。",
  "没有证据时不要补；缺失状态不能凭空编造。",
  "优先检查缺失状态和数值：character.state、weapon.damage/range/weight/price、ability.cost/cooldown、item.price/weight/cost。",
  "能从来源文本推导时，优先生成 fill_state / fill_value / fill_stat，而不是只处理关系。",
  "没有证据的调整不要提出；不确定的保持原样。",
  "不要返回 Markdown、解释或代码块。"
].join("\n");

export function createConsistencyEngine({ provider, maxPasses = 2, maxPatches = MAX_PATCHES, temperature = 0.2 } = {}) {
  if (!provider || typeof provider.complete !== "function") throw new Error("consistency provider with complete() is required");

  async function run(input) {
    let entities = [...(input.entities || [])];
    let relations = [...(input.relations || [])];
    let rulePack = { ...(input.rulePack || {}), stats: [...(input.rulePack?.stats || [])], rules: [...(input.rulePack?.rules || [])], unresolvedRules: [...(input.rulePack?.unresolvedRules || [])] };
    const adjustments = [];
    const rejected = [];
    let passes = 0;

    for (let pass = 0; pass < maxPasses; pass += 1) {
      const context = createConsistencyContext({ entities, relations, rulePack, issues: input.issues || [] });
      const text = await provider.complete({
        system: CONSISTENCY_SYSTEM_PROMPT,
        user: JSON.stringify(context),
        maxTokens: 2600,
        temperature
      });
      const parsed = parseObject(text);
      const patches = Array.isArray(parsed.patches) ? parsed.patches.slice(0, maxPatches) : [];
      passes += 1;
      if (!patches.length) break;
      const result = applyConsistencyPatches({ entities, relations, rulePack }, patches);
      entities = result.entities;
      relations = result.relations;
      rulePack = result.rulePack;
      adjustments.push(...result.adjustments);
      rejected.push(...result.rejected);
      if (!result.adjustments.length) break;
    }

    return {
      entities,
      relations,
      rulePack,
      adjustments,
      rejected,
      passes,
      summary: summarizeAdjustments(adjustments)
    };
  }

  return { run, systemPrompt: CONSISTENCY_SYSTEM_PROMPT };
}

export { validatePatch };
