import { createDraft } from "./templates.js";
import { mergeRelationEdges, parseRelationText } from "./relations.js";
import { parseRuleSections } from "./rules.js";
import { parseStWorldbookBook } from "../../worldbook/src/index.js";

const TITLE_HINTS = [
  { prefix: "人物", kind: "character" },
  { prefix: "角色", kind: "character" },
  { prefix: "干员", kind: "character" },
  { prefix: "地点", kind: "location" },
  { prefix: "场景", kind: "location" },
  { prefix: "物品", kind: "item" },
  { prefix: "武器", kind: "weapon" },
  { prefix: "能力", kind: "ability" },
  { prefix: "阵营", kind: "faction" },
  { prefix: "势力", kind: "faction" },
  { prefix: "世界", kind: "world" },
  { prefix: "规则", kind: "world" },
  { prefix: "事件", kind: "event" },
  { prefix: "总纲", kind: "lore" }
];

const GROUP_HINTS = [
  { prefix: "总纲", kind: "lore" },
  { prefix: "世界规则", kind: "world" },
  { prefix: "人物核心", kind: "character" },
  { prefix: "人物外围", kind: "character" },
  { prefix: "人物", kind: "character" },
  { prefix: "地点", kind: "location" },
  { prefix: "场景", kind: "location" },
  { prefix: "物品", kind: "item" },
  { prefix: "冲突", kind: "event" },
  { prefix: "机密", kind: "lore" },
  { prefix: "经济", kind: "world" }
];

const STRONG = [
  { kind: "character", words: ["【外貌】", "【性格】", "【关系】", "【声音】", "【称呼】", "【禁用】", "【示范】"] },
  { kind: "weapon", words: ["武器", "刀", "剑", "枪", "弩", "炮", "弹药", "射程", "伤害"] },
  { kind: "ability", words: ["能力", "技能", "法术", "技艺", "源石技艺", "天赋", "消耗", "冷却"] },
  { kind: "faction", words: ["阵营", "势力", "组织", "团体", "军团", "议会"] },
  { kind: "location", words: ["地点", "城市", "地区", "区域", "村庄", "营地", "设施", "据点"] },
  { kind: "event", words: ["事件", "战役", "历史", "时间线", "灾变"] },
  { kind: "item", words: ["物品", "道具", "材料", "食物", "消耗品", "设备", "装备"] },
  { kind: "world", words: ["世界", "大陆", "国家", "地理", "文化", "规则", "种族"] }
];

function textOf(value) {
  if (Array.isArray(value)) return value.join(" ");
  return String(value || "");
}

export function normalizeStEntries(data) {
  const source = Array.isArray(data) ? data : data && typeof data === "object" ? Object.values(data.entries || data) : [];
  return source.map((entry, index) => {
    if (!entry || typeof entry !== "object") return null;
    const keys = Array.isArray(entry.key) ? entry.key : Array.isArray(entry.keys) ? entry.keys : [];
    const content = String(entry.content || "").trim();
    if (!content) return null;
    return {
      id: String(entry.uid ?? entry.id ?? index),
      title: String(entry.comment || entry.title || keys[0] || "未命名条目").replace(/\s*·\s*外围人物\s*/g, "").trim(),
      keys: keys.map(String).filter(Boolean),
      content,
      group: String(entry.group || "").trim(),
      order: Number(entry.order) || 0,
      enabled: entry.disable !== true,
      raw: entry
    };
  }).filter(Boolean).filter((entry) => entry.enabled);
}

