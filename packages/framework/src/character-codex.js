// 人物图鉴共享逻辑（浏览器运行时 + Node 服务端）：
// 哪些人物可入图鉴、如何从文本/时间线判断“已遇见”、如何清洗世界书介绍、
// 何时需要 AI 补写介绍、AI 提示词与输出清洗。纯函数，无 IO、无依赖。
import { locationsShareScene } from "./location.js";

export const CODEX_SCHEMA_VERSION = 1;
export const CODEX_INTRO_MIN_LENGTH = 24;
export const CODEX_MAX_WORLDBOOK_INTRO = 900;
export const CODEX_MAX_AI_INTRO = 520;

// 世界书里常被误转成“角色”的设定/规则/表格条目：不进图鉴。
export const CODEX_META_NAME_PATTERN = /(使用规则|称呼表|人物表|角色表|关系表|人物关系|规则说明|世界规则|设定集|世界观|人物介绍|角色介绍|阅读须知|使用说明|导读|指南|索引|目录|年表|时间线|背景设定|免责声明)/;

// 角色卡里给模型看的扮演指令段：不进玩家图鉴介绍。
const DROP_SECTION_PATTERN = /^\s*【\s*(禁用|示范|规则|演绎|互动|称呼|声音|情绪|动作|输出|格式|注意|提示|边界|口头禅|台词|示例|扮演|角色扮演|补充说明|作者注|备注)\s*】/;
const ANY_SECTION_PATTERN = /^\s*【\s*([^】]{1,14})\s*】\s*/;
const MECHANICAL_CLAUSE_PATTERN = /(力量|敏捷|体质|智力|意志|感知|魅力|幸运|耐力|精神|生命值|理智值|体力|攻击力|防御力|命中|闪避|速度|技能|能力值|属性|等级|HP|MP|SAN|ATK|DEF)\s*[:：]?\s*[+\-]?\d+(?:\s*[\/／]\s*\d+)?/gi;
const MECHANICAL_LINE_PATTERN = /^\s*(属性|能力|技能|数值|等级|装备|状态数值|战斗数据)\s*[:：]/;

// 单字中文名的常见误伤词：如“陈”出现在“陈旧/陈述/陈设”里。
const SINGLE_CJK_FALSE_NEXT = "述旧列设词年酒醋米皮腐规默情续迹明";
const SINGLE_CJK_FALSE_PREV = "陈";

const text = (value) => String(value ?? "").trim();
const unique = (values) => [...new Set(values.map(text).filter(Boolean))];

