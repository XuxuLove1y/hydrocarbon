// 管理书库：修改已有书库的基本信息、世界书与人物（写回 content/custom/bundles/<id>/）。
// 只改玩家明确提交的字段；保留原有 relations/ownerships/affiliations/rulepack 等数据。
import { readFile, writeFile, rename } from "node:fs/promises";
import { randomBytes } from "node:crypto";
import path from "node:path";

const MAX_BOOKS = 60;
const MAX_ENTRIES_PER_BOOK = 300;
const MAX_ENTRY_CONTENT = 20000;
const MAX_KEYS = 40;
const MAX_KEY_LENGTH = 40;
const MAX_CHARACTER_DESCRIPTION = 20000;
const ID_RE = /^[a-zA-Z0-9_-]{1,80}$/;

function cleanText(value, max = 80) {
  return String(value ?? "").replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, max);
}

function cleanLongText(value, max = 20000) {
  return String(value ?? "").replace(/\r\n/g, "\n").replace(/\u0000/g, "").slice(0, max + 1);
}

function cleanList(value, { maxItems = 40, maxLength = 80 } = {}) {
  const source = Array.isArray(value) ? value : String(value ?? "").split(/[,，、\n;；]/);
  const seen = new Set();
  const out = [];
  for (const item of source) {
    const text = cleanText(item, maxLength);
    if (!text || seen.has(text)) continue;
    seen.add(text);
    out.push(text);
    if (out.length >= maxItems) break;
  }
  return out;
}

async function readJson(file, fallback) {
  try {
    const raw = JSON.parse(await readFile(file, "utf8"));
    return raw ?? fallback;
  } catch (_) {
    return fallback;
  }
}

async function writeJson(file, value) {
  const tmp = file + ".tmp-" + process.pid + "-" + randomBytes(3).toString("hex");
  await writeFile(tmp, JSON.stringify(value, null, 2) + "\n", "utf8");
  await rename(tmp, file);
}

function defaultActivation(keys = []) {
  return {
    mode: "keyword",
    scope: "global",
    characterId: "",
    sceneId: "",
    keys,
    secondaryKeys: [],
    logic: "primary",
    scanDepth: null,
    caseSensitive: false,
    matchWholeWords: false,
    probability: 1,
    useProbability: true,
    recursion: { prevent: true, exclude: true, delayUntil: 0 },
    group: { name: "", weight: 100, override: false },
    timing: { sticky: 0, cooldown: 0, delay: 0 },
    insertion: { position: "after_char", depth: 4, role: "system", order: 140 },
    budget: { ignore: false }
  };
}

export async function updateBundleMeta(dir, { name, description } = {}) {
  const manifestPath = path.join(dir, "manifest.json");
  const manifest = await readJson(manifestPath, null);
  if (!manifest?.id) throw new Error("书库不存在");
  const nextName = cleanText(name ?? manifest.name, 80);
  if (!nextName) throw new Error("书库名称不能为空");
  const nextDescription = description !== undefined ? cleanText(description, 500) : cleanText(manifest.description || "", 500);
  const next = { ...manifest, name: nextName, description: nextDescription, updatedAt: new Date().toISOString() };
  await writeJson(manifestPath, next);
  return next;
}

