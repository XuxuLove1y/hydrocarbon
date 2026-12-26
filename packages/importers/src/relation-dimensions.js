const clamp = (value, min, max) => Math.max(min, Math.min(max, Number(value) || 0));

function parseObject(text) {
  const raw = String(text || "").trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
  const start = raw.indexOf("{");
  const end = raw.lastIndexOf("}");
  if (start < 0 || end <= start) throw new Error("relation dimension provider returned no JSON");
  return JSON.parse(raw.slice(start, end + 1));
}

export const RELATION_DIMENSION_PROMPT = [
  "你是关系维度分析器。",
  "根据每条关系的关系类型、证据、相关角色描述，给出关系强度。",
  "不需要精确，但必须有方向。",
  "trust: -100..100，负数不信任，正数信任",
  "affection: -100..100，负数反感，正数好感",
  "dependence: 0..100，依赖程度",
  "power: -1..1，负数对方更有权力，正数关系方更有权力",
  "intimacy: 0..100，亲密程度",
  "只有证据支持时才给非零值；没有明确记录就全部写 0，并标记 neutral: true。",
  "不得改变关系 ID、from、to、category、subtype，不得新增关系。",
  "只返回 JSON：{\"relations\":[{\"edgeId\",\"trust\",\"affection\",\"dependence\",\"power\",\"intimacy\",\"evidence\",\"confidence\"}]}。",
  "必须为输入中的每条关系返回一项。不要返回 Markdown 或解释。"
].join("\n");

export function createRelationDimensionEngine({ provider, maxTokens = 2600 } = {}) {
  if (!provider || typeof provider.complete !== "function") throw new Error("provider with complete() is required");

  async function run({ entities = [], relations = [] } = {}) {
    if (!relations.length) return { relations, dimensions: [], neutral: 0 };
    const context = {
      entities: entities.slice(0, 400).map((entity) => ({
        id: entity.id,
        kind: entity.kind,
        name: entity.name,
        description: String(entity.description || "").slice(0, 500)
      })),
      relations: relations.map((edge) => ({
        edgeId: edge.id,
        from: edge.from,
        to: edge.to,
        category: edge.category,
        subtype: edge.subtype,
        evidence: edge.evidence || []
      }))
    };
    const text = await provider.complete({
      system: RELATION_DIMENSION_PROMPT,
      user: JSON.stringify(context),
      maxTokens,
      temperature: 0.2
    });
    const parsed = parseObject(text);
    const items = Array.isArray(parsed.relations) ? parsed.relations : [];
    const byId = new Map(items.map((item) => [String(item.edgeId || ""), item]));
    let neutral = 0;
    const dimensions = [];
    const next = relations.map((edge) => {
      const item = byId.get(edge.id);
      if (!item) {
        neutral += 1;
        return { ...edge, trust: 0, affection: 0, dependence: 0, power: 0, intimacy: 0, neutral: true, dimensionSource: "neutral" };
      }
      const values = {
        trust: clamp(item.trust, -100, 100),
        affection: clamp(item.affection, -100, 100),
        dependence: clamp(item.dependence, 0, 100),
        power: clamp(item.power, -1, 1),
        intimacy: clamp(item.intimacy, 0, 100)
      };
      const isNeutral = Object.values(values).every((value) => value === 0);
      if (isNeutral) neutral += 1;
      dimensions.push({ edgeId: edge.id, ...values, evidence: Array.isArray(item.evidence) ? item.evidence : [], confidence: clamp(item.confidence, 0, 1), neutral: isNeutral });
      return {
        ...edge,
        ...values,
        neutral: isNeutral,
        dimensionSource: "llm",
        dimensionConfidence: clamp(item.confidence, 0, 1),
        dimensionEvidence: Array.isArray(item.evidence) ? item.evidence : []
      };
    });
    return { relations: next, dimensions, neutral };
  }

  return { run };
}
