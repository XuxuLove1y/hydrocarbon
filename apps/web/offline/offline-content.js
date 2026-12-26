// 独立手机版内容层：空白启动，不内置书库；手机端完成 前置处理（导入/转换/书架/开局）并持久化库与书库。
import { kvGet, kvSet, loadSeed } from "./offline-store.js";
import { complete } from "./offline-ai.js";
import { parseJsonText } from "./offline-util.js";
import { unzipBrowser } from "./offline-zip.js";
import { parseStWorldbook } from "/packages/importers/src/st-worldbook.js";
import { parseCharacterCard } from "/packages/importers/src/st-character-card.js";
import { buildBundle, convertEntity } from "/packages/importers/src/bundle.js";
import { validateDraft } from "/packages/importers/src/templates.js";
import { createConsistencyEngine } from "/packages/importers/src/consistency-engine.js";
import { createRelationDimensionEngine } from "/packages/importers/src/relation-dimensions.js";
import { normalizeOwnerships, normalizeAffiliations, validateOwnerships, validateAffiliations } from "/packages/importers/src/ownership.js";
import { buildCharacterStateSeed, extractCharacterSchedule, characterSourceFromEntity, mergeCharacterConstraints } from "/packages/framework/src/instance-pack.js";
import { enrichCharacterSourcesWithTraits, isNarrativeRuleEntry } from "/packages/framework/src/fallback-traits.js";
import { resolveDefaultFriends } from "/packages/framework/src/terminal-friends.js";
import { detectWorldbookEconomy } from "/packages/framework/src/economy.js";
import { onlineShopCatalog } from "/packages/framework/src/terminal-shop.js";
import { detectWorldbookTimePoint } from "/packages/framework/src/scenario.js";

const KEY_LIBS = "content.libraries";
const KEY_BUNDLES = "content.bundles";
const KEY_ACTIVE = "content.activeLibrary";
const KEY_INIT = "content.initialized";
const clampText = (value, max = 2000) => String(value ?? "").trim().slice(0, max);

let snapshotPromise = null;
let snapshot = null;
export async function loadSnapshots() {
  if (snapshot) return snapshot;
  if (snapshotPromise) return snapshotPromise;
  snapshotPromise = (async () => {
    try {
      const response = await fetch("/apps/web/offline/data/snapshots.json", { cache: "no-store" });
      if (!response.ok) throw new Error("offline data missing");
      snapshot = await response.json();
    } catch (_) {
      snapshot = { build: {}, libraries: { ok: true, libraries: [], active: "" }, bundles: { ok: true, bundles: [] }, bundleDetails: {} };
    }
    return snapshot;
  })();
  return snapshotPromise;
}

