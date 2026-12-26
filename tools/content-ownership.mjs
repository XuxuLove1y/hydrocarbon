// 内容归属与清理：书架 → 书库 → 素材包（人物包/场景包/物品包）。
// 统一规则（2026-12-21）：
// - 一个书库只属于一个书架（加入新书架会从旧书架移出并迁移素材目录）；
// - 素材包/人物图鉴/人物立绘/场景图等都必须归属于一个仍存在且已加入书架的“书库”；基础场景包（base）为全局例外；
// - 删除书库：级联删除它的素材包、人物素材、场景素材、图鉴；从书架移除；书架场景若引用则清空；旧存档保留但失效；
// - 删除书架：级联删除它名下的书库（以及这些书库的全部素材/图鉴/场景），至少保留一个书架；当前书架被删时自动切换；
// - 失效/孤儿素材会被清理或过滤，避免“幽灵书库”在素材匹配、人物素材等入口继续出现。
import { mkdir, readFile, readdir, rename, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";

const text = (value) => String(value ?? "").trim();
const isBase = (bundleId) => {
  const id = text(bundleId);
  return !id || id === "base";
};

async function exists(target) {
  try { await stat(target); return true; } catch (_) { return false; }
}

async function readJson(file, fallback = null) {
  try { return JSON.parse(await readFile(file, "utf8")); } catch (_) { return fallback; }
}

export function bundleOwnerMap(libraries = []) {
  const map = new Map();
  for (const library of Array.isArray(libraries) ? libraries : []) {
    for (const bundleId of Array.isArray(library?.bundleIds) ? library.bundleIds : []) {
      const id = text(bundleId);
      if (id && !map.has(id)) map.set(id, library);
    }
  }
  return map;
}

// 校验“素材写入到哪个书架下的哪个书库”：必须以真实归属为准，拒绝未加入书架/已删除的书库（base 例外）。
// 返回 { ok, base, bundleId, libraryId, owner } 或抛出中文错误。
export function resolveBundleStorage({ libraries = [], bundleId = "", libraryId = "" } = {}) {
  const id = text(bundleId);
  const requestedLib = text(libraryId);
  if (isBase(id)) return { ok: true, base: true, bundleId: "base", libraryId: requestedLib || "base", owner: null };
  const owner = (Array.isArray(libraries) ? libraries : []).find((library) => (Array.isArray(library?.bundleIds) ? library.bundleIds : []).includes(id));
  if (!owner) throw new Error("书库尚未加入书架或已不存在；请先在步骤 03 把书库加入书架");
  if (requestedLib && requestedLib !== owner.id) {
    // 旧前端/旧链接可能带着过期书架 id：以真实归属为准，避免素材落到已删除书架下变成幽灵。
  }
  return { ok: true, base: false, bundleId: id, libraryId: owner.id, owner };
}

export function planBundleRemoval({ bundleId = "", libraries = [] } = {}) {
  const id = text(bundleId);
  if (!id) throw new Error("bundleId is required");
  const updatedLibraries = [];
  const removedFrom = [];
  const scenarioCleared = [];
  for (const library of Array.isArray(libraries) ? libraries : []) {
    const bundles = Array.isArray(library.bundleIds) ? library.bundleIds : [];
    if (!bundles.includes(id)) { updatedLibraries.push(library); continue; }
    const next = { ...library, bundleIds: bundles.filter((item) => item !== id) };
    removedFrom.push(library.id);
    if (next.scenario?.bundleId === id) { delete next.scenario; scenarioCleared.push(library.id); }
    updatedLibraries.push(next);
  }
  return { bundleId: id, updatedLibraries, removedFrom, scenarioCleared };
}

// 删除书架：级联删除它自己的书库（被其他书架共享的旧数据只解除归属，不删内容）；至少保留一个书架；当前书架被删时切换。
export function planLibraryCascade({ libraries = [], active = "", id = "", bundleIds = undefined } = {}) {
  const list = (Array.isArray(libraries) ? libraries : []).filter((item) => item && text(item.id));
  const targetId = text(id);
  const target = list.find((item) => text(item.id) === targetId);
  if (!target) throw new Error("书架不存在");
  if (list.length <= 1) throw new Error("至少保留一个书架；请先新建书架再删除。");
  const owned = (Array.isArray(bundleIds) ? bundleIds : (Array.isArray(target.bundleIds) ? target.bundleIds : [])).map(text).filter(Boolean);
  const otherLibraries = list.filter((item) => item.id !== targetId);
  const shared = owned.filter((bundleId) => otherLibraries.some((library) => (Array.isArray(library.bundleIds) ? library.bundleIds : []).includes(bundleId)));
  const cascadeBundles = owned.filter((bundleId) => !shared.includes(bundleId));
  const remaining = otherLibraries.map((library) => {
    const bundles = Array.isArray(library.bundleIds) ? library.bundleIds : [];
    const nextBundles = bundles.filter((bundleId) => !cascadeBundles.includes(bundleId));
    if (nextBundles.length === bundles.length) return library;
    const next = { ...library, bundleIds: nextBundles };
    if (next.scenario?.bundleId && cascadeBundles.includes(next.scenario.bundleId)) delete next.scenario;
    return next;
  });
  const activeId = text(active);
  const nextActive = remaining.some((item) => text(item.id) === activeId) ? activeId : text(remaining[0]?.id);
  return {
    deleted: target,
    cascadeBundles,
    sharedBundles: shared,
    removedFromLibraries: [targetId],
    remaining,
    active: nextActive,
    activeChanged: nextActive !== activeId,
    previousActive: activeId
  };
}

// 级联删除一个书库的全部附属内容（素材包、人物素材、场景素材、图鉴、书库本体）。
// 不删除：基础场景包（bundleId 为空/base、id=scene-package）、旧存档（由调用方保留并标记失效）、旧版散装世界书/人物卡。
export async function cleanupBundleArtifacts({ bundleId = "", roots = {} } = {}) {
  const id = text(bundleId);
  if (!id || isBase(id)) throw new Error("invalid bundle id for cleanup");
  const result = { bundleId: id, bundle: false, codex: false, assetPacks: 0, visualAssets: 0, characterAssets: 0 };
  const {
    bundlesDir, codexDir, assetPacksDir, assetPackFilesDir, visualAssetsDir, visualFilesDir, characterAssetsDir, characterFilesDir
  } = roots;

  // 1) 素材包（规范层级 asset-packs/<lib>/<bundleId>/... 与文件目录）
  for (const root of [assetPacksDir, assetPackFilesDir]) {
    if (!root) continue;
    let libs = [];
    try { libs = (await readdir(root, { withFileTypes: true })).filter((entry) => entry.isDirectory()).map((entry) => entry.name); } catch (_) { continue; }
    for (const lib of libs) {
      const target = path.join(root, lib, id);
      if (await exists(target)) { await rm(target, { recursive: true, force: true }); result.assetPacks += 1; }
    }
  }

  // 2) 旧版/单张人物素材（character-assets manifest + files）
  if (characterAssetsDir) {
    let files = [];
    try { files = (await readdir(characterAssetsDir)).filter((name) => name.endsWith(".json")); } catch (_) {}
    for (const file of files) {
      const manifest = await readJson(path.join(characterAssetsDir, file), null);
      if (!manifest?.id || text(manifest.bundleId) !== id) continue;
      await rm(path.join(characterAssetsDir, file), { force: true });
      if (characterFilesDir) await rm(path.join(characterFilesDir, String(manifest.id)), { recursive: true, force: true });
      result.characterAssets += 1;
    }
  }

  // 3) 旧版/单包场景/物品素材（visual-assets manifest + files）
  if (visualAssetsDir) {
    let files = [];
    try { files = (await readdir(visualAssetsDir)).filter((name) => name.endsWith(".json")); } catch (_) {}
    for (const file of files) {
      const manifest = await readJson(path.join(visualAssetsDir, file), null);
      if (!manifest?.id || text(manifest.bundleId) !== id) continue;
      await rm(path.join(visualAssetsDir, file), { force: true });
      if (visualFilesDir) await rm(path.join(visualFilesDir, String(manifest.id)), { recursive: true, force: true });
      result.visualAssets += 1;
    }
  }

  // 4) 图鉴 + 书库本体
  if (codexDir && await exists(path.join(codexDir, id + ".json"))) {
    await rm(path.join(codexDir, id + ".json"), { force: true });
    result.codex = true;
  }
  if (bundlesDir && await exists(path.join(bundlesDir, id))) {
    await rm(path.join(bundlesDir, id), { recursive: true, force: true });
    result.bundle = true;
  }
  return result;
}

// 把书库从一个书架迁移到另一个书架时，迁移素材包目录并更新素材上的 libraryId（保证“书架 → 书库 → 素材包”路径一致）。
export async function rehomeBundleArtifacts({ bundleId = "", fromLibraryId = "", toLibraryId = "", roots = {} } = {}) {
  const id = text(bundleId);
  const from = text(fromLibraryId);
  const to = text(toLibraryId);
  const result = { movedAssetPacks: 0, updatedVisualAssets: 0, updatedCharacterAssets: 0 };
  if (!id || !from || !to || from === to || isBase(id)) return result;
  const { assetPacksDir, assetPackFilesDir, visualAssetsDir, visualFilesDir, characterAssetsDir, characterFilesDir } = roots;
  for (const root of [assetPacksDir, assetPackFilesDir]) {
    if (!root) continue;
    const sourceDir = path.join(root, from, id);
    if (!(await exists(sourceDir))) continue;
    const destDir = path.join(root, to, id);
    await rm(destDir, { recursive: true, force: true });
    await mkdir(path.dirname(destDir), { recursive: true });
    await rename(sourceDir, destDir);
    result.movedAssetPacks += 1;
  }
  for (const [dir, filesDir, key] of [[visualAssetsDir, visualFilesDir, "updatedVisualAssets"], [characterAssetsDir, characterFilesDir, "updatedCharacterAssets"]]) {
    if (!dir) continue;
    let files = [];
    try { files = (await readdir(dir)).filter((name) => name.endsWith(".json")); } catch (_) { continue; }
    for (const file of files) {
      const manifest = await readJson(path.join(dir, file), null);
      if (!manifest?.id || text(manifest.bundleId) !== id || text(manifest.libraryId) !== from) continue;
      manifest.libraryId = to;
      await writeFile(path.join(dir, file), JSON.stringify(manifest, null, 2) + "\n", "utf8");
      result[key] += 1;
      // 独立素材目录里的相对路径不依赖 libraryId；无需移动文件。
      void filesDir;
    }
  }
  return result;
}

// 清理孤儿/失效素材：书库不存在、或素材挂在了不属于它的书架下、或书库未加入任何书架（base 基础包例外）。
// 返回移除统计；用于服务启动与删除后兜底，避免历史幽灵素材继续出现在素材匹配/人物素材中。
export async function pruneOrphanArtifacts({ roots = {}, bundles = [], libraries = [] } = {}) {
  const existing = new Set((Array.isArray(bundles) ? bundles : []).map((item) => text(typeof item === "string" ? item : item?.id)).filter(Boolean));
  const owners = bundleOwnerMap(libraries);
  const result = { assetPacks: 0, visualAssets: 0, characterAssets: 0, emptyDirs: 0 };
  const {
    assetPacksDir, assetPackFilesDir, visualAssetsDir, visualFilesDir, characterAssetsDir, characterFilesDir
  } = roots;

  // 1) 素材包目录：<lib>/<bundle>/...；仅保留 bundle 存在且 owner===lib 的目录。
  for (const root of [assetPacksDir, assetPackFilesDir]) {
    if (!root) continue;
    let libs = [];
    try { libs = (await readdir(root, { withFileTypes: true })).filter((entry) => entry.isDirectory()).map((entry) => entry.name); } catch (_) { continue; }
    for (const lib of libs) {
      let bundleDirs = [];
      try { bundleDirs = (await readdir(path.join(root, lib), { withFileTypes: true })).filter((entry) => entry.isDirectory()).map((entry) => entry.name); } catch (_) { continue; }
      for (const bundle of bundleDirs) {
        const owner = owners.get(bundle);
        if (existing.has(bundle) && owner && owner.id === lib) continue;
        await rm(path.join(root, lib, bundle), { recursive: true, force: true });
        result.assetPacks += 1;
      }
      // 清理空的书架目录
      try {
        if (!(await readdir(path.join(root, lib))).length) { await rm(path.join(root, lib), { recursive: true, force: true }); result.emptyDirs += 1; }
      } catch (_) {}
    }
  }

  // 2) 单包场景/物品素材（visual-assets）：非 base 且 bundle 不存在/未加入书架/归属书架不一致 → 移除。
  if (visualAssetsDir) {
    let files = [];
    try { files = (await readdir(visualAssetsDir)).filter((name) => name.endsWith(".json")); } catch (_) {}
    for (const file of files) {
      const manifest = await readJson(path.join(visualAssetsDir, file), null);
      if (!manifest?.id) continue;
      const bundleId = text(manifest.bundleId);
      if (isBase(bundleId)) continue; // 基础场景包/全局素材
      const owner = owners.get(bundleId);
      const libId = text(manifest.libraryId);
      if (existing.has(bundleId) && owner && (!libId || libId === owner.id)) continue;
      await rm(path.join(visualAssetsDir, file), { force: true });
      if (visualFilesDir) await rm(path.join(visualFilesDir, String(manifest.id)), { recursive: true, force: true });
      result.visualAssets += 1;
    }
  }

  // 3) 旧版单张人物素材：有 bundleId 且失效 → 移除；无 bundleId 的旧版散装保留（不参与素材匹配）。
  if (characterAssetsDir) {
    let files = [];
    try { files = (await readdir(characterAssetsDir)).filter((name) => name.endsWith(".json")); } catch (_) {}
    for (const file of files) {
      const manifest = await readJson(path.join(characterAssetsDir, file), null);
      if (!manifest?.id) continue;
      const bundleId = text(manifest.bundleId);
      if (isBase(bundleId)) continue;
      const owner = owners.get(bundleId);
      const libId = text(manifest.libraryId);
      if (existing.has(bundleId) && owner && (!libId || libId === owner.id)) continue;
      await rm(path.join(characterAssetsDir, file), { force: true });
      if (characterFilesDir) await rm(path.join(characterFilesDir, String(manifest.id)), { recursive: true, force: true });
      result.characterAssets += 1;
    }
  }
  return result;
}
