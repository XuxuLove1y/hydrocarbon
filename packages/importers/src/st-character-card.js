import { createDraft, missingFields } from "./templates.js";
import { parseSections, parseStWorldbook } from "./st-worldbook.js";
import { mergeRelationEdges, parseRelationText } from "./relations.js";
import { parseRuleSections } from "./rules.js";

const PNG_SIGNATURE = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const utf8Decoder = new TextDecoder("utf-8");
const latin1Decoder = new TextDecoder("latin1");

function toBytes(input) {
  if (typeof Buffer !== "undefined" && Buffer.isBuffer(input)) return new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
  if (input instanceof Uint8Array) return input;
  if (input instanceof ArrayBuffer) return new Uint8Array(input);
  throw new Error("not a binary PNG input");
}

function readU32BE(bytes, offset) {
  return ((bytes[offset] << 24) | (bytes[offset + 1] << 16) | (bytes[offset + 2] << 8) | bytes[offset + 3]) >>> 0;
}

function indexOfZero(bytes, from = 0) {
  for (let i = from; i < bytes.length; i += 1) if (bytes[i] === 0) return i;
  return -1;
}

function decodeBase64Utf8(text) {
  const clean = String(text || "").replace(/\s+/g, "");
  if (typeof Buffer !== "undefined") return Buffer.from(clean, "base64").toString("utf8");
  const binary = atob(clean);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return utf8Decoder.decode(bytes);
}

function textChunk(data) {
  const zero = indexOfZero(data);
  if (zero < 0) return null;
  return {
    keyword: latin1Decoder.decode(data.subarray(0, zero)),
    text: utf8Decoder.decode(data.subarray(zero + 1))
  };
}

function itxtChunk(data) {
  const zero = indexOfZero(data);
  if (zero < 0) return null;
  const keyword = latin1Decoder.decode(data.subarray(0, zero));
  let cursor = zero + 1;
  const compressed = data[cursor] === 1;
  cursor += 2;
  const languageEnd = indexOfZero(data, cursor);
  if (languageEnd < 0) return null;
  cursor = languageEnd + 1;
  const translatedEnd = indexOfZero(data, cursor);
  if (translatedEnd < 0) return null;
  cursor = translatedEnd + 1;
  return { keyword, text: utf8Decoder.decode(data.subarray(cursor)), compressed };
}

// 浏览器与 Node 通用：PNG 内嵌 chara/ccv3 卡片解析（Importer 在手机端也要用）。
export function extractPngCard(input) {
  const buffer = toBytes(input);
  if (buffer.length < 8 || buffer.subarray(0, 8).some((byte, index) => byte !== PNG_SIGNATURE[index])) throw new Error("not a PNG file");
  let offset = 8;
  while (offset + 8 <= buffer.length) {
    const length = readU32BE(buffer, offset);
    const type = latin1Decoder.decode(buffer.subarray(offset + 4, offset + 8));
    const data = buffer.subarray(offset + 8, offset + 8 + length);
    offset += 12 + length;
    if (type !== "tEXt" && type !== "iTXt") continue;
    const chunk = type === "tEXt" ? textChunk(data) : itxtChunk(data);
    if (!chunk || !["chara", "ccv3"].includes(chunk.keyword)) continue;
    if (chunk.compressed) continue;
    return { spec: chunk.keyword, card: JSON.parse(decodeBase64Utf8(chunk.text)) };
  }
  throw new Error("PNG has no embedded chara card");
}

function normalizeCard(input) {
  if (typeof input === "string") return JSON.parse(input);
  return input;
}

function cardData(input) {
  const raw = normalizeCard(input);
  if (raw && raw.data && (raw.spec === "chara_card_v2" || raw.spec === "chara_card_v3")) return raw.data;
  return raw;
}