export function parseSections(content) {
  const text = String(content || "");
  const matches = [];
  const re = /(?:^|\n)\s*(?:【([^】]{1,24})】|#{1,4}\s*([^\n]+)|\*\*([^*]{1,24})\*\*)\s*/g;
  let match;
  while ((match = re.exec(text))) {
    const title = (match[1] || match[2] || match[3] || "").trim();
    if (title) matches.push({ title, start: match.index, end: re.lastIndex });
  }
  if (!matches.length) return { 正文: text.trim(), _list: [] };
  const sections = {};
  const list = [];
  const lead = text.slice(0, matches[0].start).trim();
  if (lead) sections["正文"] = lead;
  matches.forEach((item, index) => {
    const end = index + 1 < matches.length ? matches[index + 1].start : text.length;
    sections[item.title] = text.slice(item.end, end).trim();
    list.push({ title: item.title, text: sections[item.title] });
  });
  sections._list = list;
  return sections;
}

function sectionText(sections, names) {
  const hits = [];
  for (const [title, value] of Object.entries(sections)) {
    if (title === "_list") continue;
    if (names.some((name) => title.includes(name))) hits.push(value);
  }
  return hits.filter(Boolean).join("\n\n").trim();
}

function splitList(value) {
  return String(value || "").split(/[\n、,，/；;]+/).map((item) => item.trim()).filter(Boolean);
}

export function classifyEntry(entry) {
  const title = entry.title + " " + entry.group + " " + entry.keys.join(" ");
  const content = entry.content;
  const scores = {};
  const reasons = {};
  for (const rule of STRONG) {
    let score = 0;
    const hits = [];
    for (const word of rule.words) {
      if (title.includes(word)) { score += 3; hits.push("title:" + word); }
      else if (content.includes("【" + word + "】") || content.includes(word)) { score += 1; hits.push("content:" + word); }
    }
    scores[rule.kind] = score;
    reasons[rule.kind] = hits.slice(0, 5);
  }
  const titleHint = TITLE_HINTS.find((item) => entry.title.startsWith(item.prefix));
  if (titleHint) return { kind: titleHint.kind, confidence: 0.9, reasons: ["title:" + titleHint.prefix] };
  const groupHint = GROUP_HINTS.find((item) => entry.group && entry.group.includes(item.prefix));
  if (groupHint) return { kind: groupHint.kind, confidence: 0.9, reasons: ["group:" + entry.group] };
  const kind = Object.entries(scores).sort((a, b) => b[1] - a[1])[0];
  if (!kind || kind[1] === 0) return { kind: "lore", confidence: 0.3, reasons: ["fallback"] };
  const total = Object.values(scores).reduce((sum, value) => sum + value, 0);
  return {
    kind: kind[0],
    confidence: Math.min(0.95, 0.45 + kind[1] / Math.max(10, total) * 0.5),
    reasons: reasons[kind[0]]
  };
}

function fingerprint(value) {
  let h = 2166136261;
  for (const char of String(value || "")) {
    h ^= char.codePointAt(0);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(36);
}

function nameAliases(title, keys) {
  const name = cleanName(title);
  const normalized = String(name).toLowerCase().replace(/[\s_\-·,，。.!！?？【】\[\]()（）]/g, "");
  return [...new Set(keys.filter((key) => {
    const raw = String(key || "").trim();
    if (!raw) return false;
    const value = raw.toLowerCase().replace(/[\s_\-·,，。.!！?？【】\[\]()（）]/g, "");
    if (value === normalized) return true;
    return /^[a-z0-9][a-z0-9 .'-]*$/i.test(raw);
  }))];
}

function cleanName(value) {
  return String(value || "")
    .replace(/^(人物|角色|干员|武器|物品|道具|能力|技能|阵营|势力|地点|世界|事件|杂项)\s*[：:·]\s*/, "")
    .replace(/\s*·\s*(核心人物|外围人物|人物核心|人物外围)\s*$/, "")
    .trim() || String(value || "");
}

function baseFields(entry, kind, bookId = "") {
  const source = {
    provider: "st-worldbook",
    bookId,
    entryId: entry.id,
    title: entry.title,
    group: entry.group
  };
  return {
    name: cleanName(entry.title),
    description: entry.content,
    tags: entry.group ? [entry.group] : [],
    fingerprint: fingerprint(entry.title + "\n" + entry.content + "\n" + entry.keys.join("|")),
    ruleTexts: [],
    source
  };
}

function mapCharacter(entry, sections, fields) {
  fields.aliases = nameAliases(entry.title, entry.keys);
  fields.triggers = entry.keys;
  fields.role = entry.group;
  fields.appearance = sectionText(sections, ["外貌", "外观", "形象"]);
  fields.personality = sectionText(sections, ["性格", "个性"]);
  fields.background = sectionText(sections, ["背景", "经历", "过去"]);
  fields.motivation = sectionText(sections, ["目标", "动机", "愿望"]);
  fields.goals = sectionText(sections, ["目标", "目的"]);
  fields.fears = sectionText(sections, ["恐惧", "害怕"]);
  fields.secrets = sectionText(sections, ["秘密", "隐瞒"]);
  fields.abilities = splitList(sectionText(sections, ["能力", "技能", "技艺"]));
  fields.equipment = splitList(sectionText(sections, ["装备", "武器", "物品"]));
  fields.relations = splitList(sectionText(sections, ["关系", "人际", "社会关系", "人际关系", "亲属关系", "同伴", "称呼"]));
  const addressText = sectionText(sections, ["称呼"]);
  const explicitRelations = fields.relations.join("\n");
  const inferredRelations = parseRelationText(fields.description, { from: fields.name, source: fields.source, allowBare: false });
  fields.relationEdges = mergeRelationEdges([
    ...parseRelationText(explicitRelations, { from: fields.name, source: fields.source }),
    ...parseRelationText(addressText, { from: fields.name, source: fields.source, allowBare: true, splitAll: true }),
    ...inferredRelations
  ]);
  fields.knowledge = splitList(sectionText(sections, ["知识", "情报"]));
  fields.inventory = [];
  fields.location = sectionText(sections, ["位置", "所在地", "当前地点"]);
  fields.health = sectionText(sections, ["健康", "身体状况", "伤势"]);
  fields.sanity = sectionText(sections, ["精神", "理智", "心理状态"]);
  fields.satiety = sectionText(sections, ["饱食", "饥饿"]);
  fields.conditions = splitList(sectionText(sections, ["状态", "异常", "症状"]));
  fields.narrative = {};
  return fields;
}

function mapWorld(entry, sections, fields) {
  fields.setting = entry.content;
  fields.summary = entry.content.split(/\n/).find(Boolean) || "";
  fields.geography = sectionText(sections, ["地理", "地形"]);
  fields.history = sectionText(sections, ["历史", "纪年"]);
  fields.cultures = sectionText(sections, ["文化", "习俗"]);
  fields.rules = sectionText(sections, ["规则", "法则", "体系"]);
  fields.themes = sectionText(sections, ["主题"]);
  fields.tone = sectionText(sections, ["基调", "风格"]);
  fields.conflicts = sectionText(sections, ["冲突", "矛盾"]);
  fields.factions = splitList(sectionText(sections, ["阵营", "势力"]));
  fields.locations = splitList(sectionText(sections, ["地点", "地区"]));
  fields.timeline = splitList(sectionText(sections, ["时间线", "事件"]));
  return fields;
}

function mapLocation(entry, sections, fields) {
  fields.parent = sectionText(sections, ["上级", "所属", "父级"]);
  fields.controlledBy = sectionText(sections, ["控制", "占领", "归属"]);
  fields.features = splitList(sectionText(sections, ["特征", "设施", "建筑"]));
  fields.exits = splitList(sectionText(sections, ["出口", "通道"]));
  return fields;
}

function mapFaction(entry, sections, fields) {
  fields.aliases = entry.keys;
  fields.goals = sectionText(sections, ["目标", "目的", "纲领"]);
  fields.resources = sectionText(sections, ["资源", "力量"]);
  fields.relations = splitList(sectionText(sections, ["关系", "盟友", "敌人"]));
  return fields;
}

function mapItem(entry, sections, fields) {
  fields.category = sectionText(sections, ["类型", "分类", "类别"]) || entry.group;
  fields.effects = splitList(sectionText(sections, ["效果", "作用", "用途"]));
  return fields;
}

function mapWeapon(entry, sections, fields) {
  fields.category = sectionText(sections, ["类型", "分类"]) || "weapon";
  fields.properties = splitList(sectionText(sections, ["特性", "属性", "效果"]));
  fields.ammo = sectionText(sections, ["弹药", "装填"]);
  fields.damage = null;
  fields.range = null;
  return fields;
}

function mapAbility(entry, sections, fields) {
  fields.type = sectionText(sections, ["类型", "分类"]) || entry.group;
  fields.effect = sectionText(sections, ["效果", "作用"]) || entry.content;
  fields.range = sectionText(sections, ["范围", "射程"]);
  fields.cost = null;
  fields.cooldown = null;
  return fields;
}

function mapEvent(entry, sections, fields) {
  fields.triggers = sectionText(sections, ["触发", "起因"]);
  fields.conditions = sectionText(sections, ["条件", "前提"]);
  fields.deadline = sectionText(sections, ["期限", "时间"]);
  fields.outcomes = sectionText(sections, ["结果", "后果"]);
  fields.participants = splitList(sectionText(sections, ["参与者", "相关人物"]));
  return fields;
}

export function mapEntry(entry, { bookId = "" } = {}) {
  const classification = classifyEntry(entry);
  const sections = parseSections(entry.content);
  const fields = baseFields(entry, classification.kind, bookId);
  const ruleData = parseRuleSections(sections, fields.source);
  fields.ruleTexts = ruleData.rules.map((rule) => rule.text).concat(ruleData.unresolvedRules.map((rule) => rule.text));
  const warnings = [];
  if (classification.confidence < 0.6) warnings.push("low_confidence");
  if (sectionText(sections, ["武器"]) && classification.kind === "character") warnings.push("contains_weapon_section");
  if (/[【#]\s*(物品|道具)/.test(entry.content) && classification.kind !== "item") warnings.push("contains_item_section");
  if (classification.kind === "character") mapCharacter(entry, sections, fields);
  else if (classification.kind === "world") mapWorld(entry, sections, fields);
  else if (classification.kind === "location") mapLocation(entry, sections, fields);
  else if (classification.kind === "faction") mapFaction(entry, sections, fields);
  else if (classification.kind === "item") mapItem(entry, sections, fields);
  else if (classification.kind === "weapon") mapWeapon(entry, sections, fields);
  else if (classification.kind === "ability") mapAbility(entry, sections, fields);
  else if (classification.kind === "event") mapEvent(entry, sections, fields);
  else {
    fields.description = entry.content;
  }
  return createDraft(classification.kind, fields, fields.source, {
    confidence: classification.confidence,
    warnings
  });
}

export function parseStWorldbook(data, { name = "", bookId = "" } = {}) {
  const entries = normalizeStEntries(data);
  const id = bookId || "st-book-" + Math.random().toString(36).slice(2, 8);
  const drafts = entries.map((entry) => mapEntry(entry, { bookId: id }));
  const unresolved = drafts
    .map((draft, index) => ({ draft, index }))
    .filter((item) => item.draft.confidence < 0.55)
    .map((item) => ({
      entryId: entries[item.index].id,
      title: entries[item.index].title,
      reason: "low_confidence",
      draftId: item.draft.id
    }));
  const worldbook = parseStWorldbookBook(data, { id, name: name || "ST Worldbook" });
  return {
    book: { id, name: name || "ST Worldbook", entryCount: entries.length },
    entries,
    drafts,
    unresolved,
    worldbook
  };
}
