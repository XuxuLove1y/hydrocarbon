// 独立手机版 API 路由：不经过任何服务器；读本机内容/快照，AI 直连云端。
import { jsonResponse, errorResponse, readBody, parseJsonText } from "./offline-util.js";
import { loadSeed, listSaveKeys, getSaveRecord, putSaveRecord, deleteSaveRecord, readSettings, writeSettings, kvGet, kvSet } from "./offline-store.js";
import { publicProviders, getActiveProviderPublic, saveProvider, clearProviderKey, listModels, testAiConnection } from "./offline-ai.js";
import { normalizeUsageSettings, parseUsageSettingsInput } from "/packages/usage/ai-usage.js";
import { judgeAction } from "./offline-interpreter.js";
import { narrate, auditNarration, segmentReader } from "./offline-narration.js";
import { expandPerformScene } from "./offline-perform.js";
import { terminalChat, friendReview, supplierOffer, evaluateCommitment, actorIntents, shopBrowse, shopQuote } from "./offline-terminal.js";
import { getCodex, encounterCodex, deleteCodex } from "./offline-codex.js";
import { buildScenarioPrompt, normalizeStrictScenario, promptEchoScore, detectWorldbookTimePoint, findWorldbookSceneGuides } from "/packages/framework/src/scenario.js";
import { resolveScenarioTimePoint, defaultScenarioSchedule } from "/packages/framework/src/scenario-time.js";
import { evaluateWorldbook } from "/packages/worldbook/src/index.js";
import { normalizeVenue, applyShopProposal, normalizeShopProposal } from "/packages/framework/src/venue.js";
import { complete } from "./offline-ai.js";
import { loadSnapshots, currentBootstrap, saveScenario, listLibraries, createLibrary, addBundleToLibrary, activateLibrary, listBundles, getBundleDetail, previewBundle, importBundleZip, extractConstraints, bundleConsistency, bundleRelationDimensions, commitBundle, readContentState, updateBundle, deleteBundle, deleteLibrary, getConstraintReviews } from "./offline-content.js";
import { previewVisualAssets, previewCharacterAssets, saveAssetPack, listAssetPacks, deleteAssetPack, listCharacterAssets, listVisualPacks, readAssetDataUrl } from "./offline-assets.js";

function saveEntryFromRecord(key, record) {
  const saves = Array.isArray(record?.saves) ? record.saves : [];
  const latest = saves[saves.length - 1] || {};
  const scenario = latest.scenario || {};
  return {
    key,
    updatedAt: record?.updatedAt || "",
    saveCount: saves.length,
    latest: {
      id: latest.id || "",
      label: latest.label || "",
      savedAt: latest.savedAt || "",
      scenarioTitle: scenario.title || "",
      scenarioId: scenario.id || "",
      actorId: scenario.actor?.id || "",
      actorName: scenario.actor?.name || "",
      libraryId: scenario.sourceLibraryId || String(key).split("|")[1] || "",
      bundleId: scenario.bundleId || "",
      time: Number(latest.world?.time) || 0
    },
    savePoints: saves.map((save) => ({ id: save.id || "", label: save.label || "", savedAt: save.savedAt || "" }))
  };
}

// 删除书库/书架前清理附属内容：该 bundle 的自定义素材包与人物图鉴（基础素材包不属于书库，不动）。
// 单步失败不阻断整体删除（与桌面 cleanupBundleArtifacts 的 best-effort 语义一致）。
async function cleanupBundleAttachments(bundleId) {
  const cleaned = { assetPacks: 0, codex: false };
  try {
    const { packs = [] } = await listAssetPacks({ bundleId });
    for (const pack of packs) {
      if (!pack || pack.isBase || pack.bundleId !== bundleId) continue;
      try { await deleteAssetPack({ id: pack.id }); cleaned.assetPacks += 1; } catch (_) {}
    }
  } catch (_) {}
  try { cleaned.codex = Boolean(await deleteCodex(bundleId)); } catch (_) {}
  return cleaned;
}

