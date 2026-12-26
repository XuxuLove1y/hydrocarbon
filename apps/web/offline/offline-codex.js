// 独立手机版人物图鉴：预装已有收录；新遇见人物在本机记录，并在需要时直连模型补写介绍。
import {
  CODEX_SCHEMA_VERSION, isCodexCandidate, codexBasicInfo, affiliationsForCharacter,
  characterIntroFromEntity, needsAiIntro, collectWorldbookContext, buildCharacterIntroPrompt, parseGeneratedIntro
} from "/packages/framework/src/character-codex.js";
import { kvGet, kvSet, kvDelete, loadSeed } from "./offline-store.js";
import { complete } from "./offline-ai.js";

const text = (value) => String(value ?? "").trim();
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
function sortEntries(entries) {
  return entries.filter((entry) => entry && entry.id).sort((a, b) => (Number(a.order) || 0) - (Number(b.order) || 0) || String(a.firstMet?.at || "").localeCompare(String(b.firstMet?.at || "")));
}
async function loadCodex(bundleId, snapshot) {
  const stored = await kvGet(`codex:${bundleId}`, null);
  if (stored?.entries) return stored;
  const base = snapshot?.codex?.entries ? JSON.parse(JSON.stringify(snapshot.codex)) : { schemaVersion: CODEX_SCHEMA_VERSION, bundleId, bundleName: snapshot?.bootstrap?.bundle?.name || "", entries: {}, order: 0, updatedAt: "" };
  base.entries = base.entries && typeof base.entries === "object" ? base.entries : {};
  return base;
}
export async function getCodex({ bundleId = "", actorId = "" } = {}, snapshot = null) {
  const seed = await loadSeed();
  const bootstrap = snapshot?.bootstrap || {};
  const id = text(bundleId) || text(bootstrap?.bundle?.id) || text(seed.defaults?.bundleId);
  if (!id) return { ok: false, error: "没有可用书库", entries: [] };
  const codex = await loadCodex(id, snapshot);
  let entries = sortEntries(Object.values(codex.entries || {}));
  // 玩家角色若在预装快照里缺失，按角色资料补一条（不写盘，下次 encounter 时持久化）。
  if (actorId && !codex.entries[actorId]) {
    const sources = snapshot?.bootstrap?.characterSources || [];
    const player = sources.find((item) => item.id === actorId);
    if (player && isCodexCandidate(player)) {
      const basic = codexBasicInfo(player);
      entries = [{ schemaVersion: 1, id: actorId, ...basic, intro: characterIntroFromEntity(player) || "玩家角色", introStatus: "ready", firstMet: { source: "player", excerpt: "玩家角色 · 开局", at: "" }, order: 0, isPlayer: true }, ...entries];
    }
  }
  return {
    ok: true,
    bundleId: id,
    bundleName: codex.bundleName || bootstrap?.bundle?.name || "",
    schemaVersion: codex.schemaVersion || CODEX_SCHEMA_VERSION,
    count: entries.length,
    pending: entries.filter((entry) => entry.introStatus === "pending").length,
    entries,
    updatedAt: codex.updatedAt || ""
  };
}
// 删除某个书库在本机的人物图鉴（仅清动态 KV；快照内置图鉴与其它书库不受影响）。
// 只删除 `codex:<bundleId>` 这一个 key；调用方须保证 bundleId 指向被清理的书库。
export async function deleteCodex(bundleId) {
  const id = text(bundleId);
  if (!id) return false;
  const key = `codex:${id}`;
  const existing = await kvGet(key, null);
  if (existing === null || existing === undefined) return false;
  await kvDelete(key);
  return true;
}