export function normalizeEditedWorldbooks(input, existing = [], now = new Date().toISOString()) {
  const rawBooks = Array.isArray(input) ? input : (Array.isArray(input?.worldbooks) ? input.worldbooks : null);
  if (!rawBooks) throw new Error("世界书数据格式无效");
  if (rawBooks.length > MAX_BOOKS) throw new Error(`世界书最多 ${MAX_BOOKS} 本`);
  const existingBooks = new Map((Array.isArray(existing) ? existing : []).filter((book) => book && typeof book === "object").map((book) => [String(book.id ?? ""), book]));
  const usedBookIds = new Set();
  const books = [];
  rawBooks.forEach((rawBook, bookIndex) => {
    if (!rawBook || typeof rawBook !== "object" || Array.isArray(rawBook)) throw new Error(`第 ${bookIndex + 1} 本世界书格式无效`);
    const oldBook = existingBooks.get(String(rawBook.id ?? ""));
    let bookId = cleanText(rawBook.id ?? oldBook?.id, 80);
    if (!bookId || usedBookIds.has(bookId)) bookId = `wb-${Date.now().toString(36)}-${bookIndex + 1}`;
    usedBookIds.add(bookId);
    const name = cleanText(rawBook.name ?? oldBook?.name, 120);
    if (!name) throw new Error(`第 ${bookIndex + 1} 本世界书缺少名称`);
    const rawEntries = Array.isArray(rawBook.entries) ? rawBook.entries : [];
    if (rawEntries.length > MAX_ENTRIES_PER_BOOK) throw new Error(`《${name}》条目超过 ${MAX_ENTRIES_PER_BOOK} 条`);
    const oldEntries = new Map((Array.isArray(oldBook?.entries) ? oldBook.entries : []).map((entry, index) => [String(entry?.id ?? index), entry]));
    const usedEntryIds = new Set();
    const entries = [];
    rawEntries.forEach((rawEntry, entryIndex) => {
      if (!rawEntry || typeof rawEntry !== "object" || Array.isArray(rawEntry)) throw new Error(`《${name}》第 ${entryIndex + 1} 条格式无效`);
      const oldEntry = oldEntries.get(String(rawEntry.id ?? ""));
      let entryId = cleanText(rawEntry.id ?? oldEntry?.id, 80);
      if (!entryId || usedEntryIds.has(entryId)) {
        let n = usedEntryIds.size + 1;
        while (usedEntryIds.has(String(n))) n += 1;
        entryId = String(n);
      }
      usedEntryIds.add(entryId);
      const title = cleanText(rawEntry.title ?? rawEntry.name ?? oldEntry?.title, 120) || `条目 ${entryIndex + 1}`;
      const content = cleanLongText(rawEntry.content ?? oldEntry?.content ?? "", MAX_ENTRY_CONTENT);
      if (content.length > MAX_ENTRY_CONTENT) throw new Error(`条目「${title}」内容超过 ${MAX_ENTRY_CONTENT} 字`);
      const entry = { ...(oldEntry || {}), id: entryId, title, content };
      if (rawEntry.enabled !== undefined || oldEntry?.enabled !== undefined) entry.enabled = rawEntry.enabled !== false;
      const oldHasActivation = Boolean(oldEntry?.activation && typeof oldEntry.activation === "object");
      const oldKeys = Array.isArray(oldEntry?.activation?.keys) ? oldEntry.activation.keys : (Array.isArray(oldEntry?.keys) ? oldEntry.keys : null);
      const keysInput = rawEntry.keys !== undefined ? rawEntry.keys : undefined;
      // 只有原本带激活配置、或玩家显式给出关键词的条目才写 activation；总纲等常驻条目不强行加关键词。
      if (oldHasActivation || keysInput !== undefined) {
        const keys = cleanList(keysInput !== undefined ? keysInput : (oldKeys || []), { maxItems: MAX_KEYS, maxLength: MAX_KEY_LENGTH });
        entry.activation = { ...(oldHasActivation ? oldEntry.activation : defaultActivation()), ...(rawEntry.activation && typeof rawEntry.activation === "object" ? rawEntry.activation : {}), keys };
      }
      entries.push(entry);
    });
    const book = {
      ...(oldBook || {}),
      schemaVersion: oldBook?.schemaVersion ?? 1,
      id: bookId,
      name,
      description: rawBook.description !== undefined ? cleanText(rawBook.description, 500) : cleanText(oldBook?.description || "", 500),
      entries,
      updatedAt: now
    };
    if (!oldBook) {
      book.scope = "global";
      book.settings = {};
      book.source = { provider: "manual", importedAt: now };
      book.createdAt = now;
    }
    books.push(book);
  });
  return books;
}

export async function updateBundleWorldbooks(dir, input) {
  const manifestPath = path.join(dir, "manifest.json");
  const manifest = await readJson(manifestPath, null);
  if (!manifest?.id) throw new Error("书库不存在");
  const existing = await readJson(path.join(dir, "worldbooks.json"), []);
  const now = new Date().toISOString();
  const worldbooks = normalizeEditedWorldbooks(input, existing, now);
  await writeJson(path.join(dir, "worldbooks.json"), worldbooks);
  const nextManifest = {
    ...manifest,
    worldbooks: worldbooks.length,
    worldbookEntries: worldbooks.reduce((sum, book) => sum + book.entries.length, 0),
    updatedAt: now
  };
  await writeJson(manifestPath, nextManifest);
  return { worldbooks, manifest: nextManifest };
}

