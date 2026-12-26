// 烃 / 移动版 v2 构建（独立横屏 PWA）：新 UI + 复用离线引擎 + 默认素材包 + 图片懒加载。
// 用法：node tools/build-mobile-next.mjs
// 输出：dist/hydrocarbon-mobile-next/（本地 HTTPS 真机测试通过后再封包上传）。
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { cp, mkdir, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const OUT = path.join(ROOT, "dist", "hydrocarbon-mobile-next");
const BASE = process.env.MOBILE_BUILD_BASE || "http://127.0.0.1:8787";
const BUILD_ID = "n" + new Date().toISOString().replace(/[-:TZ.]/g, "").slice(0, 12);
const PYTHON = process.env.PYTHON || (process.platform === "win32" ? "python" : "python3");
const FFMPEG = process.env.FFMPEG_PATH || [
  path.join(ROOT, "tmp", "buildtools", "node_modules", "@ffmpeg-installer", "win32-x64", "ffmpeg.exe"),
  path.join(ROOT, "tmp", "buildtools", "node_modules", "ffmpeg-static", "ffmpeg.exe")
].find((candidate) => existsSync(candidate)) || "";
const log = (...args) => console.log("[mobile-next]", ...args);

async function walk(dir, base = dir, rows = []) {
  let entries = [];
  try { entries = await readdir(dir, { withFileTypes: true }); } catch (_) { return rows; }
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) await walk(full, base, rows);
    else rows.push({ full, rel: path.relative(base, full).replace(/\\/g, "/") });
  }
  return rows;
}
async function copyTree(src, dest, { skip = () => false } = {}) {
  const rows = await walk(src);
  for (const row of rows) {
    if (skip(row.rel)) continue;
    const target = path.join(dest, row.rel);
    await mkdir(path.dirname(target), { recursive: true });
    await cp(row.full, target);
  }
}
async function fetchJson(pathname) {
  const response = await fetch(BASE + pathname);
  if (!response.ok) throw new Error(`GET ${pathname} -> ${response.status}`);
  return response.json();
}
function collectUrls(value, bag) {
  if (typeof value === "string") {
    const matches = value.match(/\/assets\/custom\/(?:visual-assets|asset-packs|character-assets)\/[^\s"'<>)]+/g);
    if (matches) for (const match of matches) bag.add(match.replace(/[),.;]+$/, ""));
    return;
  }
  if (Array.isArray(value)) { for (const item of value) collectUrls(item, bag); return; }
  if (value && typeof value === "object") { for (const item of Object.values(value)) collectUrls(item, bag); }
}
function resolveCustomFile(url) {
  const clean = String(url).split(/[?#]/)[0];
  let rel = clean.replace(/^\/assets\/custom\//, "");
  try { rel = decodeURIComponent(rel); } catch (_) {}
  return { rel, file: path.join(ROOT, "assets", "custom", rel) };
}

async function main() {
  log("build", BUILD_ID, "source", BASE);
  await rm(OUT, { recursive: true, force: true });
  await mkdir(OUT, { recursive: true });

  // ---------- 1) 新移动端 UI + 导入工作台 + 引擎 + 视觉资产 ----------
  log("copy mobile app + engine + importers ...");
  await copyTree(path.join(ROOT, "apps", "mobile"), OUT);
  await copyTree(path.join(ROOT, "apps", "importer"), path.join(OUT, "apps", "importer"), { skip: (rel) => rel.endsWith(".png") });
  await cp(path.join(ROOT, "apps", "mobile", "importer-shim.js"), path.join(OUT, "apps", "importer", "offline-shim.js"));
  await mkdir(path.join(OUT, "apps", "web", "offline"), { recursive: true });
  await cp(path.join(ROOT, "apps", "mobile", "importer-shim.js"), path.join(OUT, "apps", "web", "offline", "offline-shim.js"));
  await copyTree(path.join(ROOT, "packages"), path.join(OUT, "packages"), { skip: (rel) => rel.includes("node_modules/") || rel.endsWith(".test.mjs") });
  const engineFiles = [
    "offline-api.js", "offline-assets.js", "offline-ai.js", "offline-codex.js", "offline-content.js",
    "offline-interpreter.js", "offline-narration.js", "offline-store.js", "offline-terminal.js", "offline-util.js", "offline-zip.js", "avatar-crop.js"
  ];
  for (const name of engineFiles) {
    await mkdir(path.join(OUT, "apps", "web", "offline"), { recursive: true });
    await cp(path.join(ROOT, "apps", "web", "offline", name), path.join(OUT, "apps", "web", "offline", name));
  }
  for (const name of ["visual-assets.js", "visual-style.js", "item-icon-match.js", "scene-choice.js", "scene-effects.js", "scene-effects.css", "avatar-directory.js", "stage-fallback.js", "scene-temperature.js", "custom-events.js", "sound-effects.js", "terminal-storage.js", "mobile-ui.js", "terminal-demo.js", "terminal-demo.css", "scrollbars.css", "character-codex-client.js"]) {
    await mkdir(path.join(OUT, "apps", "web", "features"), { recursive: true });
    await cp(path.join(ROOT, "apps", "web", "features", name), path.join(OUT, "apps", "web", "features", name));
  }
  await cp(path.join(ROOT, "apps", "web", "terminal-demo.html"), path.join(OUT, "apps", "web", "terminal-demo.html"));
  // 首包瘦身：桌面端参考图 / 未用字体 / 512px 原图不随移动端下载。
  // fonts: 只保留 Inter-Latin（中文用系统字体，NotoSansSC-VF 5.4MB 不下发）；
  // terminal-hud: 只留 terminal-demo 运行所需的 shell / 分类图标 / 切片；
  // game-hud: 只留 visual-assets 的 fallback SVG；item-icons: 512 PNG -> 256 WebP 并改写 manifest。
  await copyTree(path.join(ROOT, "apps", "web", "assets", "fonts"), path.join(OUT, "apps", "web", "assets", "fonts"), { skip: (rel) => rel.includes("NotoSansSC") });
  await copyTree(path.join(ROOT, "apps", "web", "assets", "stage-fallbacks"), path.join(OUT, "apps", "web", "assets", "stage-fallbacks"));
  await copyTree(path.join(ROOT, "apps", "web", "assets", "action-ui"), path.join(OUT, "apps", "web", "assets", "action-ui"));
  for (const sub of ["category_icons_512", "hud_slices"]) {
    await copyTree(path.join(ROOT, "apps", "web", "assets", "terminal-hud-v1", sub), path.join(OUT, "apps", "web", "assets", "terminal-hud-v1", sub));
  }
  await cp(path.join(ROOT, "apps", "web", "assets", "terminal-hud-v1", "terminal_hud_shell_v1.png"), path.join(OUT, "apps", "web", "assets", "terminal-hud-v1", "terminal_hud_shell_v1.png"));
  await mkdir(path.join(OUT, "apps", "web", "assets", "avatars"), { recursive: true });
  await cp(path.join(ROOT, "apps", "web", "assets", "avatars", "silhouette-generic.svg"), path.join(OUT, "apps", "web", "assets", "avatars", "silhouette-generic.svg"));
  await mkdir(path.join(OUT, "apps", "web", "assets", "game-hud-v2", "hud_slices", "game_hud_cards_v2"), { recursive: true });
  await cp(path.join(ROOT, "apps", "web", "assets", "game-hud-v2", "hud_slices", "game_hud_cards_v2", "world_item_fallback.svg"), path.join(OUT, "apps", "web", "assets", "game-hud-v2", "hud_slices", "game_hud_cards_v2", "world_item_fallback.svg"));
  {
    const iconsSrc = path.join(ROOT, "apps", "web", "assets", "item-icons");
    const iconsOut = path.join(OUT, "apps", "web", "assets", "item-icons");
    await mkdir(iconsOut, { recursive: true });
    const iconManifest = JSON.parse(await readFile(path.join(iconsSrc, "manifest.json"), "utf8"));
    const iconItems = [];
    for (const item of iconManifest.items || []) {
      if (!item?.file) continue;
      const src = path.join(iconsSrc, item.file);
      if (!existsSync(src)) continue;
      const destName = item.file.replace(/\.png$/i, ".webp");
      iconItems.push({ src, dest: path.join(iconsOut, destName), maxWidth: 256, maxHeight: 256, quality: 82 });
      item.file = destName;
    }
    const iconsManifestPath = path.join(OUT, ".tmp-item-icons-manifest.json");
    const iconsSummaryPath = path.join(OUT, ".tmp-item-icons-summary.json");
    await writeFile(iconsManifestPath, JSON.stringify({ items: iconItems }), "utf8");
    const iconRes = spawnSync(PYTHON, [path.join(ROOT, "tools", "mobile-media.py"), iconsManifestPath, iconsSummaryPath], { encoding: "utf8" });
    if (iconRes.status !== 0) throw new Error("物品图标 WebP 转换失败：" + String(iconRes.stderr || iconRes.stdout || "").slice(0, 300));
    await writeFile(path.join(iconsOut, "manifest.json"), JSON.stringify(iconManifest, null, 2), "utf8");
    await rm(iconsManifestPath, { force: true });
    await rm(iconsSummaryPath, { force: true });
    log("item icons optimized:", iconItems.length, "-> webp@256");
  }

  // ---------- 2) 空白内容 + 默认基础素材包（非书库数据） ----------
  const [visualAssetsRaw, assetPacksRaw] = await Promise.all([
    fetchJson("/api/visual-assets").catch(() => ({ ok: true, packs: [] })),
    fetchJson("/api/asset-packs").catch(() => ({ ok: true, packs: [] }))
  ]);
  // 构建依赖本机后端 8787 提供默认场景包/基础立绘包/物品包；如果 8787 没起，旧逻辑会静默构建出缺 56 张场景预览的残缺包。
  // 这里直接硬失败，并给出可执行的修复提示，避免把缺资源的版本发到公网。
  if (!visualAssetsRaw?.ok || !Array.isArray(visualAssetsRaw.packs) || !visualAssetsRaw.packs.length) {
    throw new Error("构建需要本机后端 8787 提供默认素材包（/api/visual-assets 为空或不可达）；请先运行 node tools/server.mjs，再重新构建。");
  }
  if (!assetPacksRaw?.ok || !Array.isArray(assetPacksRaw.packs) || !assetPacksRaw.packs.length || !assetPacksRaw.packs.some((pack) => pack?.category === "character")) {
    throw new Error("构建需要本机后端 8787 提供默认角色素材包（/api/asset-packs 为空或不可达）；请先运行 node tools/server.mjs，再重新构建。");
  }
  const visualAssets = { ok: true, packs: (visualAssetsRaw.packs || []).filter((pack) => pack && (pack.isDefault || pack.isBase || pack.id === "scene-package")) };
  const assetPacks = { ok: true, packs: (assetPacksRaw.packs || []).filter((pack) => pack && pack.isBase) };
  const characterAssets = { ok: true, assets: (assetPacks.packs.find((pack) => pack.category === "character")?.characters) || [] };
  let defaults = { activeProvider: "custom", providerDefaults: {}, aiUsage: null, loreIds: [] };
  try {
    const cfg = JSON.parse(await readFile(path.join(ROOT, "config.local.json"), "utf8"));
    const secrets = JSON.parse(await readFile(path.join(ROOT, "secrets.local.json"), "utf8"));
    defaults = {
      activeProvider: cfg.intentProvider || secrets.activeProvider || "custom",
      providerDefaults: Object.fromEntries(Object.entries(secrets.providers || {}).map(([id, item]) => [id, { baseUrl: item.baseUrl || "", model: item.model || "" }])),
      aiUsage: cfg.aiUsage || null,
      loreIds: Array.isArray(cfg.loreIds) ? cfg.loreIds : []
    };
  } catch (error) { log("warn: could not read local provider defaults:", error.message); }

  // ---------- 3) 压缩默认场景包（与旧手机版一致：PNG -> WebP） ----------
  const urlBag = new Set();
  for (const value of [visualAssets, assetPacks, characterAssets]) collectUrls(value, urlBag);
  const mediaItems = new Map();
  for (const url of urlBag) {
    const { rel, file } = resolveCustomFile(url);
    if (mediaItems.has(rel)) continue;
    if (!existsSync(file)) { log("warn: missing custom asset", rel); continue; }
    if (![".png", ".jpg", ".jpeg", ".webp", ".avif"].includes(path.extname(rel).toLowerCase())) continue;
    const isScene = rel.startsWith("visual-assets/");
    const destRel = (isScene ? "scenes/" : "portraits/") + rel.replace(/\.[^.]+$/, ".webp");
    mediaItems.set(rel, {
      src: file,
      dest: path.join(OUT, "apps", "web", "offline", "content", destRel),
      maxWidth: isScene ? (rel.includes("/previews/") ? 720 : 1400) : 0,
      maxHeight: isScene ? 0 : 900,
      quality: isScene ? (rel.includes("/previews/") ? 68 : 74) : 78,
      url: "/apps/web/offline/content/" + destRel,
      rel
    });
  }
  if (mediaItems.size) {
    await mkdir(path.join(ROOT, "tmp"), { recursive: true });
    const manifestPath = path.join(ROOT, "tmp", "mobile-next-media.json");
    const summaryPath = path.join(ROOT, "tmp", "mobile-next-media-summary.json");
    await writeFile(manifestPath, JSON.stringify({ items: [...mediaItems.values()].map(({ src, dest, maxWidth, maxHeight, quality }) => ({ src, dest, maxWidth, maxHeight, quality })) }, null, 2), "utf8");
    const result = spawnSync(PYTHON, [path.join(ROOT, "tools", "mobile-media.py"), manifestPath, summaryPath], { encoding: "utf8" });
    log((result.stdout || result.stderr || "").trim().slice(0, 300));
    if (result.status !== 0) {
      log("warn: media compression failed; copying originals");
      for (const item of mediaItems.values()) {
        await mkdir(path.dirname(item.dest), { recursive: true });
        const fallback = item.dest.replace(/\.webp$/, path.extname(item.src));
        await cp(item.src, fallback);
        item.url = item.url.replace(/\.webp$/, path.extname(item.src));
      }
    }
  }
  const urlToOffline = new Map();
  for (const item of mediaItems.values()) urlToOffline.set(item.rel, item.url);
  const relativeLookup = (url) => {
    const { rel } = resolveCustomFile(url);
    if (urlToOffline.has(rel)) return urlToOffline.get(rel);
    const withExt = [...mediaItems.keys()].find((key) => key.replace(/\.[^.]+$/, "") === rel.replace(/\.[^.]+$/, ""));
    return withExt ? urlToOffline.get(withExt) : null;
  };
  function rewriteValue(value) {
    if (typeof value === "string") {
      if (/\/assets\/custom\/(?:visual-assets|asset-packs|character-assets)\//.test(value)) {
        return value.replace(/\/assets\/custom\/(?:visual-assets|asset-packs|character-assets)\/[^\s"'<>)]+/g, (match) => {
          const mapped = relativeLookup(match.replace(/[),.;]+$/, ""));
          return mapped || match;
        });
      }
      return value;
    }
    if (Array.isArray(value)) return value.map(rewriteValue);
    if (value && typeof value === "object") {
      const out = {};
      for (const [key, item] of Object.entries(value)) out[key] = rewriteValue(item);
      return out;
    }
    return value;
  }
  const snapshots = rewriteValue({
    build: { id: BUILD_ID, builtAt: new Date().toISOString(), mode: "blank", variant: "mobile-next", book: "", scenario: "", actor: "", saveKey: "" },
    bootstrap: { ok: true, library: null, bundle: null, entities: [], worldbooks: [], actor: null, scenario: null },
    libraries: { ok: true, active: "", activeBundle: "", libraries: [] },
    bundles: { ok: true, bundles: [] },
    bundleDetails: {},
    assets: { ok: true, characters: [], worldbooks: [] },
    visualAssets,
    characterAssets,
    assetPacks,
    lore: { ok: true, entries: [] },
    music: { ok: true, tracks: [], bindings: {} },
    codex: { ok: true, entries: [] }
  });
  const dataDir = path.join(OUT, "apps", "web", "offline", "data");
  await mkdir(dataDir, { recursive: true });
  await writeFile(path.join(dataDir, "snapshots.json"), JSON.stringify(snapshots), "utf8");
  await writeFile(path.join(dataDir, "seed-saves.json"), JSON.stringify({ version: BUILD_ID, entries: {} }), "utf8");
  await writeFile(path.join(dataDir, "defaults.json"), JSON.stringify(defaults, null, 2), "utf8");

  // ---------- 4) BGM：桌面 WAV -> 离线 m4a（内置曲目，供 audio.js 播放） ----------
  const bgmDir = path.join(ROOT, "apps", "web", "assets", "audio", "bgm");
  const bgmOut = path.join(OUT, "apps", "web", "offline", "content", "bgm");
  const bgmTracks = [];
  let bgmMode = "none";
  if (existsSync(bgmDir)) {
    await mkdir(bgmOut, { recursive: true });
    const wavs = (await readdir(bgmDir)).filter((name) => name.endsWith(".wav"));
    const m4as = (await readdir(bgmDir)).filter((name) => name.endsWith(".m4a"));
    if (wavs.length && existsSync(FFMPEG)) {
      let ok = 0;
      for (const name of wavs) {
        const target = path.join(bgmOut, name.replace(/\.wav$/i, ".m4a"));
        const result = spawnSync(FFMPEG, ["-y", "-hide_banner", "-loglevel", "error", "-i", path.join(bgmDir, name), "-vn", "-c:a", "aac", "-b:a", "96k", "-movflags", "+faststart", target], { encoding: "utf8" });
        if (result.status === 0) { ok += 1; bgmTracks.push(name.replace(/\.wav$/i, ".m4a")); }
        else log("warn: bgm encode failed", name, (result.stderr || "").slice(0, 160));
      }
      bgmMode = ok === wavs.length && wavs.length ? "m4a" : (ok ? "partial" : "none");
      log("bgm:", ok + "/" + wavs.length, "tracks ->", bgmMode);
    } else if (m4as.length) {
      // 公开源码仓随附已压缩的 m4a，无 ffmpeg 时直接复用。
      for (const name of m4as) {
        await cp(path.join(bgmDir, name), path.join(bgmOut, name));
        bgmTracks.push(name);
      }
      bgmMode = "m4a";
      log("bgm:", m4as.length, "tracks copied -> m4a");
    } else {
      log("warn: no BGM source; BGM disabled in this build");
    }
  } else {
    log("warn: ffmpeg not found and no prebuilt BGM; BGM disabled in this build");
  }

  // 终端 iframe（复用桌面 terminal-demo）注入离线 shim
  const terminalHtmlPath = path.join(OUT, "apps", "web", "terminal-demo.html");
  if (existsSync(terminalHtmlPath)) {
    let terminalHtml = await readFile(terminalHtmlPath, "utf8");
    if (!terminalHtml.includes("offline-shim.js")) {
      terminalHtml = terminalHtml.replace(/<script type="module" src="features\/terminal-demo\.js(?:\?[^"]*)?"/, (match) => `<script type="module" src="/apps/web/offline/offline-shim.js"></script>\n${match}`);
      await writeFile(terminalHtmlPath, terminalHtml, "utf8");
    }
  }

  // ---------- 5) 导入工作台注入离线 shim ----------
  const importerIndexPath = path.join(OUT, "apps", "importer", "index.html");
  let importerHtml = await readFile(importerIndexPath, "utf8");
  if (!importerHtml.includes("offline-shim.js")) {
    importerHtml = importerHtml.replace(/<script type="module" src="app\.js(?:\?[^"]*)?"/, (match) => `<script type="module" src="/apps/importer/offline-shim.js"></script>\n${match}`);
    await writeFile(importerIndexPath, importerHtml, "utf8");
  }

  // ---------- 5.5) 移动端资源路径收口：物品图标已转 WebP；terminal-demo 改用系统字体 ----------
  let iconRefs = 0;
  for (const row of await walk(OUT)) {
    if (!/\.(js|json|html|css|md)$/i.test(row.full)) continue;
    let text = "";
    try { text = await readFile(row.full, "utf8"); } catch (_) { continue; }
    let next = text.replace(/\/apps\/web\/assets\/item-icons\/([A-Za-z0-9_-]+)\.png/g, (match, name) => {
      if (existsSync(path.join(OUT, "apps", "web", "assets", "item-icons", name + ".webp"))) {
        iconRefs += 1;
        return "/apps/web/assets/item-icons/" + name + ".webp";
      }
      return match;
    });
    if (row.rel === "apps/web/features/terminal-demo.css") {
      next = next.replace(/@font-face\s*\{[^}]*Terminal Noto Sans SC[^}]*\}/g, "");
      next = next.replace(/@font-face\s*\{[^}]*NotoSansSC-VF\.woff2[^}]*\}/g, "");
    }
    if (next !== text) await writeFile(row.full, next, "utf8");
  }
  log("rewrote item icon refs:", iconRefs);

  // ---------- 6) 预缓存元信息 + 根 Service Worker（固定地址，手动更新，懒加载图片） ----------
  const metaPath = path.join(dataDir, "precache-meta.json");
  await writeFile(metaPath, JSON.stringify({ buildId: BUILD_ID, total: 0, totalBytes: 0 }), "utf8");
  const allFiles = (await walk(OUT)).filter((row) => row.rel !== "sw.js" && row.rel !== "build-report.json" && !row.rel.endsWith(".zip"));
  const precache = ["/", "/apps/importer/", ...allFiles.map((row) => "/" + row.rel)];
  const precacheUnique = [...new Set(precache)].map((url) => encodeURI(url));
  let precacheBytes = 0;
  for (const row of allFiles) { try { precacheBytes += (await stat(row.full)).size; } catch (_) {} }
  const precacheTotal = precacheUnique.length;
  await writeFile(metaPath, JSON.stringify({ buildId: BUILD_ID, total: precacheTotal, totalBytes: precacheBytes }), "utf8");
  const coreList = precacheUnique.filter((url) => {
    let p = url;
    try { p = decodeURIComponent(url); } catch (_) {}
    if (p === "/" || p === "/index.html") return true;
    if (p.startsWith("/apps/web/assets/") || p.startsWith("/apps/web/offline/content/")) return false;
    return true;
  });
  const swCode = String.raw`// Generated by tools/build-mobile-next.mjs — build ${BUILD_ID}
const CACHE_NAME = "coal-e-mobile-next-${BUILD_ID}";
const PRECACHE = ${JSON.stringify(precacheUnique)};
const CORE = ${JSON.stringify(coreList)};
const PRECACHE_TOTAL = ${precacheTotal};
const PRECACHE_BYTES = ${precacheBytes};
let backgroundRunning = false;
let backgroundDone = false;

const ASSET_DB_NAME = "coal-e-standalone";
function assetKvGet(key) {
  return new Promise((resolve) => {
    try {
      const request = indexedDB.open(ASSET_DB_NAME, 1);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains("kv")) db.createObjectStore("kv");
        if (!db.objectStoreNames.contains("saves")) db.createObjectStore("saves");
      };
      request.onerror = () => resolve(null);
      request.onsuccess = () => {
        try {
          const db = request.result;
          const tx = db.transaction("kv", "readonly");
          const get = tx.objectStore("kv").get(key);
          get.onsuccess = () => resolve(get.result ?? null);
          get.onerror = () => resolve(null);
        } catch (_) { resolve(null); }
      };
    } catch (_) { resolve(null); }
  });
}
function dataUrlToImageResponse(dataUrl) {
  const match = String(dataUrl || "").match(/^data:([^;]+);base64,([\s\S]+)$/);
  if (!match) return null;
  try {
    const binary = atob(match[2].replace(/\s+/g, ""));
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
    return new Response(bytes, { status: 200, headers: { "Content-Type": match[1], "Cache-Control": "no-store" } });
  } catch (_) { return null; }
}
async function serveOfflineAsset(url) {
  try {
    const packId = url.searchParams.get("pack") || "";
    const assetId = url.searchParams.get("asset") || "";
    const target = url.searchParams.get("target") || "";
    const variant = url.searchParams.get("variant") || "";
    const packs = await assetKvGet("assets.packs");
    const pack = (Array.isArray(packs) ? packs : []).find((item) => item.id === packId);
    if (!pack) return new Response("not found", { status: 404 });
    let dataUrl = "";
    if (pack.category === "character") {
      const asset = (pack.characters || []).find((item) => item.id === assetId);
      const visual = asset?.visual || {};
      if (variant) dataUrl = (visual.variants || []).find((item) => item.id === variant)?.file || "";
      else if (target === "avatar") dataUrl = visual.avatar?.file || "";
      else dataUrl = visual.base?.file || "";
    } else {
      const asset = (pack.assets || []).find((item) => item.id === assetId);
      if (variant) { const item = (asset?.variants || []).find((entry) => entry.id === variant); dataUrl = item?.file || item?.url || ""; }
      else dataUrl = asset?.url || asset?.file || "";
    }
    return dataUrlToImageResponse(dataUrl) || new Response("not found", { status: 404 });
  } catch (_) {
    return new Response("not found", { status: 404 });
  }
}

// ---- 预缓存进度（供页面显示当前/总 MB 与实时下载速率；不改变缓存顺序与离线策略） ----
const cacheProgress = {
  done: 0,
  total: PRECACHE_TOTAL,
  bytes: 0,
  totalBytes: PRECACHE_BYTES,
  speed: 0,
  phase: "idle",
  failed: 0,
  running: false
};
let progressLastAt = Date.now();
let progressLastBytes = 0;
let progressLastBroadcast = 0;
let progressBroadcastTimer = 0;
function progressPayload() {
  return {
    done: cacheProgress.done,
    total: cacheProgress.total,
    bytes: cacheProgress.bytes,
    totalBytes: cacheProgress.totalBytes,
    speed: Math.round(cacheProgress.speed || 0),
    phase: cacheProgress.phase,
    failed: cacheProgress.failed,
    running: cacheProgress.running,
    at: Date.now()
  };
}
function broadcastCacheProgress(force = false) {
  const now = Date.now();
  if (!force && now - progressLastBroadcast < 240) {
    if (!progressBroadcastTimer) {
      progressBroadcastTimer = setTimeout(() => {
        progressBroadcastTimer = 0;
        broadcastCacheProgress(true);
      }, 260);
    }
    return;
  }
  progressLastBroadcast = now;
  const payload = progressPayload();
  self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((clients) => {
    for (const client of clients) {
      try { client.postMessage({ type: "coal-e-cache-progress", payload }); } catch (_) {}
    }
  }).catch(() => {});
}
function noteCachedBytes(size) {
  cacheProgress.done += 1;
  cacheProgress.bytes += Math.max(0, Number(size) || 0);
  const now = Date.now();
  const dt = (now - progressLastAt) / 1000;
  if (dt > 0.08) {
    const instant = (cacheProgress.bytes - progressLastBytes) / dt;
    cacheProgress.speed = cacheProgress.speed > 0
      ? cacheProgress.speed * 0.55 + instant * 0.45
      : instant;
    progressLastAt = now;
    progressLastBytes = cacheProgress.bytes;
  }
  broadcastCacheProgress();
}

async function cacheUrls(urls, { workers = 8, attempts = 2 } = {}) {
  const cache = await caches.open(CACHE_NAME);
  let index = 0;
  const failed = [];
  async function worker() {
    while (true) {
      const i = index++;
      if (i >= urls.length) return;
      const url = urls[i];
      let ok = false;
      for (let attempt = 0; attempt < attempts && !ok; attempt += 1) {
        try {
          const existing = await cache.match(url, { ignoreSearch: true });
          if (existing) { ok = true; break; }
          const response = await fetch(url, { cache: "reload" });
          if (!response.ok) throw new Error("HTTP " + response.status);
          let size = 0;
          try { size = (await response.clone().arrayBuffer()).byteLength; } catch (_) { try { size = Number(response.headers.get("Content-Length")) || 0; } catch (_) { size = 0; } }
          await cache.put(url, response);
          noteCachedBytes(size);
          ok = true;
        } catch (error) {
          if (attempt < attempts - 1) await new Promise((resolve) => setTimeout(resolve, 350 * (attempt + 1)));
        }
      }
      if (!ok) failed.push(url);
    }
  }
  await Promise.all(Array.from({ length: Math.max(1, workers) }, () => worker()));
  cacheProgress.failed += failed.length;
  return failed;
}
async function precacheRest() {
  if (backgroundRunning || backgroundDone) return;
  backgroundRunning = true;
  cacheProgress.phase = "rest";
  cacheProgress.running = true;
  broadcastCacheProgress(true);
  try {
    const coreSet = new Set(CORE);
    const rest = PRECACHE.filter((url) => !coreSet.has(url));
    await cacheUrls(rest, { workers: 8, attempts: 2 });
    backgroundDone = true;
  } finally {
    backgroundRunning = false;
    cacheProgress.running = false;
    cacheProgress.phase = backgroundDone ? "done" : "rest";
    broadcastCacheProgress(true);
  }
}
self.addEventListener("install", (event) => {
  cacheProgress.phase = "core";
  cacheProgress.running = true;
  broadcastCacheProgress(true);
  event.waitUntil(cacheUrls(CORE, { workers: 8, attempts: 2 }).then(() => {
    cacheProgress.running = false;
    broadcastCacheProgress(true);
    return self.skipWaiting();
  }));
});
self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    const old = keys.filter((key) => key.startsWith("coal-e-mobile-next-") && key !== CACHE_NAME);
    const upgraded = old.length > 0;
    await Promise.all(old.map((key) => caches.delete(key)));
    await self.clients.claim();
    // 旧版发布页曾把更新提示隐藏、且 #/landing 不参与自动刷新，导致手机卡在旧设计。
    // 这里只在「升级」时（存在旧缓存）安全刷新品牌/标题页的窗口：不打断游戏/设置/阅读。
    if (upgraded) {
      try {
        const wins = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
        for (const client of wins) {
          try {
            const u = new URL(client.url);
            const h = u.hash || "";
            const safePath = u.pathname === "/" || u.pathname === "/index.html";
            const safeHash = h === "" || h === "#/" || h === "#/title" || h === "#/landing" || h.startsWith("#/landing?");
            if (safePath && safeHash) {
              // 带版本参数强制一次真实导航（同 URL 可能被当作 same-document 而不刷新）；最多等 1.2s，避免卡住 activate。
              try {
                u.searchParams.set("v", CACHE_NAME.replace("coal-e-mobile-next-", ""));
                const nav = client.navigate(u.href);
                await Promise.race([nav.catch(() => {}), new Promise((resolve) => setTimeout(resolve, 1200))]);
              } catch (_) {}
            }
          } catch (_) {}
        }
      } catch (_) {}
    }
    void precacheRest();
  })());
});
self.addEventListener("message", (event) => {
  const data = event.data || {};
  if (data.type === "coal-e-precache-continue") void precacheRest();
  if (data.type === "coal-e-cache-progress-request") {
    const payload = progressPayload();
    try {
      if (event.source && event.source.postMessage) event.source.postMessage({ type: "coal-e-cache-progress", payload });
      else broadcastCacheProgress(true);
    } catch (_) {}
  }
});
self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== location.origin) return;
  if (url.pathname === "/api/offline-asset") {
    event.respondWith(serveOfflineAsset(url));
    return;
  }
  if (url.pathname.startsWith("/api/") || url.pathname === "/sw.js") return;
  event.respondWith((async () => {
    const cache = await caches.open(CACHE_NAME);
    const appShell = url.pathname === "/" || url.pathname === "/index.html";
    if (request.mode === "navigate" && appShell) {
      const cached = (await cache.match("/")) || (await cache.match("/index.html"));
      if (cached) return cached;
    }
    const hit = await cache.match(request, { ignoreSearch: true });
    if (hit) return hit;
    try {
      const response = await fetch(request);
      if (response && response.ok) cache.put(request, response.clone()).catch(() => {});
      return response;
    } catch (error) {
      if (request.mode === "navigate" && appShell) return (await cache.match("/")) || (await cache.match("/index.html"));
      throw error;
    }
  })());
});
`;
  await writeFile(path.join(OUT, "sw.js"), swCode, "utf8");

  // ---------- 7) 报告与构建 README ----------
  let secretValues = [];
  try { const secrets = JSON.parse(await readFile(path.join(ROOT, "secrets.local.json"), "utf8")); secretValues = Object.values(secrets.providers || {}).map((item) => item.apiKey).filter(Boolean); } catch (_) {}
  let secretHits = 0;
  for (const row of await walk(OUT)) {
    if (!/\.(json|js|mjs|html|css|md|txt)$/i.test(row.full)) continue;
    const text = await readFile(row.full, "utf8");
    if (secretValues.some((value) => value && text.includes(value))) secretHits += 1;
  }
  const report = {
    buildId: BUILD_ID, builtAt: new Date().toISOString(), source: BASE, mode: "mobile-next",
    precacheFiles: precacheTotal, precacheBytes, totalMB: Number((precacheBytes / 1048576).toFixed(1)),
    files: allFiles.length, media: { converted: mediaItems.size }, basePacks: assetPacks.packs.map((p) => p.id), bgm: { mode: bgmMode, tracks: bgmTracks }, secretHits
  };
  await writeFile(path.join(OUT, "build-report.json"), JSON.stringify(report, null, 2), "utf8");
  await writeFile(path.join(OUT, "README-mobile.md"), `# 烃 / 移动版 v2（独立横屏 PWA）\n\n构建：${BUILD_ID}\n\n- 新 UI（apps/mobile），不复用桌面 DOM/CSS；仅横屏。\n- 复用 /packages 与 /apps/web/offline 引擎；导入工作台 apps/importer。\n- 默认基础素材包：场景包 / 默认立绘包 / 默认物品包（非书库数据）。\n- 图片懒加载 /api/offline-asset（SW 读 IndexedDB）；导入压缩。\n- 更新：固定 /sw.js；仅提示新版本，不自动重载。\n- 声音：内置 BGM（离线 m4a）+ 轻量合成音效；AI 用量会话统计。\n- 本地构建：node tools/build-mobile-next.mjs\n`, "utf8");
  log("report", JSON.stringify(report));
  log("done:", (precacheBytes / 1048576).toFixed(1) + "MB in", OUT);
}

main().catch((error) => { console.error("[mobile-next] build failed:", error); process.exit(1); });