function escapeRegExp(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function isCjk(value) {
  return /[\u3400-\u9fff]/.test(String(value || ""));
}

function isAsciiTerm(value) {
  return /^[A-Za-z0-9][A-Za-z0-9 .'\-]*$/.test(String(value || ""));
}

export function isCodexCandidate(entity) {
  if (!entity || typeof entity !== "object") return false;
  if (!text(entity.id) || !text(entity.name)) return false;
  if (entity.kind && text(entity.kind) !== "character") return false;
  if (CODEX_META_NAME_PATTERN.test(text(entity.name))) return false;
  return true;
}

// 用于“已遇见”匹配的称呼：正式名、别名、触发词、括号内外写法。
export function characterMatchTerms(entity) {
  const terms = [];
  const add = (value) => {
    const term = text(value);
    if (!term) return;
    terms.push(term);
    if (/[（(]/.test(term)) {
      for (const part of term.match(/[^（()）]+/g) || []) add(part);
    }
  };
  add(entity?.name);
  for (const alias of Array.isArray(entity?.aliases) ? entity.aliases : []) add(alias);
  for (const trigger of Array.isArray(entity?.triggers) ? entity.triggers : []) add(trigger);
  return unique(terms).sort((a, b) => b.length - a.length || a.localeCompare(b));
}

function findTermIndex(haystack, term) {
  const body = String(haystack || "");
  const target = text(term);
  if (!body || !target) return -1;
  if (isAsciiTerm(target)) {
    // 英文/字母名要求词边界：避免 “W” 命中普通英文单词里的 w，或 “ACE” 命中 place。
    const flags = target.length >= 3 ? "i" : "";
    const pattern = new RegExp(`(?<![A-Za-z0-9])${escapeRegExp(target)}(?![A-Za-z0-9])`, flags);
    const match = pattern.exec(body);
    return match ? match.index : -1;
  }
  if (isCjk(target) && [...target].length === 1) {
    let from = 0;
    while (from < body.length) {
      const index = body.indexOf(target, from);
      if (index === -1) return -1;
      const prev = index > 0 ? body[index - 1] : "";
      const next = body[index + target.length] || "";
      const falsePositive = (prev && SINGLE_CJK_FALSE_PREV.includes(prev)) || (next && SINGLE_CJK_FALSE_NEXT.includes(next));
      if (!falsePositive) return index;
      from = index + target.length;
    }
    return -1;
  }
  return body.indexOf(target);
}

export function matchTextForCharacter(haystack, entity) {
  for (const term of characterMatchTerms(entity)) {
    // 单字中文名允许命中（如“陈”），但已排除常见误伤词。
    if (isCjk(term) && [...term].length === 1) {
      const index = findTermIndex(haystack, term);
      if (index >= 0) return { term, index };
      continue;
    }
    // 允许单字母英文名（如 W）：findTermIndex 对 ASCII 强制词边界，不会命中普通单词内部。
    const index = findTermIndex(haystack, term);
    if (index >= 0) return { term, index };
  }
  return null;
}

export function excerptAround(value, index, length, radius = 64) {
  const body = String(value || "").replace(/\s+/g, " ").trim();
  if (!body) return "";
  const start = Math.max(0, index - radius);
  const end = Math.min(body.length, index + length + radius);
  return `${start > 0 ? "…" : ""}${body.slice(start, end)}${end < body.length ? "…" : ""}`;
}

// 从对话记录中挑出可判断“遇见”的文本：开场/场景描述/旁白。
// 玩家输入不算“已遇见”（只提到名字不等于见到本人）；订单、系统提示、角色行动事件也不算
// （角色行动/意图可能发生在别处，不能据此认定玩家见过）。
export function collectEncounterTexts({ transcript = [], scene = null, opening = "" } = {}) {
  const texts = [];
  const push = (value) => {
    const body = text(value);
    if (body && !texts.includes(body)) texts.push(body);
  };
  const allowedRoles = new Set(["scene", "narrator"]);
  for (const entry of Array.isArray(transcript) ? transcript : []) {
    if (!entry || !allowedRoles.has(text(entry.role))) continue;
    push(entry.text);
  }
  if (scene && typeof scene === "object") push(scene.description);
  push(opening);
  return texts;
}

// 只有“社交/发现”类时间线事件能证明遇见：
// - terminal-chat：终端通讯联系人；
// - entity-discovered：行动中发现的角色实体。
// object-created（开局为每个角色创建状态对象时也会生成！）、actor-intent（可能是别处行动）、
// player-major-event（收件人只是事件受众）等一律不计入，否则会把全图鉴一次性收录。
export const ENCOUNTER_TIMELINE_KINDS = Object.freeze(["terminal-chat", "entity-discovered"]);

function timelineSignals(event) {
  const kind = text(event?.kind);
  const payload = event?.payload && typeof event.payload === "object" ? event.payload : {};
  let ids = [];
  let texts = [];
  if (kind === "terminal-chat") {
    ids = [...(Array.isArray(event?.participants) ? event.participants : []), payload.contactId];
    texts = [payload.label, payload.contactName];
  } else if (kind === "entity-discovered") {
    ids = [payload.entityId];
    texts = [payload.name];
  }
  return { kind, ids: unique(ids.map((value) => String(value || ""))), texts: unique(texts) };
}

// 当前场景中实际在场的 NPC（位置与玩家同场景；排除玩家、死亡/退出角色）。
// 角色卡没有地点时不会误判；AI 通过 location 效果把 NPC 移到同场景时会命中。
export function presentCharacterIds(actors = [], actor = null) {
  const current = actor || {};
  const location = text(current.location);
  if (!location) return [];
  return unique((Array.isArray(actors) ? actors : [])
    .filter((item) => item && text(item.id) && text(item.id) !== text(current.id))
    .filter((item) => !["dead", "exited", "retired"].includes(text(item.lifecycleState)))
    .filter((item) => text(item.location) && locationsShareScene(location, text(item.location)))
    .map((item) => text(item.id)));
}

// 返回按“首次出现顺序”排列的已遇见人物：
// 先按文本（开场→旁白→场景描述）的首次出现位置，再按在场角色，最后按社交/发现时间线补充。
export function findEncounteredCharacters({ characters = [], texts = [], timeline = [], presentIds = [], excludeIds = [] } = {}) {
  const excluded = new Set((Array.isArray(excludeIds) ? excludeIds : []).map((value) => text(value)).filter(Boolean));
  const candidates = (Array.isArray(characters) ? characters : [])
    .filter(isCodexCandidate)
    .filter((entity) => !excluded.has(text(entity.id)));
  const seen = new Set();
  const found = [];
  const pushFound = (entity, { matchedName = "", source = "text", excerpt = "", event = null } = {}) => {
    if (seen.has(entity.id)) return;
    seen.add(entity.id);
    found.push({
      id: text(entity.id),
      name: text(entity.name),
      matchedName: text(matchedName) || text(entity.name),
      source,
      excerpt: text(excerpt).slice(0, 240),
      ...(event ? { timelineKind: text(event.kind), timelineId: text(event.id) } : {})
    });
  };

  for (const rawText of Array.isArray(texts) ? texts : []) {
    const body = text(rawText);
    if (!body) continue;
    const hits = [];
    for (const entity of candidates) {
      if (seen.has(entity.id)) continue;
      const match = matchTextForCharacter(body, entity);
      if (match) hits.push({ entity, ...match });
    }
    hits.sort((a, b) => a.index - b.index || b.term.length - a.term.length);
    for (const hit of hits) {
      pushFound(hit.entity, {
        matchedName: hit.term,
        source: "text",
        excerpt: excerptAround(body, hit.index, hit.term.length)
      });
    }
  }

  // 在场角色（与玩家同场景）比时间线更直接；放在文本之后、时间线之前。
  const presentSet = new Set((Array.isArray(presentIds) ? presentIds : []).map((value) => text(value)).filter(Boolean));
  if (presentSet.size) {
    for (const entity of candidates) {
      if (seen.has(entity.id) || !presentSet.has(text(entity.id))) continue;
      pushFound(entity, { source: "present", matchedName: entity.name, excerpt: "" });
    }
  }

  for (const event of Array.isArray(timeline) ? timeline : []) {
    const { kind, ids, texts: eventTexts } = timelineSignals(event);
    if (!ENCOUNTER_TIMELINE_KINDS.includes(kind)) continue;
    const hitById = candidates.find((entity) => !seen.has(entity.id) && ids.includes(text(entity.id)));
    if (hitById) {
      const label = eventTexts.find((item) => matchTextForCharacter(item, hitById)) || eventTexts[0] || "";
      pushFound(hitById, { source: "timeline", matchedName: hitById.name, excerpt: label, event });
    }
    for (const entity of candidates) {
      if (seen.has(entity.id)) continue;
      for (const eventText of eventTexts) {
        const match = matchTextForCharacter(eventText, entity);
        if (!match) continue;
        pushFound(entity, { matchedName: match.term, source: "timeline", excerpt: excerptAround(eventText, match.index, match.term.length), event });
        break;
      }
    }
  }
  return found;
}

// 清洗世界书/角色卡介绍：去扮演指令段、去 Markdown、去能力数值，保留身份/外貌等玩家可感知内容。
export function cleanIntroText(value, { maxLength = CODEX_MAX_WORLDBOOK_INTRO } = {}) {
  const raw = text(value);
  if (!raw) return "";
  const paragraphs = [];
  let current = [];
  let dropping = false;
  const flush = () => {
    const body = current.join("\n").trim();
    if (body) paragraphs.push(body);
    current = [];
  };
  for (const rawLine of raw.replace(/\r\n?/g, "\n").split("\n")) {
    let line = rawLine.trim();
    if (!line) {
      flush();
      dropping = false;
      continue;
    }
    if (ANY_SECTION_PATTERN.test(line)) {
      dropping = DROP_SECTION_PATTERN.test(line);
      if (dropping) continue;
      line = line.replace(ANY_SECTION_PATTERN, "").trim();
    } else if (dropping) {
      continue;
    }
    if (!line) continue;
    line = line.replace(/^#{1,6}\s+/, "").replace(/\*\*|__|`/g, "").replace(/^[-*•]\s+/, "");
    if (MECHANICAL_LINE_PATTERN.test(line)) continue;
    line = line.replace(MECHANICAL_CLAUSE_PATTERN, "").replace(/[（(]\s*[)）]/g, "").replace(/\s{2,}/g, " ").replace(/[、，,；;]\s*$/g, "").trim();
    if (line) current.push(line);
  }
  flush();
  let result = paragraphs.join("\n\n").replace(/\n{3,}/g, "\n\n").trim();
  if (maxLength > 0 && result.length > maxLength) result = result.slice(0, maxLength).replace(/[，、；：\s]+$/g, "") + "…";
  return result;
}

// 从角色实体取玩家向介绍：优先 description，其次 summary/background/personality/appearance。
export function characterIntroFromEntity(entity) {
  if (!entity || typeof entity !== "object") return "";
  const primary = cleanIntroText(entity.description);
  if (primary) return primary;
  const pieces = [];
  for (const [label, value] of [
    ["简介", entity.summary],
    ["背景", entity.background],
    ["性格", entity.personality],
    ["外貌", entity.appearance]
  ]) {
    const cleaned = cleanIntroText(value, { maxLength: 320 });
    if (cleaned && !pieces.some((piece) => piece.includes(cleaned))) pieces.push(`${label}：${cleaned}`);
  }
  return pieces.join("\n\n").slice(0, CODEX_MAX_WORLDBOOK_INTRO);
}

export function needsAiIntro(entity, intro = characterIntroFromEntity(entity)) {
  const body = text(intro);
  if (body.length >= CODEX_INTRO_MIN_LENGTH) return false;
  // 只有姓名/身份、没有任何可读描述 → 需要 AI 在首次遇见时补写。
  return true;
}

// 从 affiliations.json（characterId/characterName）取该人物的所属关系，用于图鉴基础信息与 AI 提示。
export function affiliationsForCharacter(affiliations = [], entity = null) {
  if (!entity) return [];
  const id = text(entity.id);
  const name = text(entity.name);
  return (Array.isArray(affiliations) ? affiliations : [])
    .filter((item) => item && ((item.characterId && text(item.characterId) === id) || (item.characterName && text(item.characterName) === name)))
    .map((item) => ({
      groupName: text(item.groupName || item.groupId),
      role: text(item.role),
      groupKind: text(item.groupKind),
      status: text(item.status)
    }))
    .filter((item) => item.groupName)
    .slice(0, 8);
}

// 图鉴基础信息：只取身份/所属/职业/物种等定性字段，明确不收集 stats/abilities/equipment 等能力数值。
export function codexBasicInfo(entity) {
  const role = text(entity?.role);
  const meaningfulRole = /^(人物核心|人物外围|主要人物|次要人物|核心人物|外围人物|角色|人物|NPC|npc)$/.test(role) ? "" : role;
  const tags = (Array.isArray(entity?.tags) ? entity.tags : [])
    .map(text)
    .filter((tag) => tag && !/^(人物核心|人物外围|主要人物|次要人物|角色|人物|NPC|npc)$/i.test(tag))
    .slice(0, 6);
  return {
    name: text(entity?.name),
    role: meaningfulRole,
    affiliation: text(entity?.affiliation),
    occupation: text(entity?.occupation),
    gender: text(entity?.gender),
    age: text(entity?.age),
    species: text(entity?.species),
    tags,
    aliases: unique(Array.isArray(entity?.aliases) ? entity.aliases : [])
  };
}

// 从 bundle 世界书里找与该人物相关的条目，供 AI 补写介绍时参考。
export function collectWorldbookContext(worldbooks = [], entity = null, { limit = 3, maxChars = 1600 } = {}) {
  if (!entity) return [];
  const terms = characterMatchTerms(entity);
  const rows = [];
  let used = 0;
  for (const book of Array.isArray(worldbooks) ? worldbooks : []) {
    for (const entry of Array.isArray(book?.entries) ? book.entries : []) {
      const haystack = [entry.title, entry.content, entry.name].map(text).join("\n");
      if (!haystack) continue;
      if (!terms.some((term) => matchTextForCharacter(haystack, { name: term, aliases: [], triggers: [] }))) continue;
      const title = text(entry.title || entry.name) || "世界书条目";
      const body = cleanIntroText(entry.content, { maxLength: 620 });
      if (!body) continue;
      const chunk = `【${title}】${body}`;
      if (used + chunk.length > maxChars) break;
      rows.push(chunk);
      used += chunk.length;
      if (rows.length >= limit) return rows;
    }
  }
  return rows;
}

export function buildCharacterIntroPrompt({ character = {}, affiliations = [], worldbookContext = [], firstMet = {}, knownIntro = "" } = {}) {
  const basic = codexBasicInfo(character);
  const system = [
    "你在为本地单人 TRPG《烃》的「人物图鉴」撰写一段给玩家看的角色介绍。",
    "目标：让玩家在初次遇见后，能快速认识这个人是谁、是什么样的人；只写玩家视角可感知的内容：身份/所属、外貌与气质、性格、背景、与初遇相关的行为印象。",
    "硬性要求：",
    "1) 100–180 个汉字，一到两段，第三人称，平实、有画面感；不要列表、不要【】小标题、不要 Markdown、不要引号包裹整段。",
    "2) 绝对不要写任何能力数值、属性、技能、等级、战斗力、装备数值、游戏机制或规则术语；也不要写身高体重以外的数值。",
    "3) 不要写扮演指令、提示词、禁用词、示范台词、作者注释或“世界书/AI/资料”等元信息。",
    "4) 以提供的角色资料、世界书片段和初遇场景为依据；资料不足时保守留白，不编造与已知资料矛盾的重大事实或新身份。",
    "5) 只返回 JSON：{\"intro\":\"……\"}，不要解释。"
  ].join("\n");
  const user = JSON.stringify({
    name: basic.name,
    basic: { role: basic.role, affiliation: basic.affiliation, occupation: basic.occupation, gender: basic.gender, age: basic.age, species: basic.species, tags: basic.tags, affiliations },
    knownIntro: text(knownIntro).slice(0, 700),
    knownFields: {
      summary: text(character.summary).slice(0, 300),
      appearance: text(character.appearance).slice(0, 500),
      personality: text(character.personality).slice(0, 300),
      background: text(character.background).slice(0, 500),
      motivation: text(character.motivation).slice(0, 200),
      goals: text(character.goals).slice(0, 200)
    },
    firstMet: {
      sceneName: text(firstMet.sceneName).slice(0, 80),
      location: text(firstMet.location).slice(0, 80),
      timeLabel: text(firstMet.timeLabel).slice(0, 80),
      excerpt: text(firstMet.excerpt).slice(0, 320)
    },
    worldbookContext: (Array.isArray(worldbookContext) ? worldbookContext : []).map((item) => text(item).slice(0, 700))
  }, null, 2);
  return { system, user };
}

export function sanitizeGeneratedIntro(value) {
  let body = text(value);
  if (!body) return "";
  body = body.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/i, "").trim();
  // 容错：模型偶尔仍返回 JSON 外壳。
  if (body.startsWith("{")) {
    try {
      const parsed = JSON.parse(body);
      body = text(parsed.intro || parsed.description || parsed.text || "");
    } catch (_) {}
  }
  body = body.replace(/^(?:介绍|人物介绍|简介|intro)\s*[:：]\s*/i, "").replace(/^["“]|["”]$/g, "").trim();
  // 生成文本里若整句都在讲能力数值/属性，整句删除，避免留下“的传闻……”这类残句。
  const mechanical = new RegExp(MECHANICAL_CLAUSE_PATTERN.source, "i");
  body = body
    .split(/(?<=[。！？!?；;\n])/)
    .filter((sentence) => !mechanical.test(sentence))
    .join("")
    .trim();
  const cleaned = cleanIntroText(body, { maxLength: CODEX_MAX_AI_INTRO });
  return cleaned;
}

export function parseGeneratedIntro(raw) {
  const rawText = text(raw);
  if (!rawText) return "";
  let candidate = rawText.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/i, "").trim();
  if (candidate.startsWith("{")) {
    try {
      const parsed = JSON.parse(candidate);
      if (parsed && typeof parsed === "object") candidate = text(parsed.intro || parsed.description || parsed.text || "");
    } catch (_) {}
  }
  if (!candidate || candidate.startsWith("{")) {
    const match = candidate.match(/["']intro["']\s*:\s*["']([\s\S]+?)["']\s*[},]/);
    if (match) candidate = match[1].replace(/\\n/g, "\n").replace(/\\"/g, '"');
  }
  return sanitizeGeneratedIntro(candidate);
}