async function generateScenario(body = {}) {
  const boot = await currentBootstrap();
  if (!boot.library?.id) throw new Error("还没有书架；请先完成前置处理并加入书库");
  const library = { id: boot.library.id, name: boot.library.name || "当前书架" };
  const bundleId = boot.bundle?.id || "";
  if (!bundleId) throw new Error("当前书架还没有书库；请先完成前置处理");
  const sources = boot.characterSources || [];
  const entities = boot.entities || [];
  const actorId = String(body.actorId || boot.scenario?.actor?.id || boot.actor?.id || "");
  const actorSource = sources.find((item) => item.id === actorId) || sources[0] || boot.actor || {};
  const actor = {
    id: actorSource.id || actorId,
    name: actorSource.name || "角色",
    description: [actorSource.role, actorSource.description, actorSource.summary].filter(Boolean).join("\n").slice(0, 1600),
    tags: actorSource.tags || []
  };
  if (!actor.id) throw new Error("书库中没有可玩角色");
  const worldbooks = boot.worldbooks || [];
  const currentTime = boot.worldbookTime || detectWorldbookTimePoint(worldbooks);
  const sceneGuides = findWorldbookSceneGuides(worldbooks);
  const playerPrompt = String(body.prompt || "").trim();
  let prompt = playerPrompt;
  if (!prompt && !currentTime) throw new Error("世界书没有明确时间参考，请填写自定义开局描述");
  if (!prompt) prompt = "参考世界书提供的时间与时代背景，从一个普通时刻开始";
  const worldModelLore = [];
  for (const book of worldbooks) {
    for (const entry of book.entries || []) {
      const haystack = String(entry.title || "") + "\n" + String(entry.content || "");
      if (/部门|宿舍|办公室|常驻|成员|归属|属于|持有|配发|自制|终端|武器|物品|所有/.test(haystack)) {
        worldModelLore.push(`【${entry.title}】${String(entry.content || "").slice(0, 1200)}`);
        if (worldModelLore.join("\n\n").length > 16000) break;
      }
    }
    if (worldModelLore.join("\n\n").length > 16000) break;
  }
  const lore = [];
  for (const book of worldbooks) {
    try {
      const result = evaluateWorldbook(book, { messages: [prompt, actor.name || ""], activeCharacterId: actor.id, presentCharacterIds: [actor.id], turn: 0, seed: "start-scenario" });
      lore.push(...(result.activeEntries || []).map((entry) => entry.content));
    } catch (_) {}
  }
  if (!lore.length) {
    for (const book of worldbooks) {
      for (const entry of book.entries || []) {
        if (entry.content) lore.push(entry.content);
        if (lore.join("\n").length > 10000) break;
      }
      if (lore.join("\n").length > 10000) break;
    }
  }
  const loreText = lore.join("\n\n").slice(0, 12000);
  const modelLoreText = worldModelLore.join("\n\n").slice(0, 16000);
  const fullContext = {
    actor, prompt,
    entities,
    lore: loreText,
    currentTime, sceneGuides,
    ownerships: boot.ownerships || [],
    affiliations: boot.affiliations || [],
    worldModelLore: modelLoreText
  };
  // 小上下文模型 / 长世界书兜底：第二次尝试只带最关键的世界书片段，避免“prompt 超长”直接失败。
  const slimContext = {
    ...fullContext,
    entities: entities.slice(0, 80),
    lore: loreText.slice(0, 6000),
    worldModelLore: modelLoreText.slice(0, 8000),
    sceneGuides: (sceneGuides || []).slice(0, 8),
    ownerships: (fullContext.ownerships || []).slice(0, 60),
    affiliations: (fullContext.affiliations || []).slice(0, 80)
  };
  let scenario = null;
  let lastError = null;
  let attempts = 0;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    attempts = attempt + 1;
    const retry = attempt > 0;
    const context = retry ? slimContext : fullContext;
    const promptText = buildScenarioPrompt({ ...context, narrativeProfile: "scene" });
    const reason = lastError ? String(lastError.message || lastError).slice(0, 180) : "";
    const retryNote = retry
      ? `\n\n<RETRY_NOTE>${reason ? "上一次生成失败：" + reason + "。" : ""}这一次必须直接写一个发生在游戏世界里的具体开场：opening 第一段以「第1天 星期X HH:MM」开头，写角色此刻的地点、动作、感官细节、在场人物反应或对白；绝不要复述、照抄 PLAYER_PROMPT 原文或把它当正文；不要出现「玩家」「开局描述」「提示词」等元叙述词；actions 至少 3 个。只返回一个合法 JSON 对象，不要 Markdown/解释。</RETRY_NOTE>`
      : "";
    try {
      const result = await complete({
        system: promptText.system + (retry ? "\n\n【重试】上一次输出不可用；这次只返回一个合法 JSON 对象，opening 必须是具体场景，不能复述 PLAYER_PROMPT。" : ""),
        user: promptText.user + retryNote,
        maxTokens: retry ? 16000 : 12000,
        temperature: retry ? 0.6 : 0.5
      });
      const raw = parseJsonText(result.text);
      const candidate = normalizeStrictScenario(raw, { actor: context.actor, prompt });
      const echo = promptEchoScore(candidate.opening, prompt);
      if (echo >= 0.5) {
        throw new Error("AI 把开局描述复述成了开场白，没有写成具体场景");
      }
      if (!candidate.actions?.length) throw new Error("AI 返回的开局缺少行动卡");
      scenario = candidate;
      break;
    } catch (error) {
      lastError = error;
      const message = String(error?.message || error || "");
      // 配置/鉴权类错误重试不会变好，直接报错，避免用户干等两轮。
      if (/API (401|402|403|404)|无效|余额|未配置|权限|not found|请先/.test(message)) break;
    }
  }
  if (!scenario) {
    const raw = String(lastError?.message || lastError || "未知错误");
    throw new Error(`AI 开局生成失败${attempts > 1 ? "（已重试）" : ""}：${raw}`);
  }
  scenario.generatedBy = "ai";
  scenario.bundleId = bundleId;
  scenario.sourceLibraryId = library.id;
  scenario.prompt = playerPrompt || prompt;
  scenario.timePoint = resolveScenarioTimePoint({ opening: scenario.opening || "", timePoint: scenario.timePoint || null, currentTime });
  scenario.worldbookTime = currentTime || null;
  scenario.schedule = Array.isArray(scenario.schedule) && scenario.schedule.length ? scenario.schedule : defaultScenarioSchedule();
  scenario.createdAt = new Date().toISOString();
  await saveScenario(scenario, library.id);
  return { ok: true, scenario, library, generatedBy: "ai", attempts };
}

