import { KINDS, createDraft, missingFields, completeness } from "./templates.js";
import { buildRulePack, extractStatCandidates } from "./stats.js";
import { parseRelationText, mergeRelationEdges } from "./relations.js";
import { parseRuleText } from "./rules.js";
import { convertDraft, sourceTextOf } from "./core.js";
import { normalizeOwnerships, normalizeAffiliations } from "./ownership.js";
import { buildCoalECharacterStates, COAL_E_IMPORT_SCHEMA, COAL_E_CONVERTER } from "./coal-e.js";

const GENERIC = new Set(["未知", "未知者", "无名", "路人", "npc", "none", "unknown", "杂项"]);

function hashName(value) {
  let hash = 2166136261;
  for (const char of String(value || "")) {
    hash ^= char.codePointAt(0);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(36);
}

export function normalizeEntityKey(value) {
  return String(value || "")
    .toLowerCase()
    .replace(/^(人物|角色|干员|武器|物品|道具|能力|技能|阵营|势力|地点|世界|事件|杂项)\s*[：:·]\s*/, "")
    .replace(/[\s_·\-—,，。.!！?？【】\[\]()（）]/g, "")
    .trim();
}

function keysOf(draft) {
  const aliases = Array.isArray(draft.aliases) ? draft.aliases : [];
  return [...new Set([draft.name, ...aliases].map(normalizeEntityKey).filter((key) => key.length >= 1 && !GENERIC.has(key)))];
}

function mergeText(a, b) {
  const left = String(a || "").trim();
  const right = String(b || "").trim();
  if (!left) return right;
  if (!right) return left;
  return right.length > left.length ? right : left;
}

function mergeArrays(...lists) {
  return [...new Set(lists.flat().filter((item) => item != null).map(String).filter(Boolean))];
}

function mergeSources(a, b) {
  const list = [a, b].flat().filter(Boolean);
  const seen = new Set();
  return list.filter((source) => {
    const key = JSON.stringify(source);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function mergeDrafts(group) {
  const sorted = [...group].sort((a, b) => (completeness(b) - completeness(a)) || ((b.confidence || 0) - (a.confidence || 0)));
  const master = sorted[0];
  const merged = { ...master };
  for (const draft of sorted.slice(1)) {
    for (const key of Object.keys(draft)) {
      if (["id", "kind", "name", "source", "warnings", "confidence", "missing"].includes(key)) continue;
      if (Array.isArray(draft[key])) merged[key] = key === "relationEdges" ? mergeRelationEdges([...(merged[key] || []), ...draft[key]]) : mergeArrays(merged[key], draft[key]);
      else if (typeof draft[key] === "string") merged[key] = mergeText(merged[key], draft[key]);
    }
    merged.aliases = mergeArrays(merged.aliases, draft.aliases, [draft.name]);
    merged.triggers = mergeArrays(merged.triggers, draft.triggers);
    merged.warnings = mergeArrays(merged.warnings, draft.warnings);
  }
  merged.id = master.kind + "-" + hashName(master.name);
  merged.name = master.name;
  merged.aliases = mergeArrays(merged.aliases, [master.name]).filter((item) => normalizeEntityKey(item) !== normalizeEntityKey(master.name));
  merged.source = mergeSources(sorted.map((draft) => draft.source));
  merged.mergedFrom = sorted.map((draft) => ({ id: draft.id, name: draft.name, source: draft.source }));
  merged.confidence = Math.max(...sorted.map((draft) => Number(draft.confidence) || 0));
  merged.missing = missingFields(merged);
  return merged;
}

export function resolveEntities(drafts) {
  const groups = [];
  for (const draft of drafts) {
    const keys = keysOf(draft);
    const matches = groups.filter((group) => group.kind === draft.kind && group.keys.some((key) => keys.includes(key)));
    if (!matches.length) {
      groups.push({ kind: draft.kind, keys, drafts: [draft] });
      continue;
    }
    const first = matches[0];
    first.keys = [...new Set([...first.keys, ...keys])];
    first.drafts.push(draft);
    for (const extra of matches.slice(1)) {
      first.keys = [...new Set([...first.keys, ...extra.keys])];
      first.drafts.push(...extra.drafts);
      groups.splice(groups.indexOf(extra), 1);
    }
  }
  return groups.map((group) => ({
    ...mergeDrafts(group.drafts),
    mergedCount: group.drafts.length
  }));
}

export function buildRelations(entities) {
  const byKey = new Map();
  for (const entity of entities) {
    for (const key of keysOf(entity)) if (!byKey.has(key)) byKey.set(key, entity);
  }
  const relations = [];
  const unresolved = [];
  for (const entity of entities) {
    const edges = (entity.relationEdges?.length ? entity.relationEdges : parseRelationText((entity.relations || []).join("\n"), { from: entity.name, source: entity.source }));
    for (const edge of edges) {
      const target = byKey.get(normalizeEntityKey(edge.to));
      if (!target) {
        unresolved.push({ from: entity.id, text: edge.to || edge.evidence, reason: "unknown_target" });
        continue;
      }
      relations.push({
        ...edge,
        id: "relation-" + hashName(entity.id + ":" + target.id + ":" + edge.category + ":" + edge.subtype),
        from: entity.id,
        to: target.id,
        toKind: target.kind,
        label: edge.subtype,
        source: edge.source || entity.source,
        confidence: edge.confidence || entity.confidence
      });
    }
  }
  return { relations: mergeRelationEdges(relations), unresolved };
}

const EXCLUDED_GROUPS = new Set(["总纲", "世界规则", "人物核心", "人物外围", "人物", "地点", "场景", "物品", "冲突", "机密", "经济", "势力与称谓", "示例角色机制", "人物使用规则", "内网与干员信息档案"]);

function groupEntities(drafts) {
  const groups = new Map();
  for (const draft of drafts) {
    const group = String(draft.source?.group || "").trim();
    if (!group || EXCLUDED_GROUPS.has(group)) continue;
    if (!groups.has(group)) groups.set(group, []);
    groups.get(group).push(draft);
  }
  return [...groups.entries()].filter(([, list]) => list.length >= 2).map(([group, list]) => ({
    id: "faction-" + hashName(group),
    kind: "faction",
    name: group,
    aliases: [],
    triggers: [],
    tags: [group],
    description: "来源分组：" + group,
    source: { provider: "bundle", group },
    confidence: 0.55,
    mergedCount: 1,
    mergedFrom: list.map((draft) => ({ id: draft.id, name: draft.name, source: draft.source })),
    relations: [],
    ruleTexts: []
  }));
}

export function buildBundle({ name = "未命名书库", worldbooks = [], cards = [], errors = [], translation = null, ownerships = [], affiliations = [] } = {}) {
  const allDrafts = [...worldbooks.flatMap((book) => book.drafts || []), ...cards.flatMap((card) => [card.draft, ...(card.embeddedDrafts || [])]).filter(Boolean)];
  const seen = new Set();
  const drafts = allDrafts.filter((draft) => {
    const fp = draft.fingerprint || hashName([draft.kind, draft.name, draft.description].join("\n"));
    if (seen.has(fp)) return false;
    seen.add(fp);
    return true;
  });
  const entities = resolveEntities(drafts);
  const groups = groupEntities(drafts);
  for (const group of groups) {
    if (!entities.some((entity) => normalizeEntityKey(entity.name) === normalizeEntityKey(group.name))) entities.push(group);
  }
  const characterStates = buildCoalECharacterStates(entities);
  const relationResult = buildRelations(entities);
  const allText = drafts.map(sourceTextOf).join("\n\n");
  const candidates = extractStatCandidates(allText);
  const ruleText = drafts.flatMap((draft) => draft.ruleTexts || []).join("\n");
  const parsedRules = parseRuleText(ruleText, { source: { provider: "bundle" } });
  const rulePack = {
    ...buildRulePack(candidates, {
      id: "bundle." + hashName(name),
      genre: "inferred",
      source: { provider: "bundle" }
    }),
    facts: [],
    rules: parsedRules.rules,
    unresolvedRules: parsedRules.unresolvedRules
  };
  const issues = [];
  for (const entity of entities) {
    if ((entity.confidence || 0) < 0.55) issues.push({ id: entity.id, kind: "low_confidence", text: entity.name + " 置信度低" });
    if (entity.missing?.length) issues.push({ id: entity.id, kind: "missing_required", text: entity.name + " 缺少 " + entity.missing.join(", ") });
  }
  for (const item of relationResult.unresolved) issues.push({ kind: "relation_target", text: "关系目标未知：" + item.text });
  for (const item of parsedRules.unresolvedRules) issues.push({ kind: "rule_unresolved", text: "规则未能拆分：" + item.text });
  for (const error of errors) issues.push({ kind: "source_error", text: error });
  const glossary = {};
  for (const entity of entities) {
    for (const alias of [entity.name, ...(entity.aliases || [])]) {
      if (alias) glossary[normalizeEntityKey(alias)] = entity.name;
    }
  }
  const stamp = {
    schemaVersion: COAL_E_IMPORT_SCHEMA,
    converter: COAL_E_CONVERTER,
    targetSchema: "coal-e.character-state/1",
    sourceFormat: worldbooks.length && cards.length ? "st-worldbook+st-character-card" : worldbooks.length ? "st-worldbook" : "st-character-card",
    sourceHash: hashName(name + ":" + drafts.length + ":" + entities.length + ":" + allText.length),
    importedAt: new Date().toISOString(),
    translation: translation || { status: "structural", targetLocale: null, model: null, glossaryHash: hashName(JSON.stringify(glossary)), targetSchema: "coal-e.character-state/1" }
  };
  const bundle = {
    id: "bundle-" + hashName(name + ":" + drafts.length + ":" + entities.length),
    name,
    sourceCount: worldbooks.length + cards.length,
    entryCount: drafts.length,
    entityCount: entities.length,
    generatedAt: stamp.importedAt,
    stamp
  };
  const rawWorldbooks = [
    ...worldbooks.map((book) => book.worldbook),
    ...cards.map((card) => card.worldbook)
  ].filter(Boolean);
  const seenWorldbookEntries = new Set();
  const normalizedWorldbooks = rawWorldbooks
    .sort((a, b) => (a.entries?.length || 0) - (b.entries?.length || 0))
    .map((book) => {
      const entries = (book.entries || []).filter((entry) => {
        const key = [entry.title, entry.content, (entry.activation?.keys || []).join("|")].join("\n");
        if (seenWorldbookEntries.has(key)) return false;
        seenWorldbookEntries.add(key);
        return true;
      });
      return { ...book, entries };
    })
    .filter((book) => book.entries.length > 0);
  const worldbookEntries = normalizedWorldbooks.reduce((sum, book) => sum + (book.entries?.length || 0), 0);
  const sources = [
    ...worldbooks.map((book) => ({ name: book.book?.name || "worldbook", type: "worldbook", entries: book.entries?.length || 0 })),
    ...cards.map((card) => ({ name: card.draft?.name || "character", type: "character", entries: 1 + (card.embeddedDrafts?.length || 0) }))
  ];
  const relationPriority = { kinship: 0, emotional: 1, organization: 2, social: 3, conflict: 4, spatial: 5, transactional: 6, acquaintance: 7 };
  const relations = [...relationResult.relations].sort((a, b) => (relationPriority[a.category] ?? 9) - (relationPriority[b.category] ?? 9) || String(a.evidence).localeCompare(String(b.evidence)));
  const normalizedOwnerships = normalizeOwnerships(ownerships);
  const normalizedAffiliations = normalizeAffiliations(affiliations);

  return {
    schemaVersion: COAL_E_IMPORT_SCHEMA,
    converter: COAL_E_CONVERTER,
    bundle,
    stamp,
    sources,
    worldbooks: normalizedWorldbooks,
    characterStates,
    entities,
    relations,
    ownerships: normalizedOwnerships,
    affiliations: normalizedAffiliations,
    unresolvedRelations: relationResult.unresolved,
    rulePack,
    glossary,
    issues,
    counts: {
      worldbooks: worldbooks.length,
      cards: cards.length,
      characterStates: Object.keys(characterStates).length,
      drafts: drafts.length,
      entities: entities.length,
      relations: relationResult.relations.length,
      ownerships: normalizedOwnerships.length,
      affiliations: normalizedAffiliations.length,
      rules: parsedRules.rules.length + parsedRules.unresolvedRules.length,
      worldbookEntries,
      issues: issues.length
    }
  };
}

export function convertEntity(entity, rulePack) {
  if (entity.kind !== "character") return null;
  return convertDraft(entity, {
    genre: rulePack?.genre || "inferred",
    existingStats: rulePack?.stats || []
  });
}
