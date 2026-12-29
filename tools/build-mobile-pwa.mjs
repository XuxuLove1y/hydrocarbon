// 生成“独立手机版”静态 PWA：前端在本机运行，模型由手机直连云端（无电脑/无后端）。
// 默认构建 = 空白测试版：不内置书库/存档；手机端从前置处理（导入世界书/人物卡→转换→书架→开局）完整跑通。
// 可选 --with-library：把当前桌面书库/存档快照打包为预装演示版。
// 用法：node tools/build-mobile-pwa.mjs [--with-library]
// 输出：dist/hydrocarbon-mobile/（可直接上传到任意 HTTPS 静态托管，iPhone Safari 添加到主屏幕）
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { cp, mkdir, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const OUT = path.join(ROOT, "dist", "hydrocarbon-mobile");
const BASE = process.env.MOBILE_BUILD_BASE || "http://127.0.0.1:8787";
const BUILD_ID = "m" + new Date().toISOString().replace(/[-:TZ.]/g, "").slice(0, 12);
const FFMPEG = process.env.FFMPEG_PATH || [
  path.join(ROOT, "tmp", "buildtools", "node_modules", "@ffmpeg-installer", "win32-x64", "ffmpeg.exe"),
  path.join(ROOT, "tmp", "buildtools", "node_modules", "ffmpeg-static", "ffmpeg.exe")
].find((candidate) => existsSync(candidate)) || "";
const PYTHON = process.env.PYTHON || "C:\\Users\\ROG\\.dsh\\dsh-runtimes\\dsh-primary-runtime\\dependencies\\python\\python.exe";

const WITH_LIBRARY = process.argv.includes("--with-library");
const BLANK = !WITH_LIBRARY;
const log = (...args) => console.log("[mobile]", ...args);
const mb = (bytes) => (Number(bytes || 0) / 1048576).toFixed(1) + "MB";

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
function sha(value) { return createHash("sha256").update(String(value)).digest("hex").slice(0, 10); }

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
  log("build", BUILD_ID, "mode", BLANK ? "blank-test (no bundled library)" : "with-library", "source", BASE);
  let health = null;
  if (WITH_LIBRARY) {
    health = await fetchJson("/api/strict/bootstrap");
    if (!health?.bundle?.id || !health?.scenario?.id) throw new Error("当前桌面服务没有可用书库/开局场景；请先完成前置处理与开局生成（或去掉 --with-library 构建空白测试版）。");
  }
  await rm(OUT, { recursive: true, force: true });
  await mkdir(OUT, { recursive: true });

  // ---------- 1) 拷贝前端外壳、framework 与离线 API ----------
  log("copy app shell + packages ...");
  await copyTree(path.join(ROOT, "apps/web"), path.join(OUT, "apps/web"), {
    skip: (rel) => rel === "sw.js" || rel.startsWith("offline/data/") || rel.startsWith("assets/audio/bgm/")
  });
  await copyTree(path.join(ROOT, "packages"), path.join(OUT, "packages"), {
    skip: (rel) => rel.includes("node_modules/") || rel.endsWith(".test.mjs")
  });
  // 前置处理的书库导入工作台（iframe）也必须在手机端可用。
  await copyTree(path.join(ROOT, "apps/importer"), path.join(OUT, "apps/importer"), {
    skip: (rel) => rel.endsWith(".png")
  });

  // ---------- 2) 抓取快照：默认空白测试版不内置书库/存档/素材 ----------
  log(BLANK ? "blank mode: no bundled library/saves; bundling default base asset packs ..." : "snapshot content & saves ...");
  let bootstrap, libraries, bundles, assets, visualAssets, characterAssets, assetPacks, lore, music, savesAll, codex, bundleDetails = {}, seedEntries = {}, seedKeys = [], activeKey = "", bundleId = "", actorId = "";
  if (WITH_LIBRARY) {
    bootstrap = await fetchJson("/api/strict/bootstrap");
    bundleId = bootstrap.bundle?.id || "";
    actorId = bootstrap.actor?.id || bootstrap.scenario?.actor?.id || "";
    [libraries, bundles, assets, visualAssets, characterAssets, assetPacks, lore, music, savesAll, codex] = await Promise.all([
      fetchJson("/api/libraries"),
      fetchJson("/api/bundles"),
      fetchJson("/api/assets"),
      fetchJson("/api/visual-assets"),
      fetchJson("/api/character-assets"),
      fetchJson("/api/asset-packs"),
      fetchJson("/api/lore?limit=200").catch(() => ({ ok: true, entries: [] })),
      fetchJson("/api/music").catch(() => ({ ok: true, tracks: [], bindings: {} })),
      fetchJson("/api/strict/saves?all=1").catch(() => ({ ok: true, entries: [] })),
      fetchJson(`/api/character-codex?bundleId=${encodeURIComponent(bundleId)}&actorId=${encodeURIComponent(actorId)}`).catch(() => ({ ok: true, entries: [] }))
    ]);
    for (const bundle of bundles.bundles || []) {
      try { bundleDetails[bundle.id] = await fetchJson("/api/bundles/" + encodeURIComponent(bundle.id)); } catch (_) {}
    }
    for (const entry of savesAll.entries || []) {
      try {
        const data = await fetchJson("/api/strict/saves?key=" + encodeURIComponent(entry.key));
        if (Array.isArray(data.saves) && data.saves.length) seedEntries[entry.key] = { saves: data.saves, tree: data.tree || null, updatedAt: data.updatedAt || entry.updatedAt || "" };
      } catch (_) {}
    }
    seedKeys = Object.keys(seedEntries);
    activeKey = seedKeys.find((key) => key.includes(`|${bootstrap.scenario?.id || ""}|`) && key.endsWith(`|${actorId}`)) || seedKeys[0] || "";
  } else {
    bootstrap = { ok: true, library: null, bundle: null, entities: [], worldbooks: [], actor: null, scenario: null };
    libraries = { ok: true, active: "", activeBundle: "", libraries: [] };
    bundles = { ok: true, bundles: [] };
    assets = { ok: true, characters: [], worldbooks: [] };
    // 空白测试版不内置书库/存档，但内置“默认素材包”：场景包 + 默认立绘包 + 默认物品包（通用兜底，不是书库数据）。
    const [baseVisual, basePacks] = await Promise.all([
      fetchJson("/api/visual-assets").catch(() => ({ ok: true, packs: [] })),
      fetchJson("/api/asset-packs").catch(() => ({ ok: true, packs: [] }))
    ]);
    visualAssets = { ok: true, packs: (baseVisual.packs || []).filter((pack) => pack && (pack.isDefault || pack.isBase || pack.id === "scene-package")) };
    assetPacks = { ok: true, packs: (basePacks.packs || []).filter((pack) => pack && pack.isBase) };
    characterAssets = { ok: true, assets: (assetPacks.packs.find((pack) => pack.category === "character")?.characters) || [] };
    lore = { ok: true, entries: [] };
    music = { ok: true, tracks: [], bindings: {} };
    savesAll = { ok: true, entries: [] };
    codex = { ok: true, entries: [] };
  }

  // 发行包不预填任何中转/自定义（OpenAI 兼容）接口 URL 或模型名；自定义默认留空，由用户在设置里填写。
  // 旧手机版（build-mobile-pwa）也遵循同一规则，不再从本机 config/secrets 读取默认值。
  const defaults = { activeProvider: "custom", providerDefaults: {}, aiUsage: null, loreIds: [] };

  // ---------- 3) 收集并压缩场景/立绘（WebP） ----------
  const urlBag = new Set();
  for (const value of [bootstrap, assets, visualAssets, characterAssets, assetPacks, codex, seedEntries]) collectUrls(value, urlBag);
  const mediaItems = new Map();
  for (const url of urlBag) {
    const { rel, file } = resolveCustomFile(url);
    if (mediaItems.has(rel)) continue;
    if (!existsSync(file)) { log("warn: missing custom asset", rel); continue; }
    const ext = path.extname(rel).toLowerCase();
    if (![".png", ".jpg", ".jpeg", ".webp", ".avif"].includes(ext)) { log("warn: skip non-image custom asset", rel); continue; }
    const isScene = rel.startsWith("visual-assets/");
    const baseName = path.basename(rel).toLowerCase();
    const isSmallPortrait = !isScene && (/^avatar/.test(baseName) || rel.includes("/avatars/") || rel.includes("/preview"));
    const destRel = isScene
      ? "scenes/" + rel.replace(/\.[^.]+$/, ".webp")
      : "portraits/" + rel.replace(/\.[^.]+$/, ".webp");
    mediaItems.set(rel, {
      src: file,
      dest: path.join(OUT, "apps/web/offline/content", destRel),
      maxWidth: isScene ? (rel.includes("/previews/") ? 720 : 1400) : (isSmallPortrait ? 256 : 0),
      maxHeight: isScene ? 0 : (isSmallPortrait ? 256 : 900),
      quality: isScene ? (rel.includes("/previews/") ? 68 : 74) : (isSmallPortrait ? 80 : 78),
      url: "/apps/web/offline/content/" + destRel,
      rel
    });
  }
  if (mediaItems.size) {
    const manifestPath = path.join(ROOT, "tmp", "mobile-media.json");
    const summaryPath = path.join(ROOT, "tmp", "mobile-media-summary.json");
    await writeFile(manifestPath, JSON.stringify({ items: [...mediaItems.values()].map(({ src, dest, maxWidth, maxHeight, quality }) => ({ src, dest, maxWidth, maxHeight, quality })) }, null, 2), "utf8");
    const result = spawnSync(PYTHON, [path.join(ROOT, "tools", "mobile-media.py"), manifestPath, summaryPath], { encoding: "utf8" });
    log(result.stdout.trim() || result.stderr.trim());
    if (result.status !== 0) {
      // 退回直接复制原图，保证构建可完成。
      log("warn: media compression failed; fallback to copy original images");
      for (const item of mediaItems.values()) {
        await mkdir(path.dirname(item.dest), { recursive: true });
        await cp(item.src, item.dest.replace(/\.webp$/, path.extname(item.src)));
        item.url = item.url.replace(/\.webp$/, path.extname(item.src));
        item.rel = item.rel;
      }
      for (const [rel, item] of mediaItems) mediaItems.set(rel, { ...item, mappingUrl: item.url, mappingFile: item.dest });
    }
  }
  const urlToOffline = new Map();
  for (const item of mediaItems.values()) urlToOffline.set(item.rel, item.url || item.mappingUrl);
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
  const snapshots = rewriteValue({ build: { id: BUILD_ID, builtAt: new Date().toISOString(), mode: BLANK ? "blank" : "with-library", book: bootstrap.bundle?.name || "", scenario: bootstrap.scenario?.title || "", actor: bootstrap.actor?.name || "", saveKey: activeKey }, bootstrap, libraries, bundles, bundleDetails, assets, visualAssets, characterAssets, assetPacks, lore, music, codex });
  const seedSaves = { version: BUILD_ID, entries: rewriteValue(seedEntries) };
  const dataDir = path.join(OUT, "apps/web/offline/data");
  await mkdir(dataDir, { recursive: true });
  await writeFile(path.join(dataDir, "snapshots.json"), JSON.stringify(snapshots), "utf8");
  await writeFile(path.join(dataDir, "seed-saves.json"), JSON.stringify(seedSaves), "utf8");
  await writeFile(path.join(dataDir, "defaults.json"), JSON.stringify(defaults, null, 2), "utf8");

  // ---------- 4) BGM：WAV -> AAC(.m4a) 并改写音频路径 ----------
  const bgmDir = path.join(ROOT, "apps/web/assets/audio/bgm");
  const bgmOut = path.join(OUT, "apps/web/offline/content/bgm");
  let bgmMode = "none";
  if (existsSync(FFMPEG) && existsSync(bgmDir)) {
    await mkdir(bgmOut, { recursive: true });
    const wavs = (await readdir(bgmDir)).filter((name) => name.endsWith(".wav"));
    let ok = 0;
    for (const name of wavs) {
      const target = path.join(bgmOut, name.replace(/\.wav$/i, ".m4a"));
      const result = spawnSync(FFMPEG, ["-y", "-hide_banner", "-loglevel", "error", "-i", path.join(bgmDir, name), "-vn", "-c:a", "aac", "-b:a", "96k", "-movflags", "+faststart", target], { encoding: "utf8" });
      if (result.status === 0) ok += 1; else log("warn: bgm encode failed", name, (result.stderr || "").slice(0, 200));
    }
    bgmMode = ok === wavs.length && wavs.length ? "m4a" : "partial";
    if (ok > 0) {
      const bgmPath = path.join(OUT, "apps/web/features/bgm.js");
      let bgm = await readFile(bgmPath, "utf8");
      bgm = bgm.replace(/\/apps\/web\/assets\/audio\/bgm\/([^"?'`]+\.)wav\?v=[^"']+/g, "/apps/web/offline/content/bgm/$1m4a?v=offline");
      await writeFile(bgmPath, bgm, "utf8");
    }
  }
  if (bgmMode !== "m4a" && bgmMode !== "partial") {
    // 没有 ffmpeg：退回原 WAV，保证音乐可用（体积更大）。
    await copyTree(bgmDir, path.join(OUT, "apps/web/assets/audio/bgm"));
    bgmMode = "wav-fallback";
  }

  // ---------- 5) 注入离线启动脚本、PWA 清单与根目录 Service Worker ----------
  // 不带 query：Service Worker 用 ignoreSearch 匹配；构建版本由缓存名区分，避免 ?v= 请求离线时命中不到预缓存。
  const injectTag = `<script type="module" src="/apps/web/offline/offline-boot.js"></script>`;
  const indexPath = path.join(OUT, "apps/web/index.html");
  let indexHtml = await readFile(indexPath, "utf8");
  if (!indexHtml.includes("offline-boot.js")) {
    const needle = '<script type="module" src="app.js"></script>';
    if (!indexHtml.includes(needle)) throw new Error("index.html app.js tag not found");
    indexHtml = indexHtml.replace(needle, injectTag + "\n" + needle);
  }
  if (!indexHtml.includes('rel="apple-touch-icon"')) indexHtml = indexHtml.replace("</head>", '  <link rel="apple-touch-icon" href="icon-192.png?v=offline">\n</head>');
  await writeFile(indexPath, indexHtml, "utf8");
  const terminalPath = path.join(OUT, "apps/web/terminal-demo.html");
  let terminalHtml = await readFile(terminalPath, "utf8");
  if (!terminalHtml.includes("offline-boot.js")) {
    const needle = '<script type="module" src="features/terminal-demo.js"></script>';
    if (!terminalHtml.includes(needle)) throw new Error("terminal-demo.html module tag not found");
    terminalHtml = terminalHtml.replace(needle, injectTag + "\n" + needle);
  }
  await writeFile(terminalPath, terminalHtml, "utf8");
  // 导入工作台 iframe 也要接管 /api/*（手机端无后端）；offline-boot 在 iframe 中只接管 API、不建 UI。
  const importerIndexPath = path.join(OUT, "apps/importer/index.html");
  let importerHtml = await readFile(importerIndexPath, "utf8");
  if (!importerHtml.includes("offline-boot.js")) {
    importerHtml = importerHtml.replace(/<script type="module" src="app\.js(?:\?[^"]*)?"/, (match) => injectTag + "\n" + match);
    await writeFile(importerIndexPath, importerHtml, "utf8");
  }

  // 素材匹配 / 角色工作台 iframe 也要接管 /api/*（手机端无后端）。
  for (const rel of ["apps/web/setup/media.html", "apps/web/setup/characters.html"]) {
    const filePath = path.join(OUT, rel);
    if (!existsSync(filePath)) continue;
    let html = await readFile(filePath, "utf8");
    if (html.includes("offline-boot.js")) continue;
    html = html.replace(/<script type="module" src="[^"]+\.js(?:\?[^"]*)?"/, (match) => injectTag + "\n" + match);
    await writeFile(filePath, html, "utf8");
  }

  // 改写 app.js：把 Service Worker 注册到根路径（scope=/），才能缓存 /packages 与 /apps/web。
  const appPath = path.join(OUT, "apps/web/app.js");
  let appJs = await readFile(appPath, "utf8");
  appJs = appJs.replace(/navigator\.serviceWorker\.register\("\/apps\/web\/sw\.js\?v=[^"]*"\)/, 'navigator.serviceWorker.register("/sw.js", { updateViaCache: "none" })');
  await writeFile(appPath, appJs, "utf8");

  // 根 index 跳转 + 根 SW 预缓存全部外壳/素材/数据。
  await writeFile(path.join(OUT, "index.html"), `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="refresh" content="0;url=/apps/web/"><title>烃</title></head><body><script>location.replace("/apps/web/" + location.search + location.hash);</script></body></html>`, "utf8");
  // 预缓存元信息：供首屏进度条显示 总数/体积（必须在 allFiles 之前落盘，才能进入预缓存）。
  const metaPath = path.join(OUT, "apps/web/offline/data/precache-meta.json");
  await writeFile(metaPath, JSON.stringify({ buildId: BUILD_ID, total: 0, totalBytes: 0 }), "utf8");
  const allFiles = (await walk(OUT)).filter((row) => row.rel !== "sw.js" && row.rel !== "build-report.json" && !row.rel.endsWith(".zip"));
  const precache = ["/apps/web/", "/apps/importer/", ...allFiles.map((row) => "/" + row.rel).filter((url) => url.startsWith("/apps/web/") || url.startsWith("/packages/") || url.startsWith("/apps/importer/"))].map((url) => encodeURI(url));
  const precacheJson = JSON.stringify([...new Set(precache)]);
  let precacheBytes = 0;
  for (const row of allFiles) {
    if (row.rel === "sw.js" || row.rel === "build-report.json") continue;
    if (!(row.rel.startsWith("apps/web/") || row.rel.startsWith("packages/") || row.rel.startsWith("apps/importer/"))) continue;
    try { precacheBytes += (await stat(row.full)).size; } catch (_) {}
  }
  const precacheTotal = [...new Set(precache)].length;
  await writeFile(metaPath, JSON.stringify({ buildId: BUILD_ID, total: precacheTotal, totalBytes: precacheBytes }), "utf8");
  // 先缓存“应用外壳/代码/数据/导入工作台”（约几 MB），让新版本尽快接管；图片/字体/BGM 后台补齐。
  const CORE = [...new Set(precache)].filter((url) => {
    let p = url;
    try { p = decodeURIComponent(url); } catch (_) {}
    if (p === "/apps/web/" || p === "/apps/importer/") return true;
    if (p.startsWith("/packages/") || p.startsWith("/apps/importer/")) return true;
    return p.startsWith("/apps/web/") && !p.startsWith("/apps/web/assets/") && !p.startsWith("/apps/web/offline/content/");
  });
  const coreJson = JSON.stringify(CORE);
  const swCode = `// Generated by tools/build-mobile-pwa.mjs — build ${BUILD_ID}
const CACHE_NAME = "coal-e-mobile-${BUILD_ID}";
const PRECACHE = ${precacheJson};
const CORE = ${coreJson};
const PRECACHE_TOTAL = ${precacheTotal};
let backgroundRunning = false;
let backgroundDone = false;

// 懒加载素材图片：目录接口只给 /api/offline-asset?... 地址，图片数据留在 IndexedDB，由 SW 按需返回。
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
  const match = String(dataUrl || "").match(/^data:([^;]+);base64,([\\s\\S]+)$/);
  if (!match) return null;
  try {
    const binary = atob(match[2].replace(/\\s+/g, ""));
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
          await cache.put(url, response.clone());
          ok = true;
        } catch (error) {
          if (attempt < attempts - 1) await new Promise((resolve) => setTimeout(resolve, 350 * (attempt + 1)));
        }
      }
      if (!ok) failed.push(url);
    }
  }
  await Promise.all(Array.from({ length: Math.max(1, workers) }, () => worker()));
  return failed;
}

async function precacheCore() {
  // 容忍少量失败：core 能缓存多少算多少，绝不因单个文件让更新卡在旧版本。
  await cacheUrls(CORE, { workers: 8, attempts: 2 });
}

async function precacheRest() {
  if (backgroundRunning || backgroundDone) return;
  backgroundRunning = true;
  try {
    const coreSet = new Set(CORE);
    const rest = PRECACHE.filter((url) => !coreSet.has(url));
    await cacheUrls(rest, { workers: 8, attempts: 2 });
    backgroundDone = true;
  } finally {
    backgroundRunning = false;
  }
}

self.addEventListener("install", (event) => {
  event.waitUntil(precacheCore().then(() => self.skipWaiting()));
});

self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    const old = keys.filter((key) => key.startsWith("coal-e-") && key !== CACHE_NAME);
    await Promise.all(old.map((key) => caches.delete(key)));
    await self.clients.claim();
    // 不再强制 client.navigate（旧页面可能还在展示/自动刷新，强制导航会造成“下载-刷新-下载”循环）。
    // 新页面会监听 controllerchange 显示“新版本已就绪”提示，由用户点击刷新；旧版页面自身会刷新一次。
    void precacheRest();
  })());
});

self.addEventListener("message", (event) => {
  if (event.data && event.data.type === "coal-e-precache-continue") {
    void precacheRest();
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
    const appShell = url.pathname === "/" || url.pathname === "/apps/web/" || url.pathname === "/apps/web/index.html";
    if (request.mode === "navigate" && appShell) {
      const cached = await cache.match("/apps/web/");
      if (cached) return cached;
    }
    const hit = await cache.match(request, { ignoreSearch: true });
    if (hit) return hit;
    try {
      const response = await fetch(request);
      if (response && response.ok) cache.put(request, response.clone()).catch(() => {});
      return response;
    } catch (error) {
      if (request.mode === "navigate" && appShell) return cache.match("/apps/web/");
      throw error;
    }
  })());
});
`;
  await writeFile(path.join(OUT, "sw.js"), swCode, "utf8");
  // 清单补 id/apple 元信息。
  const manifestPath = path.join(OUT, "apps/web/manifest.webmanifest");
  const manifest = JSON.parse(await readFile(manifestPath, "utf8"));
  manifest.id = "/apps/web/";
  manifest.start_url = "/apps/web/";
  manifest.scope = "/apps/web/";
  manifest.name = "烃";
  manifest.short_name = "烃";
  manifest.description = "烃 — AI TRPG / 叙事沙盒（本机运行 + 云端模型直连）";
  // 测试版从空白开始，保留「前置处理」快捷方式；主屏幕长按可直接进入导入流程。
  await writeFile(manifestPath, JSON.stringify(manifest, null, 2) + "\n", "utf8");

  // ---------- 6) 泄漏检查 + 报告 ----------
  const secretValues = [];
  try {
    const secrets = JSON.parse(await readFile(path.join(ROOT, "secrets.local.json"), "utf8"));
    for (const provider of Object.values(secrets.providers || {})) if (provider?.apiKey) secretValues.push(String(provider.apiKey));
  } catch (_) {}
  let secretHits = 0;
  for (const row of await walk(OUT)) {
    if (!/\.(json|js|mjs|html|css|md|txt)$/i.test(row.rel)) continue;
    const text = await readFile(row.full, "utf8").catch(() => "");
    if (secretValues.some((value) => value && text.includes(value))) secretHits += 1;
    if (/\bsk-[A-Za-z0-9_-]{16,}\b/.test(text)) secretHits += 1;
  }
  let total = 0;
  const distFiles = await walk(OUT);
  for (const row of distFiles) total += (await stat(row.full)).size;
  const report = {
    buildId: BUILD_ID,
    builtAt: new Date().toISOString(),
    source: BASE,
    mode: BLANK ? "blank" : "with-library",
    book: { id: bundleId, name: bootstrap.bundle?.name || "", scenario: bootstrap.scenario?.title || "", actor: bootstrap.actor?.name || "" },
    library: bootstrap.library?.name || "",
    saveKeys: seedKeys,
    activeSaveKey: activeKey,
    seedSaves: Object.fromEntries(Object.entries(seedEntries).map(([key, entry]) => [key, entry.saves?.length || 0])),
    media: { converted: mediaItems.size, bgmMode, imageCount: [...mediaItems.values()].length },
    precacheFiles: precache.length,
    totalBytes: total,
    totalMB: Number((total / 1048576).toFixed(1)),
    secretHits,
    files: distFiles.length
  };
  await writeFile(path.join(OUT, "build-report.json"), JSON.stringify(report, null, 2) + "\n", "utf8");
  await writeFile(path.join(OUT, "README-mobile.md"), `# 烃 · 独立手机版（PWA · 空白测试版）

构建：${BUILD_ID} · 模式：${BLANK ? "空白测试版（不内置书库/开局/存档）" : "预装演示版（含当前桌面书库）"}

## 是什么
- **无后端、无电脑**：前端、导入的书库/书库素材、存档全部在本机运行；运行时数据存手机 IndexedDB。
- **空白启动**：不内置任何书库、开局、存档；从「前置处理」开始，完整跑通 导入世界书/人物卡 → 转换/自洽 → 保存书库 → 创建书架 → 生成开局 → 游戏 → 存档 → 回到标题/离线冷启动。
- **AI 直连云端**：手机浏览器直接请求兼容 OpenAI 协议的云端模型；不经过任何代理服务器，API Key 只保存在手机本机。
- 首次安装/更新需要 HTTPS 访问；装到主屏幕后启动不需要电脑。AI 回合仍需联网；不调用 AI 时可离线阅读/看存档。

## 完整循环
1. 打开站点 → 设置页（或前置处理第 1 步）填写接口地址、模型、API Key → 保存并启用 → 测试连接。
2. 标题页「开始前置处理」→ 导入世界书 JSON / 人物卡 JSON / PNG / ZIP → 分析（AI 提取角色约束、数值自洽）→「保存转换结果并进入下一步」。
3. 创建书架并「确认加入当前书架」→ 素材匹配（可跳过）：人物包 ZIP / 场景与物品图片上传 → 自动匹配实体 → 人物自动裁剪头像（浏览器 canvas）→ 保存素材包 → 返回标题。
4. 标题页选择开局角色、填写开局描述 →「AI 构建开局场景」→「进入游戏」。
5. 行动裁决/叙述/审计/阅读器、终端聊天、供货商、约定、商店、图鉴、存档/读档、重新生成本段等。
6. 结束一轮：控制面板回退至标题，或直接关闭；再次打开可从主屏幕冷启动并从存档继续。

## 部署（需 HTTPS 静态托管，任选一种）
1. **Cloudflare Pages**（免费）：登录 → Workers & Pages → Create → Pages → Direct Upload → 上传本文件夹（或 zip）→ 得到 https://xxx.pages.dev 地址。
2. **Netlify Drop**：登录后把本文件夹拖到 app.netlify.com/drop → 得到 https://xxx.netlify.app。
3. **GitHub Pages**：把本文件夹内容推到仓库 gh-pages 分支 → Settings → Pages → 选择分支。
4. 自己的 HTTPS 服务器：把本文件夹作为站点根目录（根路径 /sw.js、/apps/web/、/apps/importer/、/packages/ 需可访问）。

> 必须 HTTPS；仅 http:// 局域网地址无法安装 PWA / 启用 Service Worker。

## iPhone 安装
1. 用 **Safari** 打开部署后的网址；等待首屏加载完成。
2. 按「完整循环」先配置模型并完成前置处理；首次缓存完成前保持页面打开（左下角状态条会提示）。
3. Safari 分享按钮 → **添加到主屏幕** → 从主屏幕图标启动。
4. 后续可完全脱离电脑使用；AI 回合需要手机联网。

## 范围
- 可用：空白启动、前置处理（世界书/人物卡 JSON、PNG、ZIP 导入；AI 约束提取/数值自洽/关系维度；保存书库；书架创建/加入）、素材匹配（人物包 ZIP、场景/物品图片上传；自动匹配实体；人物自动裁剪头像；保存/删除素材包；游戏内立绘/场景/物品图生效）、开局生成、主线行动/裁决/叙述/阅读器、自动存档与分支读档、控制面板（重新生成、自定义事件、模式切换、音效/BGM、回退至标题）、终端聊天/好友审核、线上商店与联系供货商、人物图鉴、AI 用量设置、本机备份导出/导入/重置。
- 不提供：资源与存档管理页（书库/素材包集中管理）、自定义音乐上传；「--with-library」预装演示版可在电脑上按老流程构建。
- 首次打开顶部显示离线资源下载进度条（文件数 / 百分比 / 体积），完成后自动收起；不与底部流程条重叠。
- 存档/书库/素材包在手机浏览器存储；清理 Safari 数据/卸载会清除，请用「设置 → 本机数据与备份 → 导出存档备份」备份（备份包含存档 + 本机导入的书架/书库 + 素材包，不含 API Key，导入不会覆盖已保存的 Key）。
- 从旧预装版升级到空白测试版时，旧存档会留在本机但无归属；可在「设置 → 本机数据与备份 → 重置本机进度」清空（保留模型配置）。

## 重新打包
默认构建空白测试版（不需要桌面有书库）：

\`\`\`powershell
node tools/build-mobile-pwa.mjs
\`\`\`

如需把当前桌面书库/存档打包成预装演示版：

\`\`\`powershell
node tools/build-mobile-pwa.mjs --with-library
\`\`\`

可用环境变量：\`MOBILE_BUILD_BASE\`（桌面服务地址）、\`PYTHON\`（含 Pillow）、\`FFMPEG_PATH\`（可选，压缩 BGM）。
`, "utf8");
  log("report", JSON.stringify(report));
  if (secretHits) throw new Error(`secret scan failed: ${secretHits} hits`);
  log("done:", mb(total), "in", OUT);
}

main().catch((error) => { console.error("[mobile] FAILED:", error?.stack || error); process.exit(1); });