async function handleCore(request, url) {
  const pathName = url.pathname;
  const method = request.method.toUpperCase();
  const snap = await loadSnapshots();

  // ---- 懒加载单张素材图片（由 SW 直接响应 <img>；这里给 JS fetch 兜底）----
  if (method === "GET" && pathName === "/api/offline-asset") {
    try {
      const dataUrl = await readAssetDataUrl(url.searchParams.get("pack") || "", url.searchParams.get("asset") || "", {
        target: url.searchParams.get("target") || "",
        variant: url.searchParams.get("variant") || ""
      });
      const match = String(dataUrl || "").match(/^data:([^;]+);base64,([\s\S]+)$/);
      if (!match) return new Response("not found", { status: 404, headers: { "Content-Type": "text/plain; charset=utf-8" } });
      const binary = atob(match[2].replace(/\s+/g, ""));
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
      return new Response(bytes, { status: 200, headers: { "Content-Type": match[1], "Cache-Control": "no-store" } });
    } catch (error) {
      return new Response("not found", { status: 404, headers: { "Content-Type": "text/plain; charset=utf-8" } });
    }
  }

  // ---- 内容：空白启动 / 本机导入的书架与书库 / 动态开局 ----
  if (method === "GET" && pathName === "/api/strict/bootstrap") return jsonResponse(await currentBootstrap());
  if (method === "GET" && pathName === "/api/libraries") return jsonResponse(await listLibraries());
  if (method === "POST" && pathName === "/api/libraries") {
    try { return jsonResponse(await createLibrary(await readBody(request)), 201); } catch (error) { return errorResponse(error.message, 400); }
  }
  if (method === "POST" && /^\/api\/libraries\/[^/]+\/add$/.test(pathName)) {
    try {
      const id = decodeURIComponent(pathName.slice("/api/libraries/".length, -"/add".length));
      return jsonResponse(await addBundleToLibrary(id, await readBody(request)));
    } catch (error) { return errorResponse(error.message, 400); }
  }
  if (method === "POST" && /^\/api\/libraries\/[^/]+\/activate$/.test(pathName)) {
    try {
      const id = decodeURIComponent(pathName.slice("/api/libraries/".length, -"/activate".length));
      return jsonResponse(await activateLibrary(id));
    } catch (error) { return errorResponse(error.message, 400); }
  }
  // 删除书架：先清理它名下书库的素材包与图鉴，再删书架与书库；旧存档保留但失效。
  if (method === "DELETE" && /^\/api\/libraries\/[^/]+$/.test(pathName)) {
    try {
      const id = decodeURIComponent(pathName.slice("/api/libraries/".length));
      const state = await readContentState();
      const library = state.libraries.find((item) => item.id === id);
      if (!library) throw new Error("书架不存在");
      if (state.libraries.length <= 1) throw new Error("至少保留一个书架；请先新建书架再删除。");
      const bundleIds = [...new Set((Array.isArray(library.bundleIds) ? library.bundleIds : []).map(String).filter(Boolean))];
      const cleaned = {};
      for (const bundleId of bundleIds) cleaned[bundleId] = await cleanupBundleAttachments(bundleId);
      const result = await deleteLibrary(id);
      return jsonResponse({ ...result, cleaned, savesKept: true });
    } catch (error) { return errorResponse(error.message, 400); }
  }
  if (method === "GET" && pathName === "/api/bundles") return jsonResponse(await listBundles());
  // 管理书库：重命名 / 简介（保留实体、世界书等全部内容）。
  if (method === "PATCH" && /^\/api\/bundles\/[^/]+$/.test(pathName)) {
    try {
      const id = decodeURIComponent(pathName.slice("/api/bundles/".length));
      return jsonResponse(await updateBundle(id, await readBody(request)));
    } catch (error) { return errorResponse(error.message, 400); }
  }
  // 删除书库：清理它的素材包与人物图鉴后删除书库并解除书架引用；旧存档保留但失效。
  if (method === "DELETE" && /^\/api\/bundles\/[^/]+$/.test(pathName)) {
    try {
      const id = decodeURIComponent(pathName.slice("/api/bundles/".length));
      const state = await readContentState();
      if (!state.bundles[id]) throw new Error("书库不存在");
      const cleaned = await cleanupBundleAttachments(id);
      const result = await deleteBundle(id);
      return jsonResponse({ ...result, cleaned, savesKept: true });
    } catch (error) { return errorResponse(error.message, 404); }
  }
  if (method === "GET" && pathName.startsWith("/api/bundles/")) {
    try { return jsonResponse(await getBundleDetail(decodeURIComponent(pathName.slice("/api/bundles/".length)))); }
    catch (error) { return jsonResponse({ ok: false, error: error.message }, 404); }
  }
  // ---- 约束审核历史（跨书库；读取各书库 manifest 的提取/人工审核记录） ----
  if (method === "GET" && pathName === "/api/import/constraint-reviews") {
    try { return jsonResponse(await getConstraintReviews()); }
    catch (error) { return jsonResponse({ ok: false, error: error.message, reviews: [] }); }
  }
  // ---- 前置处理导入（手机端转换/自洽/保存） ----
  if (method === "POST" && pathName === "/api/import/bundle/zip") {
    try {
      const buffer = await request.arrayBuffer();
      const name = String(url.searchParams.get("name") || "未命名书库").trim() || "未命名书库";
      return jsonResponse(await importBundleZip(buffer, name));
    } catch (error) { return errorResponse(error.message, 400); }
  }
  if (method === "POST" && pathName === "/api/import/bundle/preview") {
    try { return jsonResponse(await previewBundle(await readBody(request))); } catch (error) { return errorResponse(error.message, 400); }
  }
  if (method === "POST" && pathName === "/api/import/bundle/constraints") {
    try { return jsonResponse(await extractConstraints(await readBody(request))); } catch (error) { return errorResponse(error.message, 400); }
  }
  if (method === "POST" && pathName === "/api/import/bundle/consistency") {
    try { return jsonResponse(await bundleConsistency(await readBody(request))); } catch (error) { return errorResponse(error.message, 500); }
  }
  if (method === "POST" && pathName === "/api/import/bundle/relations/dimensions") {
    try { return jsonResponse(await bundleRelationDimensions(await readBody(request))); } catch (error) { return errorResponse(error.message, 500); }
  }
  if (method === "POST" && pathName === "/api/import/bundle/commit") {
    try { return jsonResponse(await commitBundle(await readBody(request))); } catch (error) { return errorResponse(error.message, 400); }
  }
  if (method === "GET" && pathName === "/api/assets") return jsonResponse(snap.assets || { ok: true, characters: [], worldbooks: [] });
  // ---- 素材库：上传/自动匹配/头像裁剪/保存/读取（本机 IndexedDB） ----
  if (method === "GET" && pathName === "/api/visual-assets") return jsonResponse(await listVisualPacks());
  if (method === "GET" && pathName === "/api/character-assets") return jsonResponse(await listCharacterAssets({ bundleId: url.searchParams.get("bundleId") || "" }));
  if (method === "GET" && pathName === "/api/asset-packs") return jsonResponse(await listAssetPacks({ libraryId: url.searchParams.get("libraryId") || "", bundleId: url.searchParams.get("bundleId") || "" }));
  if (method === "POST" && pathName === "/api/asset-packs") {
    try { return jsonResponse(await saveAssetPack(await readBody(request)), 201); } catch (error) { return errorResponse(error.message, 400); }
  }
  if (method === "POST" && pathName === "/api/asset-packs/delete") {
    try { return jsonResponse(await deleteAssetPack(await readBody(request))); } catch (error) { return errorResponse(error.message, 400); }
  }
  if (method === "POST" && pathName === "/api/visual-assets/preview") {
    try { return jsonResponse(await previewVisualAssets(await readBody(request))); } catch (error) { return errorResponse(error.message, 400); }
  }
  if (method === "POST" && pathName === "/api/character-assets/preview") {
    try { return jsonResponse(await previewCharacterAssets(await readBody(request))); } catch (error) { return errorResponse(error.message, 400); }
  }
  if (method === "POST" && pathName === "/api/visual-assets") {
    try {
      const body = await readBody(request);
      return jsonResponse(await saveAssetPack({ ...body, category: body.category || body.pack?.category || "environment" }), 201);
    } catch (error) { return errorResponse(error.message, 400); }
  }
  if (method === "POST" && pathName === "/api/character-assets") {
    try {
      const body = await readBody(request);
      const asset = body.asset || body;
      const pack = { id: "character-pack-" + Date.now().toString(36), name: asset.name || "人物包", bundleId: body.bundleId || asset.bundleId || "base", category: "character", characters: [asset] };
      return jsonResponse(await saveAssetPack({ pack, category: "character", bundleId: body.bundleId || asset.bundleId || "base", images: { [asset.id || asset.name]: { base: asset.visual?.base?.file || "", avatar: asset.visual?.avatar?.file || "" } } }), 201);
    } catch (error) { return errorResponse(error.message, 400); }
  }
  if (method === "GET" && pathName === "/api/lore") return jsonResponse(snap.lore || { ok: true, entries: [] });

  // ---- 模型提供商与设置 ----
  if (method === "GET" && pathName === "/api/models/providers") return jsonResponse(await publicProviders());
  if (method === "GET" && pathName === "/api/models/provider") return jsonResponse(await getActiveProviderPublic());
  if (method === "POST" && pathName === "/api/models/provider") {
    try { return jsonResponse(await saveProvider(await readBody(request))); } catch (error) { return errorResponse(error.message, 400); }
  }
  if (method === "DELETE" && pathName.startsWith("/api/models/provider/")) {
    try { return jsonResponse(await clearProviderKey(decodeURIComponent(pathName.slice("/api/models/provider/".length)))); } catch (error) { return errorResponse(error.message, 400); }
  }
  if (method === "POST" && pathName === "/api/models/catalog") {
    try { return jsonResponse(await listModels(await readBody(request))); } catch (error) { return errorResponse(error.message, 500); }
  }
  if (method === "GET" && pathName === "/api/models") {
    const provider = await getActiveProviderPublic();
    return jsonResponse({ ok: true, active: provider.provider?.provider || "custom", models: provider.provider?.model ? [provider.provider.model] : [] });
  }
  if (method === "POST" && pathName === "/api/offline/test-ai") {
    return jsonResponse(await testAiConnection());
  }
  if (method === "GET" && pathName === "/api/settings") {
    const settings = await readSettings();
    const provider = await getActiveProviderPublic();
    return jsonResponse({
      ok: true,
      settings: {
        intentProvider: provider.provider?.provider || settings.intentProvider,
        loreIds: Array.isArray(settings.loreIds) ? settings.loreIds : [],
        aiUsage: normalizeUsageSettings(settings.aiUsage),
        deploymentMode: "standalone"
      }
    });
  }
  if (method === "POST" && pathName === "/api/settings") {
    const body = await readBody(request);
    const patch = {};
    if (Array.isArray(body.loreIds)) patch.loreIds = body.loreIds.map(String).filter(Boolean).slice(0, 80);
    if (body.aiUsage !== undefined) {
      const parsed = parseUsageSettingsInput(body.aiUsage);
      if (!parsed.ok) return errorResponse(parsed.error || "用量设置无效", 400);
      patch.aiUsage = parsed.settings;
    }
    await writeSettings(patch);
    const provider = await getActiveProviderPublic();
    const settings = await readSettings();
    return jsonResponse({ ok: true, settings: { intentProvider: provider.provider?.provider || settings.intentProvider, loreIds: settings.loreIds || [], aiUsage: normalizeUsageSettings(settings.aiUsage), deploymentMode: "standalone" } });
  }

  // ---- 本机存档 ----
  if (method === "GET" && pathName === "/api/strict/saves") {
    await loadSeed();
    if (url.searchParams.get("all") === "1") {
      const keys = await listSaveKeys();
      const entries = [];
      for (const key of keys) {
        const record = await getSaveRecord(key);
        if (record) entries.push(saveEntryFromRecord(key, record));
      }
      entries.sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
      return jsonResponse({ ok: true, entries });
    }
    const key = String(url.searchParams.get("key") || "");
    const record = key ? await getSaveRecord(key) : null;
    return jsonResponse({ ok: true, saves: Array.isArray(record?.saves) ? record.saves : [], tree: record?.tree || null, updatedAt: record?.updatedAt || null });
  }
  if (method === "POST" && pathName === "/api/strict/saves") {
    const body = await readBody(request);
    const key = String(body.key || "").trim();
    if (!key) return errorResponse("save key is required", 400);
    const updatedAt = new Date().toISOString();
    const saves = Array.isArray(body.saves) ? body.saves : [];
    const tree = body.tree && typeof body.tree === "object" ? body.tree : null;
    await putSaveRecord(key, { saves: saves.slice(-30), tree, updatedAt });
    return jsonResponse({ ok: true, merged: false, updatedAt, saves: saves.slice(-30), tree, mapping: {} });
  }
  if (method === "DELETE" && pathName === "/api/strict/saves") {
    const key = String(url.searchParams.get("key") || "");
    if (!key) return errorResponse("save key is required", 400);
    await deleteSaveRecord(key);
    return jsonResponse({ ok: true });
  }

  // ---- 人物图鉴 ----
  if (method === "GET" && pathName === "/api/character-codex") {
    return jsonResponse(await getCodex({ bundleId: url.searchParams.get("bundleId") || "", actorId: url.searchParams.get("actorId") || "" }, { ...snap, bootstrap: await currentBootstrap() }));
  }
  if (method === "POST" && pathName === "/api/character-codex/encounter") {
    try { return jsonResponse(await encounterCodex(await readBody(request), { ...snap, bootstrap: await currentBootstrap() })); } catch (error) { return errorResponse(error.message, 400); }
  }

  // ---- 音乐（内置曲目；自定义曲目离线版不支持） ----
  if (method === "GET" && pathName === "/api/music") {
    if (!memoryMusic.seeded) {
      memoryMusic.seeded = true;
      memoryMusic.tracks = Array.isArray(snap.music?.tracks) ? snap.music.tracks : [];
      memoryMusic.bindings = snap.music?.bindings && typeof snap.music.bindings === "object" ? snap.music.bindings : {};
    }
    return jsonResponse({ ok: true, tracks: memoryMusic.tracks, bindings: memoryMusic.bindings });
  }
  if (method === "POST" && pathName === "/api/music/bindings") {
    const body = await readBody(request);
    memoryMusic.bindings = body.bindings && typeof body.bindings === "object" ? body.bindings : {};
    return jsonResponse({ ok: true, bindings: memoryMusic.bindings });
  }

  // ---- 核心 AI：裁决 / 叙述 / 审计 / 阅读器 ----
  if (method === "POST" && pathName === "/api/action/judge") {
    try {
      const body = await readBody(request);
      return jsonResponse(await judgeAction(body, await currentBootstrap()));
    } catch (error) { return errorResponse(error.message, 400); }
  }
  if (method === "POST" && pathName === "/api/strict/narrate") {
    try { return jsonResponse(await narrate(await readBody(request), await currentBootstrap())); }
    catch (error) { return jsonResponse({ ok: true, text: "", generatedBy: "fallback", error: error.message }); }
  }
  if (method === "POST" && pathName === "/api/strict/narrate/audit") {
    try { return jsonResponse(await auditNarration(await readBody(request))); }
    catch (error) { return jsonResponse({ ok: true, audit: { ok: true, unsupported: [] }, error: error.message }); }
  }
  if (method === "POST" && pathName === "/api/reader/segment") {
    try { return jsonResponse(await segmentReader(await readBody(request))); }
    catch (error) { return errorResponse(error.message, 500); }
  }

  // ---- 终端 / 供货商 / 约定 / 角色意图 / 商店 ----
  if (method === "POST" && pathName === "/api/terminal/chat") {
    try { return jsonResponse(await terminalChat(await readBody(request))); } catch (error) { return jsonResponse({ ok: false, error: error.message }); }
  }
  if (method === "POST" && pathName === "/api/terminal/friend-review") {
    try { return jsonResponse(await friendReview(await readBody(request))); } catch (error) { return jsonResponse({ ok: true, approved: true, reply: "通过。", generatedBy: "fallback", error: error.message }); }
  }
  if (method === "POST" && pathName === "/api/terminal/supplier/offer") {
    try { return jsonResponse(await supplierOffer(await readBody(request))); } catch (error) { return jsonResponse({ ok: false, error: error.message }); }
  }
  if (method === "POST" && pathName === "/api/commitment/evaluate") {
    try { return jsonResponse(await evaluateCommitment(await readBody(request))); } catch (error) { return jsonResponse({ ok: false, error: error.message }); }
  }
  if (method === "POST" && pathName === "/api/actor/intents") {
    try { return jsonResponse(await actorIntents(await readBody(request))); } catch (error) { return jsonResponse({ ok: false, error: error.message }); }
  }
  if (method === "POST" && pathName === "/api/strict/shop/browse") {
    try { return jsonResponse(await shopBrowse(await readBody(request), await currentBootstrap())); } catch (error) { return jsonResponse({ ok: false, error: error.message }); }
  }
  if (method === "POST" && pathName === "/api/strict/shop/quote") {
    try { return jsonResponse(await shopQuote(await readBody(request), await currentBootstrap())); } catch (error) { return errorResponse(error.message, 400); }
  }
  if (method === "POST" && pathName === "/api/strict/shop/commit") {
    try {
      const body = await readBody(request);
      const actor = body.actor || {};
      const venue = normalizeVenue(body.venue || {});
      const proposal = normalizeShopProposal(body.proposal || {});
      return jsonResponse(applyShopProposal(actor, venue, proposal));
    } catch (error) { return errorResponse(error.message, 400); }
  }

  // ---- 开局场景生成 ----
  if (method === "POST" && pathName === "/api/strict/scenario/generate") {
    try { return jsonResponse(await generateScenario(await readBody(request))); } catch (error) { return errorResponse(error.message, 400); }
  }

  // 演绎模式：玩家脚本 → AI 扩写成片（独立于 RPG 的世界书/存档/判定/终端链路）。
  if (method === "POST" && pathName === "/api/perform/expand") {
    try { return jsonResponse(await expandPerformScene(await readBody(request))); } catch (error) { return errorResponse(error.message, 400); }
  }

  return null;
}

export async function handleOfflineApi(request, url) {
  const pathName = url.pathname;
  const method = request.method.toUpperCase();
  try {
    const handled = await handleCore(request, url);
    if (handled) return handled;
  } catch (error) {
    return jsonResponse({ ok: false, error: "独立版接口异常：" + (error?.message || error) }, 500);
  }
  if (pathName === "/api/health") return jsonResponse({ ok: true, mode: "standalone", ai: "direct-cloud" });
  if (pathName.startsWith("/api/worldbook-manager") || pathName.startsWith("/api/music/upload") || pathName.startsWith("/api/music/tracks") || pathName.startsWith("/api/bundles/") || pathName.startsWith("/api/character-assets/") || pathName.startsWith("/api/visual-assets/")) {
    return errorResponse("该管理编辑接口在手机测试版不提供；书库请在前置处理导入，素材请在前置处理步骤 04 上传。", 501);
  }
  return jsonResponse({ ok: false, error: `独立手机版暂不支持该接口：${method} ${pathName}`, unsupported: true }, 404);
}