export async function updateBundleCharacters(dir, input) {
  const list = Array.isArray(input) ? input : (Array.isArray(input?.characters) ? input.characters : null);
  if (!list) throw new Error("人物数据格式无效");
  if (!list.length) throw new Error("没有要保存的人物");
  if (list.length > 200) throw new Error("一次最多保存 200 位人物");
  const manifestPath = path.join(dir, "manifest.json");
  const manifest = await readJson(manifestPath, null);
  if (!manifest?.id) throw new Error("书库不存在");
  const now = new Date().toISOString();
  const updated = [];
  for (const raw of list) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new Error("人物数据格式无效");
    const id = cleanText(raw.id, 80);
    if (!ID_RE.test(id)) throw new Error("人物编号无效");
    const entityPath = path.join(dir, "entities", "character", id + ".json");
    const entity = await readJson(entityPath, null);
    if (!entity || entity.kind !== "character") throw new Error(`人物不存在：${raw.name || id}`);
    const name = cleanText(raw.name ?? entity.name, 80);
    if (!name) throw new Error("人物名称不能为空");
    const aliases = raw.aliases !== undefined ? cleanList(raw.aliases, { maxItems: 20, maxLength: 40 }) : (Array.isArray(entity.aliases) ? entity.aliases : []);
    const triggers = raw.triggers !== undefined ? cleanList(raw.triggers, { maxItems: 20, maxLength: 40 }) : (Array.isArray(entity.triggers) ? entity.triggers : []);
    const role = raw.role !== undefined ? cleanText(raw.role, 80) : cleanText(entity.role || "", 80);
    const occupation = raw.occupation !== undefined ? cleanText(raw.occupation, 80) : cleanText(entity.occupation || "", 80);
    const affiliation = raw.affiliation !== undefined ? cleanText(raw.affiliation, 80) : cleanText(entity.affiliation || "", 80);
    // 年龄/外观年龄/性别：用于无立绘时的通用剪影选择（幼年-老年 × 男/女）；留空则按青年 + id 兜底。
    const age = raw.age !== undefined ? cleanText(raw.age, 40) : cleanText(entity.age || "", 40);
    const visualAge = raw.visualAge !== undefined ? cleanText(raw.visualAge, 40) : cleanText(entity.visualAge || "", 40);
    const gender = raw.gender !== undefined ? cleanText(raw.gender, 20) : cleanText(entity.gender || "", 20);
    const tags = raw.tags !== undefined ? cleanList(raw.tags, { maxItems: 20, maxLength: 40 }) : (Array.isArray(entity.tags) ? entity.tags : []);
    const description = raw.description !== undefined ? cleanLongText(raw.description, MAX_CHARACTER_DESCRIPTION) : String(entity.description || "");
    if (description.length > MAX_CHARACTER_DESCRIPTION) throw new Error(`人物「${name}」的描述超过 ${MAX_CHARACTER_DESCRIPTION} 字`);
    const nextEntity = { ...entity, name, aliases, triggers, role, occupation, affiliation, age, visualAge, gender, tags, description };
    await writeJson(entityPath, nextEntity);
    const cardPath = path.join(dir, "cards", id + ".json");
    const card = await readJson(cardPath, null);
    if (card && typeof card === "object" && card.core && typeof card.core === "object" && card.core.identity && typeof card.core.identity === "object") {
      card.core.identity = { ...card.core.identity, name, aliases, triggers, role, tags, description, age, visualAge, gender };
      card.core.identity.occupation = occupation;
      card.core.identity.affiliation = affiliation;
      await writeJson(cardPath, card);
    }
    updated.push({ id, name, aliases, triggers, role, occupation, affiliation, age, visualAge, gender, tags, description });
  }
  const nextManifest = { ...manifest, updatedAt: now };
  await writeJson(manifestPath, nextManifest);
  return { characters: updated, manifest: nextManifest };
}