export function mapCharacterCard(input, { name = "" } = {}) {
  const raw = normalizeCard(input);
  const data = cardData(raw);
  if (!data || !data.name) throw new Error("character card has no name");
  const sections = parseSections(data.description || "");
  const section = (names) => {
    for (const [title, value] of Object.entries(sections)) {
      if (title === "_list") continue;
      if (names.some((word) => title.includes(word))) return value;
    }
    return "";
  };
  const fields = {
    name: String(data.name || name || "").trim(),
    role: "",
    aliases: data.nickname ? [String(data.nickname)] : [],
    triggers: [],
    tags: Array.isArray(data.tags) ? data.tags.map(String) : [],
    summary: String(data.description || "").split(/\n/).find(Boolean) || "",
    description: String(data.description || ""),
    appearance: section(["外貌", "外观", "形象"]),
    personality: String(data.personality || section(["性格", "个性"])),
    background: String(data.scenario || section(["背景", "经历"])),
    motivation: section(["目标", "动机"]),
    goals: section(["目标", "目的"]),
    fears: section(["恐惧"]),
    secrets: section(["秘密"]),
    voice: section(["语气", "声音", "口癖"]),
    mannerisms: section(["习惯", "动作"]),
    abilities: section(["能力", "技能", "技艺"]).split(/[\n、,，/；;]+/).map((x) => x.trim()).filter(Boolean),
    equipment: section(["装备", "武器", "物品"]).split(/[\n、,，/；;]+/).map((x) => x.trim()).filter(Boolean),
    relations: section(["关系", "人际", "社会关系", "人际关系", "亲属关系", "同伴"]).split(/[\n、,，/；;]+/).map((x) => x.trim()).filter(Boolean),
    knowledge: section(["知识", "情报"]).split(/[\n、,，/；;]+/).map((x) => x.trim()).filter(Boolean),
    inventory: [],
    location: section(["位置", "所在地", "当前地点"]),
    health: section(["健康", "身体状况", "伤势"]),
    sanity: section(["精神", "理智", "心理状态"]),
    satiety: section(["饱食", "饥饿"]),
    conditions: section(["状态", "异常", "症状"]).split(/[\n、,，/；;]+/).map((x) => x.trim()).filter(Boolean),
    state: {},
    portraitAssetId: null,
    ruleTexts: [],
    narrative: {
      firstMessage: data.first_mes || "",
      exampleDialogue: data.mes_example || "",
      systemPrompt: data.system_prompt || "",
      postHistoryInstructions: data.post_history_instructions || "",
      creatorNotes: data.creator_notes || "",
      alternateGreetings: Array.isArray(data.alternate_greetings) ? data.alternate_greetings : [],
      scenario: data.scenario || ""
    },
    source: {
      provider: "st-character-card",
      spec: raw.spec || "chara_card",
      characterVersion: data.character_version || "",
      creator: data.creator || ""
    }
  };
  const ruleData = parseRuleSections(sections, fields.source);
  fields.ruleTexts = ruleData.rules.map((rule) => rule.text).concat(ruleData.unresolvedRules.map((rule) => rule.text));
  fields.relationEdges = mergeRelationEdges([
    ...parseRelationText(fields.relations.join("\n"), { from: fields.name, source: fields.source }),
    ...parseRelationText(section(["称呼"]), { from: fields.name, source: fields.source, allowBare: true, splitAll: true }),
    ...parseRelationText(fields.description, { from: fields.name, source: fields.source, allowBare: false })
  ]);
  const draft = createDraft("character", fields, fields.source, {
    confidence: 0.9,
    warnings: missingFields(fields).map((key) => "missing:" + key)
  });
  const embedded = data.character_book?.entries
    ? parseStWorldbook({ entries: data.character_book.entries }, { name: (data.name || name) + " · embedded book" })
    : null;
  return { draft, book: embedded?.book || null, worldbook: embedded?.worldbook || null, embeddedDrafts: embedded?.drafts || [], raw };
}

export function parseCharacterCard(input, options = {}) {
  if ((typeof Buffer !== "undefined" && Buffer.isBuffer(input)) || input instanceof Uint8Array || input instanceof ArrayBuffer) {
    const extracted = extractPngCard(input);
    return { ...mapCharacterCard(extracted.card, options), png: true };
  }
  return mapCharacterCard(input, options);
}

export function parseCharacterCardText(text, options = {}) {
  return mapCharacterCard(JSON.parse(String(text)), options);
}