export async function encounterCodex(body = {}, snapshot = null) {
  const seed = await loadSeed();
  const bootstrap = snapshot?.bootstrap || {};
  const id = text(body.bundleId) || text(bootstrap?.bundle?.id) || text(seed.defaults?.bundleId);
  if (!id) throw new Error("没有可用书库");
  const codex = await loadCodex(id, snapshot);
  codex.bundleId = id;
  codex.bundleName = codex.bundleName || bootstrap?.bundle?.name || "";
  codex.entries = codex.entries && typeof codex.entries === "object" ? codex.entries : {};
  await kvSet(`codex:${id}`, codex);
  const characters = (snapshot?.bootstrap?.characterSources || []).filter(isCodexCandidate);
  const worldbooks = bootstrap?.worldbooks || [];
  const affiliations = bootstrap?.affiliations || [];
  const encounters = (Array.isArray(body.encounters) ? body.encounters : []).slice(0, 32);
  const actorId = text(body.actorId);
  const nowIso = new Date().toISOString();
  let added = 0;
  let aiReady = 0;
  let aiPending = 0;
  let aiCalls = 0;
  for (const encounter of encounters) {
    const entity = characters.find((item) => text(item.id) === text(encounter?.id)) || characters.find((item) => text(item.name) === text(encounter?.name));
    if (!entity) continue;
    const entityId = text(entity.id);
    if (actorId && entityId === actorId) {
      // 玩家角色：始终作为图鉴首条并持久化（首次 sync 时由客户端提交一次）。
      if (!codex.entries[entityId]) {
        const basic = codexBasicInfo(entity);
        const intro = characterIntroFromEntity(entity) || "玩家角色";
        const context = cleanContext(encounter?.context || { source: "player", excerpt: "玩家角色 · 开局" });
        codex.entries[entityId] = {
          schemaVersion: 1, id: entityId, ...basic,
          intro, introSource: characterIntroFromEntity(entity) ? "worldbook" : "player", introStatus: "ready", introAttempts: 0,
          firstMet: { at: nowIso, ...context }, order: 0, isPlayer: true, addedAt: nowIso, updatedAt: nowIso
        };
        added += 1;
      } else if (!codex.entries[entityId].isPlayer) {
        codex.entries[entityId].isPlayer = true;
      }
      continue;
    }
    if (codex.entries[entityId]) continue;
    const basic = codexBasicInfo(entity);
    const worldbookIntro = characterIntroFromEntity(entity);
    const needAi = needsAiIntro(entity, worldbookIntro);
    const context = cleanContext(encounter?.context);
    const entry = {
      schemaVersion: 1,
      id: entityId,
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
    codex.entries[entityId] = entry;
    added += 1;
    if (needAi && aiCalls < 2) {
      aiCalls += 1;
      entry.introAttempts += 1;
      try {
        const prompt = buildCharacterIntroPrompt({
          character: entity,
          affiliations: affiliationsForCharacter(affiliations, entity),
          worldbookContext: collectWorldbookContext(worldbooks, entity),
          firstMet: entry.firstMet,
          knownIntro: worldbookIntro
        });
        const result = await complete({ system: prompt.system, user: prompt.user, maxTokens: 520, temperature: 0.55 });
        const intro = parseGeneratedIntro(result.text);
        if (!intro || intro.length < 18) throw new Error("AI 返回的介绍过短");
        entry.intro = intro;
        entry.introSource = "ai";
        entry.introStatus = "ready";
        delete entry.introError;
        aiReady += 1;
      } catch (error) {
        entry.introStatus = "pending";
        entry.introError = text(error?.message || error).slice(0, 180);
        aiPending += 1;
      }
      entry.updatedAt = new Date().toISOString();
    }
  }
  // 显式重试：为 AI 补写失败/待补写的人物重新生成介绍（每次最多 2 人，避免一次同步过久）。
  if (body.retryPending) {
    const pendingEntries = Object.values(codex.entries || {}).filter((entry) => entry && !entry.isPlayer && entry.introStatus === "pending").slice(0, 2);
    for (const entry of pendingEntries) {
      const entity = characters.find((item) => text(item.id) === text(entry.id)) || characters.find((item) => text(item.name) === text(entry.name));
      if (!entity) continue;
      entry.introAttempts = (Number(entry.introAttempts) || 0) + 1;
      try {
        const prompt = buildCharacterIntroPrompt({
          character: entity,
          affiliations: affiliationsForCharacter(affiliations, entity),
          worldbookContext: collectWorldbookContext(worldbooks, entity),
          firstMet: entry.firstMet,
          knownIntro: ""
        });
        const result = await complete({ system: prompt.system, user: prompt.user, maxTokens: 520, temperature: 0.55 });
        const intro = parseGeneratedIntro(result.text);
        if (!intro || intro.length < 18) throw new Error("AI 返回的介绍过短");
        entry.intro = intro;
        entry.introSource = "ai";
        entry.introStatus = "ready";
        delete entry.introError;
        aiReady += 1;
      } catch (error) {
        entry.introStatus = "pending";
        entry.introError = text(error?.message || error).slice(0, 180);
        aiPending += 1;
      }
      entry.updatedAt = new Date().toISOString();
    }
  }
  codex.updatedAt = nowIso;
  await kvSet(`codex:${id}`, codex);
  const entries = sortEntries(Object.values(codex.entries));
  return {
    ok: true,
    bundleId: id,
    bundleName: codex.bundleName || "",
    count: entries.length,
    added,
    aiReady,
    aiPending,
    pending: entries.filter((entry) => entry.introStatus === "pending").length,
    entries
  };
}