function safeId(value, fallback = "item") {
  const id = String(value || "").toLowerCase().replace(/[^a-z0-9_-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 48);
  return id || fallback + "-" + Math.random().toString(36).slice(2, 8);
}

async function hashText(value) {
  const text = String(value);
  try {
    if (globalThis.crypto?.subtle?.digest) {
      const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
      return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
    }
  } catch (_) {}
  let hash = 2166136261 >>> 0;
  for (let i = 0; i < text.length; i += 1) { hash ^= text.charCodeAt(i); hash = Math.imul(hash, 16777619); }
  return "fnv1a-" + (hash >>> 0).toString(16).padStart(8, "0");
}

let initPromise = null;
async function ensureContentState() {
  if (initPromise) return initPromise;
  initPromise = (async () => {
    if (await kvGet(KEY_INIT, false)) return;
    const snap = await loadSnapshots();
    // 预装演示构建（--with-library）可把快照里的书架/书库迁移为动态本机数据；空白测试版这里是空的。
    const libraries = Array.isArray(snap.libraries?.libraries) ? snap.libraries.libraries : [];
    const bundles = snap.bundleDetails && typeof snap.bundleDetails === "object" ? snap.bundleDetails : {};
    const active = snap.libraries?.active || libraries[0]?.id || "";
    if (!(await kvGet(KEY_LIBS, null))) await kvSet(KEY_LIBS, libraries);
    if (!(await kvGet(KEY_BUNDLES, null))) await kvSet(KEY_BUNDLES, bundles);
    if (!(await kvGet(KEY_ACTIVE, null))) await kvSet(KEY_ACTIVE, active);
    await kvSet(KEY_INIT, true);
  })().finally(() => { initPromise = null; });
  return initPromise;
}

export async function readContentState() {
  await ensureContentState();
  const libraries = (await kvGet(KEY_LIBS, [])) || [];
  const bundles = (await kvGet(KEY_BUNDLES, {})) || {};
  const active = (await kvGet(KEY_ACTIVE, "")) || "";
  return { libraries: Array.isArray(libraries) ? libraries : [], bundles, active: String(active || "") };
}
async function writeContentState({ libraries, bundles, active }) {
  if (libraries) await kvSet(KEY_LIBS, libraries);
  if (bundles) await kvSet(KEY_BUNDLES, bundles);
  if (active !== undefined) await kvSet(KEY_ACTIVE, active);
}
const existingBundleIds = (bundles) => new Set(Object.keys(bundles || {}));
function activeLibraryOf(state) {
  return state.libraries.find((item) => item.id === state.active) || state.libraries[0] || null;
}

export async function listLibraries() {
  const state = await readContentState();
  const existing = existingBundleIds(state.bundles);
  const libraries = state.libraries.map((library) => {
    const bundleIds = (Array.isArray(library.bundleIds) ? library.bundleIds : []).filter((id) => existing.has(id));
    const scenario = library.scenario?.bundleId && existing.has(library.scenario.bundleId) ? library.scenario : null;
    return { id: library.id, name: library.name, description: library.description || "", bundles: bundleIds, count: bundleIds.length, scenario, createdAt: library.createdAt || "" };
  });
  const active = libraries.some((item) => item.id === state.active) ? state.active : (libraries[0]?.id || "");
  const activeLib = libraries.find((item) => item.id === active);
  return { ok: true, active, activeBundle: activeLib?.bundles?.[0] || "", libraries };
}

export async function createLibrary(body = {}) {
  const name = String(body.name || "").trim();
  if (!name) throw new Error("library name is required");
  const state = await readContentState();
  const base = safeId(name, "library");
  let id = base;
  const taken = new Set(state.libraries.map((item) => item.id));
  if (taken.has(id)) id = base + "-" + Math.random().toString(36).slice(2, 6);
  const library = { id, name, description: String(body.description || "").trim(), bundleIds: [], createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() };
  await writeContentState({ libraries: [...state.libraries, library] });
  return { ok: true, library };
}

export async function addBundleToLibrary(libraryId, body = {}) {
  const bundleId = String(body.bundleId || "");
  if (!bundleId) throw new Error("bundleId is required");
  const state = await readContentState();
  if (!state.bundles[bundleId]) throw new Error("书库不存在");
  const target = state.libraries.find((item) => item.id === libraryId);
  if (!target) throw new Error("书架不存在");
  const movedFrom = [];
  const libraries = state.libraries.map((library) => {
    let bundleIds = Array.isArray(library.bundleIds) ? [...library.bundleIds] : [];
    if (library.id !== libraryId && bundleIds.includes(bundleId)) {
      bundleIds = bundleIds.filter((id) => id !== bundleId);
      movedFrom.push(library.id);
      const next = { ...library, bundleIds, updatedAt: new Date().toISOString() };
      if (next.scenario?.bundleId === bundleId) delete next.scenario;
      return next;
    }
    if (library.id === libraryId) {
      if (!bundleIds.includes(bundleId)) bundleIds.push(bundleId);
      return { ...library, bundleIds, updatedAt: new Date().toISOString() };
    }
    return library;
  });
  const updated = libraries.find((item) => item.id === libraryId);
  await writeContentState({ libraries });
  return { ok: true, library: updated, movedFrom };
}

export async function activateLibrary(libraryId) {
  const state = await readContentState();
  const library = state.libraries.find((item) => item.id === libraryId);
  if (!library) throw new Error("书架不存在");
  await writeContentState({ active: library.id });
  return { ok: true, active: library.id };
}

// 管理：修改书库名称 / 简介（保留实体、世界书、关系等全部内容）。
export async function updateBundle(bundleId, body = {}) {
  const id = String(bundleId || "").trim();
  if (!id) throw new Error("bundleId is required");
  const state = await readContentState();
  const record = state.bundles[id];
  if (!record) throw new Error("书库不存在");
  const manifest = record.manifest || {};
  const currentName = manifest.name || record.name || id;
  const nextName = clampText(body.name !== undefined ? body.name : currentName, 80);
  if (!nextName) throw new Error("书库名称不能为空");
  const currentDescription = manifest.description || record.description || "";
  const nextDescription = clampText(body.description !== undefined ? body.description : currentDescription, 500);
  const nowIso = new Date().toISOString();
  const nextManifest = { ...manifest, id: manifest.id || record.id || id, name: nextName, description: nextDescription, updatedAt: nowIso };
  const nextRecord = { ...record, id: record.id || id, name: nextName, description: nextDescription, manifest: nextManifest, updatedAt: nowIso };
  await writeContentState({ bundles: { ...state.bundles, [id]: nextRecord } });
  return { ok: true, bundle: nextManifest };
}

// 管理：删除一个书库。从所有书架解除引用并清理场景引用，旧存档保留（由离线 API 另行清理素材包/图鉴）。
export async function deleteBundle(bundleId) {
  const id = String(bundleId || "").trim();
  if (!id) throw new Error("bundleId is required");
  const state = await readContentState();
  if (!state.bundles[id]) throw new Error("书库不存在");
  const nowIso = new Date().toISOString();
  const removedFrom = [];
  const scenarioCleared = [];
  const libraries = state.libraries.map((library) => {
    const bundleIds = Array.isArray(library.bundleIds) ? library.bundleIds : [];
    const hadRef = bundleIds.includes(id);
    const hadScenario = library.scenario?.bundleId === id;
    if (!hadRef && !hadScenario) return library;
    if (hadRef) removedFrom.push(library.id);
    const next = { ...library, bundleIds: bundleIds.filter((item) => item !== id), updatedAt: nowIso };
    if (hadScenario) { delete next.scenario; scenarioCleared.push(library.id); }
    return next;
  });
  const bundles = { ...state.bundles };
  delete bundles[id];
  await writeContentState({ libraries, bundles });
  return { ok: true, id, removedFrom, scenarioCleared, savesKept: true };
}

// 管理：删除书架及其名下的书库（其他书架里的引用/场景一并清理）；至少保留一个书架；当前书架被删时自动切换。
// 旧存档保留（由离线 API 另行清理素材包/图鉴，存档不在此处理）。
export async function deleteLibrary(libraryId) {
  const id = String(libraryId || "").trim();
  if (!id) throw new Error("libraryId is required");
  const state = await readContentState();
  const target = state.libraries.find((item) => item.id === id);
  if (!target) throw new Error("书架不存在");
  if (state.libraries.length <= 1) throw new Error("至少保留一个书架；请先新建书架再删除。");
  const owned = [...new Set((Array.isArray(target.bundleIds) ? target.bundleIds : []).map(String).filter(Boolean))];
  const ownedSet = new Set(owned);
  const bundles = { ...state.bundles };
  const removedBundles = [];
  for (const bundleId of owned) {
    if (bundles[bundleId]) { delete bundles[bundleId]; removedBundles.push(bundleId); }
  }
  const nowIso = new Date().toISOString();
  const scenarioCleared = [];
  const remaining = state.libraries.filter((item) => item.id !== id);
  const libraries = remaining.map((library) => {
    const bundleIds = Array.isArray(library.bundleIds) ? library.bundleIds : [];
    const nextBundleIds = bundleIds.filter((bundleId) => !ownedSet.has(bundleId));
    const hadScenario = Boolean(library.scenario?.bundleId && ownedSet.has(library.scenario.bundleId));
    if (nextBundleIds.length === bundleIds.length && !hadScenario) return library;
    if (hadScenario) scenarioCleared.push(library.id);
    const next = { ...library, bundleIds: nextBundleIds, updatedAt: nowIso };
    if (hadScenario) delete next.scenario;
    return next;
  });
  const active = remaining.some((item) => item.id === state.active) ? state.active : (remaining[0]?.id || "");
  await writeContentState({ libraries, bundles, active });
  return {
    ok: true,
    id,
    deleted: id,
    deletedName: target.name || id,
    removedBundles,
    scenarioCleared,
    active,
    activeChanged: active !== state.active,
    remaining: libraries.length,
    savesKept: true
  };
}

export async function listBundles() {
  const state = await readContentState();
  const bundles = Object.values(state.bundles || {}).map((record) => {
    const m = record.manifest || {};
    return {
      id: record.id || m.id || "",
      name: m.name || record.name || record.id || "",
      description: m.description || record.description || "",
      entities: Number(m.entities) || (record.entities?.length || 0),
      cards: Number(m.cards) || (record.characterCards?.length || 0),
      relations: Number(m.relations) || (record.relations?.length || 0),
      worldbooks: Number(m.worldbooks) || (record.worldbooks?.length || 0),
      worldbookEntries: Number(m.worldbookEntries) || (record.worldbooks || []).reduce((sum, book) => sum + (book.entries?.length || 0), 0),
      committedAt: m.committedAt || record.committedAt || "",
      createdAt: m.createdAt || record.createdAt || m.committedAt || ""
    };
  }).filter((item) => item.id);
  bundles.sort((a, b) => String(b.committedAt).localeCompare(String(a.committedAt)));
  return { ok: true, bundles };
}

export async function getBundleDetail(bundleId) {
  const state = await readContentState();
  const record = state.bundles[bundleId];
  if (!record) throw new Error("书库不存在");
  const manifest = { ...(record.manifest || {}), id: record.id || record.manifest?.id || bundleId, name: record.manifest?.name || record.name || bundleId };
  const entities = (record.entities || []).filter((entity) => entity?.id && !isNarrativeRuleEntry(entity)).map((entity) => {
    const entry = { id: entity.id, name: entity.name, kind: entity.kind, aliases: entity.aliases || [], tags: entity.tags || [] };
    // 终端好友搜索/申请审核需要角色简介、身份与外貌等字段；离线 bootstrap 与在线接口保持一致。
    for (const key of ["description", "role", "appearance", "age", "visualAge", "gender", "persona", "summary", "avatar"]) {
      if (entity[key] !== undefined && entity[key] !== null && entity[key] !== "") entry[key] = entity[key];
    }
    return entry;
  });
  const characters = buildCharacterSources(record.entities || []);
  return {
    ok: true,
    bundle: { ...manifest, createdAt: manifest.createdAt || manifest.committedAt || "", committedAt: manifest.committedAt || manifest.createdAt || "" },
    entities,
    worldbooks: record.worldbooks || [],
    ownerships: record.ownerships || [],
    affiliations: record.affiliations || [],
    characters
  };
}

// 审核历史：读取各书库 manifest 里的约束提取/人工审核记录，结构对齐桌面 /api/import/constraint-reviews。
export async function getConstraintReviews() {
  const state = await readContentState();
  const reviews = [];
  for (const record of Object.values(state.bundles || {})) {
    const manifest = record?.manifest || {};
    if (!manifest.constraintReview && !manifest.constraintExtraction) continue;
    const bundleId = record.id || manifest.id || "";
    if (!bundleId) continue;
    reviews.push({
      bundleId,
      bundleName: manifest.name || record.name || bundleId,
      committedAt: manifest.committedAt || manifest.createdAt || record.committedAt || "",
      extraction: manifest.constraintExtraction || null,
      review: manifest.constraintReview || null
    });
  }
  reviews.sort((a, b) => String(b.committedAt).localeCompare(String(a.committedAt)));
  return { ok: true, reviews };
}

function buildCharacterSources(entities) {
  const sources = [];
  for (const entity of entities || []) {
    if (!entity?.id || entity.kind !== "character" || isNarrativeRuleEntry(entity)) continue;
    const base = characterSourceFromEntity(entity);
    sources.push({
      ...base,
      triggers: Array.isArray(entity.triggers) ? entity.triggers : [],
      gender: entity.gender || "",
      age: entity.age || "",
      visualAge: entity.visualAge || "",
      pronouns: entity.pronouns || "",
      species: entity.species || "",
      characterState: entity.characterState || buildCharacterStateSeed(entity),
      schedule: extractCharacterSchedule(entity)
    });
  }
  return enrichCharacterSourcesWithTraits(sources).sources;
}

export async function currentBootstrap() {
  const state = await readContentState();
  const library = activeLibraryOf(state);
  if (!library) return { ok: true, library: null, bundle: null, entities: [], worldbooks: [], actor: null, scenario: null };
  const bundleId = Array.isArray(library.bundleIds) ? library.bundleIds[0] : "";
  const record = bundleId ? state.bundles[bundleId] : null;
  if (!record) return { ok: true, library: { id: library.id, name: library.name }, bundle: null, entities: [], worldbooks: [], actor: null, scenario: null };
  const manifest = record.manifest || {};
  const worldbooks = record.worldbooks || [];
  const ownerships = record.ownerships || [];
  const affiliations = record.affiliations || [];
  const relations = record.relations || [];
  const entities = (record.entities || []).filter((entity) => entity?.id && !isNarrativeRuleEntry(entity)).map((entity) => ({ id: entity.id, name: entity.name, kind: entity.kind, aliases: entity.aliases || [], tags: entity.tags || [] }));
  const characterSources = buildCharacterSources(record.entities || []);
  const worldbookTime = detectWorldbookTimePoint(worldbooks);
  const scenario = library.scenario || null;
  const actorSource = (scenario?.actor?.id ? characterSources.find((item) => item.id === scenario.actor.id) : null) || characterSources[0] || null;
  const actor = actorSource ? { ...actorSource, kind: "character" } : null;
  const economy = detectWorldbookEconomy({ worldbooks, actor: scenario?.actor || actor, affiliations });
  return {
    ok: true,
    library: { id: library.id, name: library.name },
    bundle: { id: manifest.id || bundleId, name: manifest.name || bundleId, entities: manifest.entities ?? entities.length, relations: manifest.relations ?? relations.length, worldbooks: manifest.worldbooks ?? worldbooks.length, worldbookEntries: manifest.worldbookEntries ?? worldbooks.reduce((sum, book) => sum + (book.entries?.length || 0), 0) },
    entities,
    characterSources,
    worldbooks,
    actor,
    scenario,
    worldbookTime,
    ownerships,
    affiliations,
    relations,
    economy,
    onlineShop: onlineShopCatalog(),
    supplierEnabled: true,
    defaultFriends: resolveDefaultFriends({ actor: scenario?.actor || actor, characters: characterSources, relations, affiliations, worldbooks })
  };
}

export async function saveScenario(scenario, libraryId = "") {
  const state = await readContentState();
  const targetId = libraryId || state.active || state.libraries[0]?.id || "";
  const libraries = state.libraries.map((library) => library.id === targetId ? { ...library, scenario, updatedAt: new Date().toISOString() } : library);
  await writeContentState({ libraries, active: targetId || state.active });
  return { ok: true, libraryId: targetId };
}

/* ============================ 前置处理：导入与转换 ============================ */

const INITIAL_CONSTRAINT_PROMPT_SYSTEM = [
  "你是 Coal-E / 烃引擎前置处理的角色硬约束提取器。",
  "只做一件事：从世界书与角色资料中提取明确写出的角色硬约束。",
  "只提取明确写出的内容，不根据常识、身份或剧情推测。",
  "must：明确要求角色必须完成、必须遵守、截止时间、排班、职责、义务。",
  "allow：明确写出的权限、可进入区域、可使用设备或特殊授权。",
  "deny：明确写出的禁止、不得、不可、无权、禁止进入、禁止使用。",
  "每条约束必须有 label；可带 description、dueAt、target、reason。",
  "如果来源明确写出周期，可带 recurrence：once / daily / interval / weekly；interval 需要 intervalDays 和 startDay，weekly 可用 startDay。没有明确依据则省略。",
  "action 只能是 move、enter、use、take、attack、speak、access、observe、heal、leave 之一，或省略；不要编造动作。",
  "没有明确依据则返回空数组。不要输出 Markdown。",
  "同时为每个角色生成 personaContext：用 1 到 2 句概括这个角色在当前世界中的上下文参考；只能作为原文的补充，不能替代原文，不能写入新的硬事实。",
  "只返回 JSON：{\"characters\":[{\"id\":\"角色id\",\"must\":[],\"allow\":[],\"deny\":[],\"personaContext\":\"上下文参考\"}]}"
].join("\n");

function aiProviderAdapter() {
  return {
    complete: async ({ system, user, maxTokens, temperature }) => {
      const result = await complete({ system, user, maxTokens: maxTokens || 2400, temperature: temperature ?? 0.2 });
      return result.text;
    }
  };
}

async function extractCharacterConstraints({ entities, worldbooks }) {
  const characters = (Array.isArray(entities) ? entities : []).filter((entity) => entity?.kind === "character" && entity.id);
  const entries = (Array.isArray(worldbooks) ? worldbooks : []).flatMap((book) => (book.entries || []).map((entry) => `【${entry.title || "条目"}】${String(entry.content || "").slice(0, 1600)}`));
  if (!characters.length || !entries.length) return {};
  const context = [
    "角色列表：",
    JSON.stringify(characters.map((entity) => ({
      id: entity.id,
      name: entity.name,
      role: entity.role || "",
      description: String(entity.description || "").slice(0, 900),
      limitations: String(entity.limitations || "").slice(0, 500),
      state: entity.state || {},
      coalE: entity.characterState ? {
        identity: entity.characterState.identity,
        lifecycle: entity.characterState.lifecycle,
        location: entity.characterState.location,
        body: entity.characterState.body,
        mind: entity.characterState.mind,
        status: entity.characterState.status,
        constraints: entity.characterState.constraints,
        knowledge: entity.characterState.knowledge,
        soft: entity.characterState.soft
      } : null
    })), null, 2),
    "世界书：",
    entries.join("\n\n").slice(0, 18000)
  ].join("\n");
  try {
    const raw = String(await complete({ system: INITIAL_CONSTRAINT_PROMPT_SYSTEM, user: context, maxTokens: 3200, temperature: 0.2 }) || "");
    const parsed = parseJsonText(raw.text ?? raw);
    const rows = Array.isArray(parsed?.characters) ? parsed.characters : [];
    const result = {};
    for (const row of rows) {
      const id = String(row?.id || "").trim();
      if (!id) continue;
      result[id] = {
        must: Array.isArray(row.must) ? row.must : [],
        allow: Array.isArray(row.allow) ? row.allow : [],
        deny: Array.isArray(row.deny) ? row.deny : [],
        personaContext: String(row.personaContext || "").trim().slice(0, 2000)
      };
    }
    return { characters: result, generatedBy: "ai" };
  } catch (error) {
    return { characters: {}, generatedBy: "fallback", error: String(error?.message || error) };
  }
}

export async function extractConstraints(body = {}) {
  return { ok: true, ...(await extractCharacterConstraints({ entities: body.entities || [], worldbooks: body.worldbooks || [] })) };
}

async function bundleFromInputs({ name, worldbooks, cards, duplicates, errors }) {
  const result = buildBundle({ name, worldbooks, cards, errors });
  const characterCards = result.entities.filter((entity) => entity.kind === "character").map((entity) => convertEntity(entity, result.rulePack)).filter(Boolean);
  return { ok: true, ...result, characterCards, duplicates };
}

export async function previewBundle(body = {}) {
  const name = String(body.name || "未命名书库").trim() || "未命名书库";
  const worldbookInputs = Array.isArray(body.worldbooks) ? body.worldbooks : [];
  const cardInputs = Array.isArray(body.cards) ? body.cards : [];
  if (!worldbookInputs.length && !cardInputs.length) throw new Error("no source files");
  const worldbooks = [];
  const cards = [];
  const errors = [];
  const duplicates = [];
  const seen = new Set();
  for (const input of worldbookInputs) {
    try {
      const data = input.data ?? input;
      const hash = await hashText(JSON.stringify(data));
      if (seen.has(hash)) { duplicates.push({ name: input.name || "worldbook", hash }); continue; }
      seen.add(hash);
      const bookName = String(input.name || "worldbook").replace(/\.json$/i, "");
      worldbooks.push(parseStWorldbook(data, { name: bookName, bookId: safeId(bookName, "book") }));
    } catch (error) { errors.push("worldbook " + (input.name || "?") + ": " + error.message); }
  }
  for (const input of cardInputs) {
    try {
      const image = String(input.image || "");
      const hash = await hashText(image || JSON.stringify(input.data));
      if (seen.has(hash)) { duplicates.push({ name: input.name || "card", hash }); continue; }
      seen.add(hash);
      const match = image.match(/^data:image\/png;base64,([A-Za-z0-9+/=\s]+)$/i);
      if (match) {
        const binary = atob(match[1].replace(/\s+/g, ""));
        const bytes = new Uint8Array(binary.length);
        for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
        cards.push(parseCharacterCard(bytes, { name: input.name || "" }));
      } else {
        cards.push(parseCharacterCard(input.data, { name: input.name || "" }));
      }
    } catch (error) { errors.push("card " + (input.name || "?") + ": " + error.message); }
  }
  if (!worldbooks.length && !cards.length) throw new Error(errors.join("; ") || "no valid sources");
  return bundleFromInputs({ name, worldbooks, cards, duplicates, errors });
}

export async function importBundleZip(buffer, name = "未命名书库") {
  const entries = await unzipBrowser(buffer);
  if (!entries.length) throw new Error("zip contains no allowed files");
  const worldbooks = [];
  const cards = [];
  const errors = [];
  const duplicates = [];
  const seen = new Set();
  for (const entry of entries) {
    if (seen.has(entry.hash)) { duplicates.push({ path: entry.path, hash: entry.hash }); continue; }
    seen.add(entry.hash);
    const lower = entry.path.toLowerCase();
    try {
      if (lower.endsWith(".json")) {
        const data = JSON.parse(new TextDecoder("utf-8").decode(entry.data));
        if (data && typeof data === "object" && data.entries) worldbooks.push(parseStWorldbook(data, { name: entry.name.replace(/\.json$/i, ""), bookId: safeId(entry.path, "book") }));
        else cards.push(parseCharacterCard(data, { name: entry.name.replace(/\.json$/i, "") }));
      } else if (lower.endsWith(".png")) {
        cards.push(parseCharacterCard(entry.data, { name: entry.name.replace(/\.png$/i, "") }));
      } else {
        errors.push(entry.path + ": unsupported file");
      }
    } catch (error) { errors.push(entry.path + ": " + error.message); }
  }
  if (!worldbooks.length && !cards.length) throw new Error(errors.join("; ") || "zip has no worldbook or character card");
  const result = await bundleFromInputs({ name: String(name || "未命名书库").trim() || "未命名书库", worldbooks, cards, duplicates: [], errors });
  return { ...result, zip: { files: entries.length, ignored: 0, duplicates, errors } };
}

export async function bundleConsistency(body = {}) {
  if (!Array.isArray(body.entities) || !body.entities.length) throw new Error("no entities");
  const engine = createConsistencyEngine({ provider: aiProviderAdapter(), maxPasses: 2 });
  const result = await engine.run(body);
  return { ok: true, ...result };
}

export async function bundleRelationDimensions(body = {}) {
  if (!Array.isArray(body.relations)) throw new Error("relations are required");
  const engine = createRelationDimensionEngine({ provider: aiProviderAdapter() });
  const result = await engine.run({ entities: Array.isArray(body.entities) ? body.entities : [], relations: body.relations });
  return { ok: true, ...result };
}

const markReviewed = (rows) => (Array.isArray(rows) ? rows : []).filter((entry) => entry && typeof entry === "object").map((entry) => ({ source: "reviewed", ...entry }));

export async function commitBundle(body = {}) {
  if (body.review?.acknowledged !== true) throw new Error("informed consent is required before publish");
  const entities = Array.isArray(body.entities) ? body.entities : [];
  if (!entities.length) throw new Error("no entities");
  const reviewedConstraints = body.characterConstraints && typeof body.characterConstraints === "object" && !Array.isArray(body.characterConstraints)
    ? Object.fromEntries(Object.entries(body.characterConstraints).map(([id, value]) => [id, {
      must: markReviewed(value?.must),
      allow: markReviewed(value?.allow),
      deny: markReviewed(value?.deny),
      ...(value?.personaContext !== undefined ? { personaContext: String(value.personaContext || "").slice(0, 2000) } : {})
    }]))
    : null;
  const extracted = reviewedConstraints
    ? { characters: reviewedConstraints, generatedBy: "reviewed" }
    : body.autoExtractConstraints === false
      ? { characters: {}, generatedBy: "disabled" }
      : await extractCharacterConstraints({ entities, worldbooks: Array.isArray(body.worldbooks) ? body.worldbooks : [] });
  const invalid = entities.map((entity) => ({ entity, check: validateDraft(entity) })).filter((item) => !item.check.ok);
  if (invalid.length) throw new Error("invalid entities: " + invalid.map((item) => item.entity.name + " " + item.check.errors.join(",")).join("; "));
  const state = await readContentState();
  const baseId = safeId(body.bundle?.id || body.bundle?.name || "bundle", "bundle");
  let finalId = baseId;
  if (state.bundles[finalId]) finalId = baseId + "-" + Math.random().toString(36).slice(2, 6);
  const savedEntities = [];
  const preparedEntities = [];
  for (const entity of entities) {
    const id = safeId(entity.id || entity.name, entity.kind);
    let prepared;
    if (entity.kind === "character") {
      const seed = entity.characterState || buildCharacterStateSeed({ ...entity, id });
      const extra = extracted.characters?.[id] || extracted.characters?.[entity.id] || null;
      const personaContext = String(extra?.personaContext || "").trim();
      const nextSeed = { ...seed, ...(personaContext ? { soft: { ...(seed.soft || {}), personaContext } } : {}), constraints: extra ? mergeCharacterConstraints(seed.constraints, extra) : seed.constraints };
      prepared = { ...entity, id, characterState: nextSeed };
    } else {
      prepared = { ...entity, id };
    }
    preparedEntities.push(prepared);
    savedEntities.push({ kind: entity.kind, id, name: entity.name });
  }
  const characterCards = [];
  for (const card of Array.isArray(body.characterCards) ? body.characterCards : []) {
    const id = safeId(card.id || card.core?.identity?.name, "card");
    characterCards.push({ ...card, id });
  }
  const ownerships = normalizeOwnerships(body.ownerships || []);
  const affiliations = normalizeAffiliations(body.affiliations || []);
  const ownershipErrors = validateOwnerships(ownerships);
  const affiliationErrors = validateAffiliations(affiliations);
  if (ownershipErrors.length) throw new Error("invalid ownerships: " + ownershipErrors.join("; "));
  if (affiliationErrors.length) throw new Error("invalid affiliations: " + affiliationErrors.join("; "));
  const worldbooks = Array.isArray(body.worldbooks) ? body.worldbooks : [];
  const nowIso = new Date().toISOString();
  const manifest = {
    id: finalId,
    name: body.bundle?.name || "未命名书库",
    entities: preparedEntities.length,
    cards: characterCards.length,
    relations: (body.relations || []).length,
    ownerships: ownerships.length,
    affiliations: affiliations.length,
    worldbooks: worldbooks.length,
    worldbookEntries: worldbooks.reduce((sum, book) => sum + (book.entries?.length || 0), 0),
    stamp: body.bundle?.stamp || null,
    review: body.review || null,
    adjustments: Array.isArray(body.adjustments) ? body.adjustments.length : 0,
    constraintExtraction: { generatedBy: extracted.generatedBy || "none", characters: Object.keys(extracted.characters || {}).length },
    constraintReview: body.constraintReview && typeof body.constraintReview === "object" ? body.constraintReview : null,
    committedAt: nowIso,
    createdAt: nowIso
  };
  const record = {
    id: finalId,
    manifest,
    entities: preparedEntities,
    characterCards,
    relations: Array.isArray(body.relations) ? body.relations : [],
    ownerships,
    affiliations,
    rulePack: body.rulePack || { stats: [] },
    glossary: body.glossary || {},
    worldbooks
  };
  await writeContentState({ bundles: { ...state.bundles, [finalId]: record } });
  return { ok: true, id: finalId, path: "content/custom/bundles/" + finalId, entities: savedEntities };
}

export async function clearAllContent() {
  await kvSet(KEY_LIBS, []);
  await kvSet(KEY_BUNDLES, {});
  await kvSet(KEY_ACTIVE, "");
  await kvSet(KEY_INIT, true);
}

export { buildCharacterSources, safeId };
