// 人物图鉴持久化：按 bundle（书库）分文件保存；首次遇见记录基础信息与初遇上下文；
// 世界书没有可读介绍时，在首次遇见时让 AI 补写并保存；AI 失败则标记 pending，稍后重试。
// 只保存玩家向信息（不含 stats/abilities/equipment 等能力数值）。供 tools/server.mjs 调用，也可独立测试。
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import {
  CODEX_SCHEMA_VERSION,
  isCodexCandidate,
  codexBasicInfo,
  affiliationsForCharacter,
  characterIntroFromEntity,
  needsAiIntro,
  collectWorldbookContext,
  buildCharacterIntroPrompt,
  parseGeneratedIntro
} from "../packages/framework/src/character-codex.js";

const text = (value) => String(value ?? "").trim();

export function safeCodexBundleId(bundleId) {
  const id = text(bundleId).toLowerCase().replace(/[^a-z0-9_-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 48);
  return id || "bundle";
}

export function codexFilePath(directory, bundleId) {
  return path.join(directory, `${safeCodexBundleId(bundleId)}.json`);
}

export function emptyCodex(bundleId, bundleName = "") {
  return {
    schemaVersion: CODEX_SCHEMA_VERSION,
    bundleId: text(bundleId),
    bundleName: text(bundleName),
    updatedAt: "",
    order: 0,
    entries: {}
  };
}

function normalizeCodex(raw, bundleId, bundleName = "") {
  const base = emptyCodex(bundleId, bundleName);
  if (!raw || typeof raw !== "object") return base;
  const entries = {};
  for (const [id, entry] of Object.entries(raw.entries && typeof raw.entries === "object" ? raw.entries : {})) {
    if (!entry || typeof entry !== "object") continue;
    entries[text(entry.id) || id] = entry;
  }
  return {
    ...base,
    ...raw,
    schemaVersion: CODEX_SCHEMA_VERSION,
    bundleId: text(raw.bundleId) || text(bundleId),
    bundleName: text(raw.bundleName) || text(bundleName),
    entries
  };
}

// 书库人物资料改动后，图鉴里已收录条目同步最新的名字/定位/所属/职业/年龄/性别/标签/别名；
// 已保存的初见、介绍、初遇上下文与时间线保留（只覆盖展示用静态资料，不写回磁盘，属于读取时对账）。
export function reconcileCodexEntries(codex, characters = []) {
  if (!codex || typeof codex !== "object" || !codex.entries || typeof codex.entries !== "object") return codex;
  const list = (Array.isArray(characters) ? characters : []).filter((item) => item?.id && isCodexCandidate(item));
  if (!list.length) return codex;
  const byId = new Map(list.map((item) => [text(item.id), item]));
  const entries = { ...codex.entries };
  const fields = ["name", "role", "affiliation", "occupation", "gender", "age", "tags", "aliases"];
  for (const [key, raw] of Object.entries(codex.entries)) {
    if (!raw || typeof raw !== "object") continue;
    const source = byId.get(text(raw.id) || key);
    if (!source) continue;
    const basic = codexBasicInfo(source);
    const next = { ...raw };
    for (const field of fields) {
      if (basic[field] !== undefined) next[field] = basic[field];
    }
    entries[key] = next;
  }
  return { ...codex, entries };
}

export function sortCodexEntries(codex) {
  return Object.values(codex?.entries && typeof codex.entries === "object" ? codex.entries : {})
    .filter((entry) => entry && typeof entry === "object" && entry.id)
    .sort((a, b) => (Number(a.order) || 0) - (Number(b.order) || 0) || String(a.firstMet?.at || "").localeCompare(String(b.firstMet?.at || "")));
}

export async function readCodex(directory, bundleId, { bundleName = "" } = {}) {
  const file = codexFilePath(directory, bundleId);
  let raw = null;
  try { raw = JSON.parse(await readFile(file, "utf8")); } catch (_) { raw = null; }
  return normalizeCodex(raw, bundleId, bundleName);
}

export async function writeCodex(directory, bundleId, codex) {
  await mkdir(directory, { recursive: true });
  const file = codexFilePath(directory, bundleId);
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
  await writeFile(tmp, JSON.stringify(codex, null, 2) + "\n", "utf8");
  await rename(tmp, file);
  return file;
}

function cleanContext(context) {
  const value = context && typeof context === "object" ? context : {};
  return {
    sceneName: text(value.sceneName).slice(0, 80),
    location: text(value.location).slice(0, 80),
    timeLabel: text(value.timeLabel).slice(0, 80),
    excerpt: text(value.excerpt).slice(0, 240),
    source: text(value.source || "narration").slice(0, 24)
  };
}

function findEntity(characters, encounter) {
  const id = text(encounter?.id);
  const name = text(encounter?.name);
  if (id) {
    const byId = characters.find((entity) => text(entity.id) === id);
    if (byId) return byId;
  }
  if (name) {
    const byName = characters.find((entity) => text(entity.name) === name);
    if (byName) return byName;
  }
  return null;
}

async function generateIntroForEntry({ entry, entity, worldbooks, affiliations, resolveAdapter, nowIso }) {
  entry.introAttempts = (Number(entry.introAttempts) || 0) + 1;
  entry.lastIntroAttemptAt = nowIso;
  try {
    const adapter = await (typeof resolveAdapter === "function" ? resolveAdapter() : resolveAdapter);
    if (!adapter || typeof adapter.complete !== "function") throw new Error("AI 提供商尚未配置");
    const knownIntro = characterIntroFromEntity(entity);
    const prompt = buildCharacterIntroPrompt({
      character: entity,
      affiliations: affiliationsForCharacter(affiliations, entity),
      worldbookContext: collectWorldbookContext(worldbooks, entity),
      firstMet: entry.firstMet || {},
      knownIntro
    });
    const raw = await adapter.complete({ system: prompt.system, user: prompt.user, maxTokens: 520, temperature: 0.55 });
    const intro = parseGeneratedIntro(raw);
    if (!intro || intro.length < 18) throw new Error("AI 返回的介绍过短");
    entry.intro = intro;
    entry.introSource = "ai";
    entry.introStatus = "ready";
    delete entry.introError;
    entry.updatedAt = nowIso;
    return true;
  } catch (error) {
    entry.introStatus = "pending";
    entry.introError = text(error?.message || error).slice(0, 180);
    entry.updatedAt = nowIso;
    return false;
  }
}

// 玩家角色图鉴条目：玩家角色作为“主角”始终出现在本库图鉴中（排序最前，标记 isPlayer）。
// - 若已有条目：补 isPlayer / 初遇来源，不覆盖已保存介绍；
// - 若没有：用当前书库角色资料创建条目（介绍来自世界书/实体；缺失时走 AI 补写）；
// - 只用于当前书库内存在的角色（actorId 必须能匹配到角色来源）。
export function ensurePlayerCodexEntry(codex, characters = [], actorId = "", {
  context = {},
  affiliations = [],
  nowIso = new Date().toISOString(),
  at = undefined,
  order = 0
} = {}) {
  const id = text(actorId);
  if (!codex || typeof codex !== "object" || !codex.entries || typeof codex.entries !== "object" || !id) return { codex, entry: null, added: false };
  const now = text(nowIso) || new Date().toISOString();
  const ctx = cleanContext({ source: "player", excerpt: "玩家角色 · 开局", ...(context || {}) });
  if (!ctx.source) ctx.source = "player";
  if (!ctx.excerpt) ctx.excerpt = "玩家角色 · 开局";
  const existing = codex.entries[id];
  if (existing && typeof existing === "object") {
    let touched = false;
    if (existing.isPlayer !== true) { existing.isPlayer = true; touched = true; }
    if (!existing.firstMet?.source || existing.firstMet.source !== "player") {
      existing.firstMet = { ...(existing.firstMet || {}), ...ctx, at: existing.firstMet?.at || (at === "" ? undefined : (at || now)) };
      if (!existing.firstMet.at) delete existing.firstMet.at;
      touched = true;
    }
    if (touched) { existing.updatedAt = now; codex.updatedAt = now; }
    return { codex, entry: existing, added: false };
  }
  const candidates = (Array.isArray(characters) ? characters : []).filter((item) => item?.id && isCodexCandidate(item));
  const entity = candidates.find((item) => text(item.id) === id) || null;
  if (!entity) return { codex, entry: null, added: false };
  const basic = codexBasicInfo(entity);
  const worldbookIntro = characterIntroFromEntity(entity);
  const needAi = needsAiIntro(entity, worldbookIntro);
  const firstMet = { ...ctx };
  const firstAt = at === undefined ? now : at;
  if (firstAt) firstMet.at = firstAt;
  const entry = {
    schemaVersion: 1,
    id,
    name: basic.name,
    role: basic.role || "玩家角色",
    affiliation: basic.affiliation,
    affiliations: affiliationsForCharacter(affiliations, entity),
    occupation: basic.occupation,
    gender: basic.gender,
    age: basic.age,
    species: basic.species,
    tags: basic.tags,
    aliases: basic.aliases,
    intro: worldbookIntro,
    introSource: worldbookIntro ? "worldbook" : "",
    introStatus: needAi ? "pending" : "ready",
    introAttempts: 0,
    firstMet,
    order,
    addedAt: now,
    updatedAt: now,
    isPlayer: true
  };
  codex.entries[id] = entry;
  codex.updatedAt = now;
  return { codex, entry, added: true };
}

// 应用一次遇见同步：
// - encounters: [{ id?, name?, context? }]；未知/规则条目/玩家会被忽略；
// - 新人物：保存基础信息 + 初遇上下文；若世界书没有可读介绍则调用 AI（每请求最多 maxAiPerRequest 次）；
// - 已有人物：保留首次遇见与已保存介绍，不重复调用 AI；
// - retryPending：重试之前 AI 失败/未完成的条目（最多 maxAttempts 次）。
export async function applyCodexEncounters({
  directory,
  bundleId,
  bundleName = "",
  characters = [],
  worldbooks = [],
  affiliations = [],
  encounters = [],
  excludeIds = [],
  playerId = "",
  playerContext = null,
  retryPending = false,
  resolveAdapter = null,
  now = () => new Date(),
  maxAiPerRequest = 3,
  maxAttempts = 3,
  minRetryMs = 20000
} = {}) {
  if (!directory) throw new Error("codex directory is required");
  if (!text(bundleId)) throw new Error("bundleId is required");
  const nowDate = typeof now === "function" ? now() : now;
  const nowIso = nowDate instanceof Date ? nowDate.toISOString() : new Date(nowDate || Date.now()).toISOString();
  const nowMs = Date.parse(nowIso) || Date.now();
  const codex = await readCodex(directory, bundleId, { bundleName });
  if (bundleName) codex.bundleName = bundleName;
  const excluded = new Set((Array.isArray(excludeIds) ? excludeIds : []).map((value) => text(value)).filter(Boolean));
  const candidates = (Array.isArray(characters) ? characters : []).filter(isCodexCandidate);
  let added = 0;
  let aiReady = 0;
  let aiPending = 0;
  let aiCalls = 0;
  const aiQueue = [];
  let changed = false;
  const playerKey = text(playerId);
  if (playerKey) {
    const playerEncounter = (Array.isArray(encounters) ? encounters : []).find((item) => text(item?.id) === playerKey) || null;
    const ensured = ensurePlayerCodexEntry(codex, candidates, playerKey, {
      context: { ...(cleanContext(playerContext || {})), ...(cleanContext(playerEncounter?.context || {})) },
      affiliations,
      nowIso,
      at: playerEncounter ? nowIso : undefined,
      order: 0
    });
    if (ensured.added) { added += 1; changed = true; }
  }

  for (const encounter of Array.isArray(encounters) ? encounters : []) {
    const entity = findEntity(candidates, encounter);
    if (!entity) continue;
    // 玩家角色由 ensurePlayerCodexEntry 单独处理（不再作为“遇见 NPC”重复创建）。
    if (playerKey && text(entity.id) === playerKey) continue;
    if (excluded.has(text(entity.id))) continue;
    const id = text(entity.id);
    const context = cleanContext(encounter?.context);
    const existing = codex.entries[id];
    if (existing) {
      // 已遇见：保留首次记录与已保存介绍；只补空白字段（所属关系/初遇上下文）。
      let touched = false;
      if (!Array.isArray(existing.affiliations)) {
        const rows = affiliationsForCharacter(affiliations, entity);
        if (rows.length) { existing.affiliations = rows; touched = true; }
      }
      if (!(existing.firstMet?.at && existing.firstMet.excerpt) && context.excerpt) {
        existing.firstMet = { at: existing.firstMet?.at || nowIso, ...context };
        touched = true;
      }
      if (touched) { existing.updatedAt = nowIso; changed = true; }
      continue;
    }
    const basic = codexBasicInfo(entity);
    const worldbookIntro = characterIntroFromEntity(entity);
    const needAi = needsAiIntro(entity, worldbookIntro);
    const entry = {
      schemaVersion: 1,
      id,
      name: basic.name,
      role: basic.role,
      affiliation: basic.affiliation,
      affiliations: affiliationsForCharacter(affiliations, entity),
      occupation: basic.occupation,
      gender: basic.gender,
      age: basic.age,
      species: basic.species,
      tags: basic.tags,
      aliases: basic.aliases,
      intro: worldbookIntro,
      introSource: worldbookIntro ? "worldbook" : "",
      introStatus: needAi ? "pending" : "ready",
      introAttempts: 0,
      firstMet: { at: nowIso, ...context },
      order: (Number(codex.order) || 0) + 1,
      addedAt: nowIso,
      updatedAt: nowIso
    };
    codex.order = entry.order;
    codex.entries[id] = entry;
    added += 1;
    changed = true;
    if (needAi) aiQueue.push({ entry, entity });
  }

  for (const entry of sortCodexEntries(codex)) {
    if (entry.introStatus !== "pending") continue;
    if (aiQueue.some((item) => item.entry.id === entry.id)) continue;
    const last = Date.parse(entry.lastIntroAttemptAt || "") || 0;
    // 显式重试（打开图鉴/继续游戏）不受次数与间隔限制；自动同步按 maxAttempts + minRetryMs 节流。
    if (!retryPending && ((Number(entry.introAttempts) || 0) >= maxAttempts || (last && nowMs - last < minRetryMs))) continue;
    const entity = candidates.find((item) => text(item.id) === entry.id);
    if (!entity) continue;
    aiQueue.push({ entry, entity });
  }

  for (const { entry, entity } of aiQueue) {
    if (aiCalls >= maxAiPerRequest) {
      aiPending += 1;
      continue;
    }
    aiCalls += 1;
    const ok = await generateIntroForEntry({ entry, entity, worldbooks, affiliations, resolveAdapter, nowIso });
    if (ok) aiReady += 1;
    else aiPending += 1;
    changed = true;
  }

  if (changed) {
    codex.updatedAt = nowIso;
    await writeCodex(directory, bundleId, codex);
  }
  const entries = sortCodexEntries(codex);
  return {
    codex,
    entries,
    added,
    aiReady,
    aiPending,
    aiCalls,
    pending: entries.filter((entry) => entry.introStatus === "pending").length,
    total: entries.length
  };
}

export async function removeCodex(directory, bundleId) {
  const { rm } = await import("node:fs/promises");
  await rm(codexFilePath(directory, bundleId), { force: true });
}
