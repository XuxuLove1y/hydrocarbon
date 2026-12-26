// 烃 / 移动版启动层：接管同源 /api/*（无后端，本机引擎）、Service Worker、仅横屏门、下载进度与更新提示。
// 独立于旧手机端：不加载桌面 DOM/CSS；只复用 /apps/web/offline/ 的离线引擎模块。
import { handleOfflineApi } from "/apps/web/offline/offline-api.js";

window.__COAL_E_STANDALONE__ = true;
window.__COAL_MOBILE_V2__ = true;

// ---------- 1) 接管 /api/* ----------
const nativeFetch = window.fetch.bind(window);
window.fetch = async (input, init) => {
  let href = "";
  try { href = typeof input === "string" ? new URL(input, location.href).href : (input?.url || ""); } catch (_) { href = ""; }
  if (href) {
    const url = new URL(href);
    if (url.origin === location.origin && url.pathname.startsWith("/api/")) {
      let request;
      try {
        if (input instanceof Request) request = init ? new Request(input, init) : input;
        else request = new Request(href, init);
      } catch (_) {
        request = new Request(href, { method: init?.method || "GET", headers: init?.headers, body: init?.body });
      }
      return handleOfflineApi(request, url);
    }
  }
  return nativeFetch(input, init);
};

// ---------- 2) 仅横屏门（不做竖屏布局） ----------
const root = document.documentElement;
const gate = document.getElementById("rotateGate");
const GATE_CLASS = "force-landscape";
let forced = root.classList.contains(GATE_CLASS);
let hideTimer = 0;

function readViewport() {
  const vv = window.visualViewport;
  return {
    width: Math.max(0, Math.round(vv?.width || window.innerWidth || 0)),
    height: Math.max(0, Math.round(vv?.height || window.innerHeight || 0))
  };
}
function isCoarse() { try { return window.matchMedia?.("(pointer: coarse)")?.matches === true; } catch (_) { return false; } }
function landscapeHint(w, h) {
  let landscape = w > h;
  try {
    if (window.matchMedia?.("(orientation: landscape)")?.matches) landscape = true;
    if (String(screen.orientation?.type || "").startsWith("landscape")) landscape = true;
  } catch (_) {}
  return landscape;
}
function setForced(next) {
  if (next === forced) return false;
  forced = next;
  root.classList.toggle(GATE_CLASS, forced);
  gate?.setAttribute("aria-hidden", String(!forced));
  if (!forced) { window.clearTimeout(hideTimer); hideTimer = 0; }
  return true;
}
function syncGate() {
  if (!gate) return;
  const { width, height } = readViewport();
  root.style.setProperty("--app-w", `${width}px`);
  root.style.setProperty("--app-h", `${height}px`);
  if (root.classList.contains("landing-on")) {
    window.clearTimeout(hideTimer);
    hideTimer = 0;
    setForced(false);
    return;
  }
  const portraitPhone = width > 0 && height > width && isCoarse() && Math.min(width, height) <= 600 && !landscapeHint(width, height);
  if (portraitPhone) {
    window.clearTimeout(hideTimer);
    hideTimer = 0;
    setForced(true);
  } else if (isCoarse() && width > 0 && landscapeHint(width, height)) {
    if (forced && !hideTimer) {
      hideTimer = window.setTimeout(() => {
        hideTimer = 0;
        const now = readViewport();
        if (isCoarse() && landscapeHint(now.width, now.height)) setForced(false);
      }, 180);
    }
  } else if (!isCoarse()) {
    window.clearTimeout(hideTimer);
    hideTimer = 0;
    setForced(false);
  }
}
gate?.setAttribute("aria-hidden", String(!forced));
window.__mobileSyncGate = syncGate;
syncGate();
window.addEventListener("resize", syncGate);
window.addEventListener("orientationchange", () => setTimeout(syncGate, 120));
try { screen.orientation?.addEventListener?.("change", () => setTimeout(syncGate, 120)); } catch (_) {}
window.visualViewport?.addEventListener("resize", syncGate);
document.getElementById("rotateContinue")?.addEventListener("click", () => {
  window.clearTimeout(hideTimer);
  hideTimer = 0;
  setForced(false);
});
document.getElementById("rotateFullscreen")?.addEventListener("click", async () => {
  try {
    await document.documentElement.requestFullscreen?.();
    await screen.orientation?.lock?.("landscape");
    setTimeout(syncGate, 300);
  } catch (_) {}
});
document.getElementById("rotateRefresh")?.addEventListener("click", async () => {
  try {
    if ("serviceWorker" in navigator) for (const reg of await navigator.serviceWorker.getRegistrations()) await reg.unregister();
    if ("caches" in window) {
      const keys = await caches.keys();
      await Promise.all(keys.filter((key) => key.startsWith("coal-e-mobile-next-")).map((key) => caches.delete(key)));
    }
  } catch (_) {}
  location.reload();
});

// ---------- 3) 新版本提示（只提示，不自动 reload） ----------
const banner = document.getElementById("updateBanner");
function showUpdateBanner() {
  if (banner) banner.hidden = false;
}
banner?.querySelector("[data-update-reload]")?.addEventListener("click", () => location.reload());
banner?.querySelector("[data-update-dismiss]")?.addEventListener("click", () => { if (banner) banner.hidden = true; });
window.__mobileShowUpdateBanner = showUpdateBanner;

// ---------- 4) 首次下载进度（核心先激活，图片/字体后台补齐；显示当前/总 MB 与实时下载速率） ----------
const cacheCard = document.getElementById("cacheCard");
let cacheTimer = 0;
const cacheState = {
  done: false,
  sawProgress: false,
  lastCount: -1,
  lastChangeAt: Date.now(),
  swProgress: null,
  swAt: 0,
  speed: 0,
  speedSamples: [],
  refreshTimer: 0
};

function setCacheVisible(visible) {
  if (cacheCard) cacheCard.hidden = !visible;
  try { document.documentElement.classList.toggle("has-cache-progress", Boolean(visible)); } catch (_) {}
}

function formatMb(bytes) {
  return (Math.max(0, Number(bytes) || 0) / 1048576).toFixed(1);
}

function formatSpeed(bytesPerSec) {
  const n = Number(bytesPerSec) || 0;
  if (!(n > 0)) return "0 KB/s";
  if (n >= 1048576) return (n / 1048576).toFixed(1) + " MB/s";
  if (n >= 1024) return Math.max(1, Math.round(n / 1024)) + " KB/s";
  return Math.round(n) + " B/s";
}

function resolveCacheProgress(count, total, metaBytes) {
  const now = Date.now();
  const sw = cacheState.swProgress && now - cacheState.swAt < 6000 ? cacheState.swProgress : null;
  const totalFiles = Number(sw?.total) || Number(total) || 0;
  const totalBytes = Number(sw?.totalBytes) || Number(metaBytes) || 0;
  let files = Number(sw?.done);
  if (!Number.isFinite(files) || files <= 0) files = count;
  let bytes = Number(sw?.bytes);
  if (!Number.isFinite(bytes) || bytes <= 0) {
    bytes = totalBytes && totalFiles ? totalBytes * Math.min(1, count / totalFiles) : 0;
  }
  if (totalBytes && bytes > totalBytes) bytes = totalBytes;
  return { files, totalFiles, bytes, totalBytes, sw };
}

function updateCacheSpeed(bytes, now) {
  // 用最近 5s 的字节增量估算速度：缓存里大小文件交替出现，窗口太短会忽高忽低。
  if (bytes > 0) {
    const samples = cacheState.speedSamples;
    samples.push({ t: now, b: bytes });
    while (samples.length > 2 && now - samples[0].t > 5000) samples.shift();
    const first = samples[0];
    const dt = (now - first.t) / 1000;
    if (dt >= 0.8) {
      let rolling = (bytes - first.b) / dt;
      if (now - first.t > 5200 && bytes <= first.b) rolling = 0;
      cacheState.speed = Math.max(0, rolling);
    }
  }
  if (!(cacheState.speed > 0) && cacheState.swProgress && now - cacheState.swAt < 6000) {
    const hint = Number(cacheState.swProgress.speed) || 0;
    if (hint > 0) cacheState.speed = hint;
  }
  return cacheState.speed;
}

function paintCacheCard({ files, totalFiles, bytes, totalBytes, speed, complete, pct }) {
  if (!cacheCard) return;
  const pctEl = cacheCard.querySelector("[data-cache-pct]");
  if (pctEl) pctEl.textContent = pct + "%";
  const fillEl = cacheCard.querySelector("[data-cache-fill]");
  if (fillEl) fillEl.style.width = pct + "%";
  const sizeEl = cacheCard.querySelector("[data-cache-size]");
  if (sizeEl) sizeEl.textContent = `${formatMb(Math.min(bytes, totalBytes || bytes))} / ${formatMb(totalBytes || bytes)} MB`;
  const speedEl = cacheCard.querySelector("[data-cache-speed]");
  if (speedEl) speedEl.textContent = complete ? "已完成" : formatSpeed(speed);
  const subEl = cacheCard.querySelector("[data-cache-sub]");
  if (subEl) {
    if (complete) {
      const shownTotal = totalFiles || files || 0;
      subEl.textContent = shownTotal
        ? `${Math.min(files || shownTotal, shownTotal)} / ${shownTotal} 个文件 · 可添加到主屏幕并离线启动`
        : "离线资源已缓存 · 可添加到主屏幕并离线启动";
    } else {
      subEl.textContent = `已下载 ${files || 0} / ${totalFiles || "?"} 个文件 · 请保持页面打开`;
    }
  }
}

function scheduleCacheRefresh(delay = 180) {
  if (cacheState.refreshTimer) return;
  cacheState.refreshTimer = window.setTimeout(() => {
    cacheState.refreshTimer = 0;
    void refreshCacheState();
  }, delay);
}

if ("serviceWorker" in navigator) {
  navigator.serviceWorker.addEventListener("message", (event) => {
    const data = event.data || {};
    if (data.type !== "coal-e-cache-progress") return;
    cacheState.swProgress = data.payload || {};
    cacheState.swAt = Date.now();
    if (!cacheState.done) scheduleCacheRefresh(160);
  });
}

async function refreshCacheState() {
  if (!cacheCard || cacheState.done) return;
  try {
    const meta = await fetch("/apps/web/offline/data/precache-meta.json", { cache: "no-store" }).then((r) => r.json()).catch(() => null);
    const total = Number(meta?.total) || 0;
    const metaBytes = Number(meta?.totalBytes) || 0;
    const keys = await caches.keys();
    const key = keys.find((item) => item.startsWith("coal-e-mobile-next-"));
    if (!key) return;
    const cache = await caches.open(key);
    const count = (await cache.keys()).length;
    const reg = await navigator.serviceWorker?.getRegistration?.();
    const active = Boolean(reg?.active);
    // 主动向安装中/等待中/已激活的 SW 要一次最新进度（刚打开页面时避免只靠 700ms 轮询）。
    for (const worker of [reg?.installing, reg?.waiting, reg?.active]) {
      try { worker?.postMessage({ type: "coal-e-cache-progress-request" }); } catch (_) {}
    }
    if (count !== cacheState.lastCount) { cacheState.lastCount = count; cacheState.lastChangeAt = Date.now(); }
    const settled = active && count > 0 && Date.now() - cacheState.lastChangeAt > 9000;
    const complete = active && (total > 0 ? (count >= total || settled) : count > 0);
    const now = Date.now();
    const info = resolveCacheProgress(count, total, metaBytes);
    const speed = updateCacheSpeed(info.bytes, now);
    if (complete) {
      cacheState.done = true;
      if (!cacheState.sawProgress) { setCacheVisible(false); return; }
      cacheCard.classList.add("is-done");
      const totalFiles = info.totalFiles || total || count;
      const totalBytes = info.totalBytes || info.bytes;
      paintCacheCard({ files: totalFiles, totalFiles, bytes: totalBytes, totalBytes, speed, complete: true, pct: 100 });
      window.setTimeout(() => { setCacheVisible(false); }, 4200);
      return;
    }
    if (count > 0 || info.files > 0 || info.bytes > 0) cacheState.sawProgress = true;
    if (active) { try { reg?.active?.postMessage({ type: "coal-e-precache-continue" }); } catch (_) {} }
    if (!cacheState.sawProgress) return;
    setCacheVisible(true);
    const pct = info.totalBytes > 0 && info.bytes > 0
      ? Math.min(99, Math.round((info.bytes / info.totalBytes) * 100))
      : info.totalFiles
        ? Math.min(99, Math.round((info.files / info.totalFiles) * 100))
        : 0;
    paintCacheCard({ files: info.files, totalFiles: info.totalFiles, bytes: info.bytes, totalBytes: info.totalBytes, speed, complete: false, pct });
  } catch (_) {}
}

// ---------- 5) Service Worker：固定地址；只检查更新，不自动重载 ----------
async function checkForUpdate() {
  try {
    const reg = await navigator.serviceWorker?.getRegistration?.();
    await reg?.update?.();
  } catch (_) {}
}
function isTitleRoute() {
  const hash = String(location.hash || "");
  return hash === "" || hash === "#/" || hash === "#/title";
}
// 发布页也是「可安全自动刷新」的页面：不打断游戏/阅读，只刷新品牌页。
// 之前只认标题页，导致从 #/landing 或旧主屏进入时，新 SW 已就绪却卡在旧发布页（更新提示又被 landing 样式隐藏）。
function isLandingActive() {
  try {
    if (document.documentElement.classList.contains("landing-on")) return true;
    const raw = String(location.hash || "").replace(/^#\/?/, "").split("?")[0];
    return raw === "landing";
  } catch (_) { return false; }
}
function safeToAutoReload() {
  return isTitleRoute() || isLandingActive();
}
function hasBlockingOverlay() {
  try { return Boolean(document.querySelector(".coach-layer, .modal-layer, .modal, .install-sheet-layer")); } catch (_) { return false; }
}
function currentCacheBuild() {
  try {
    return caches.keys().then((keys) => (keys.find((key) => key.startsWith("coal-e-mobile-next-")) || "").replace("coal-e-mobile-next-", ""));
  } catch (_) { return Promise.resolve(""); }
}
async function serverBuildId() {
  try {
    const meta = await fetch("/build-report.json?fresh=" + Date.now(), { cache: "no-store" }).then((r) => (r.ok ? r.json() : null));
    return String(meta?.buildId || "");
  } catch (_) { return ""; }
}
// 如果页面缓存里的构建号已经落后于服务器：标题页直接自动刷新一次（不打断游戏），
// 游戏/设置中则显示「新版本已就绪」提示（现在阅读位置会续读，刷新不再丢进度）。
async function checkBuildMismatch() {
  try {
    const [mine, theirs] = await Promise.all([currentCacheBuild(), serverBuildId()]);
    if (!mine || !theirs || mine === theirs) return;
    if (safeToAutoReload()) {
      let once = "";
      try { once = sessionStorage.getItem("coal-e-update-auto-reload") || ""; } catch (_) {}
      if (once !== theirs) {
        try { sessionStorage.setItem("coal-e-update-auto-reload", theirs); } catch (_) {}
        location.reload();
        return;
      }
    }
    showUpdateBanner();
  } catch (_) {}
}
async function bootServiceWorker() {
  if (!("serviceWorker" in navigator)) return;
  let hadController = Boolean(navigator.serviceWorker.controller);
  navigator.serviceWorker.addEventListener("controllerchange", () => {
    if (!hadController) { hadController = true; return; }
    if (safeToAutoReload() && !hasBlockingOverlay()) {
      location.reload();
      return;
    }
    showUpdateBanner();
  });
  try {
    const reg = await navigator.serviceWorker.register("/sw.js", { updateViaCache: "none" });
    window.setTimeout(() => { checkForUpdate(); checkBuildMismatch(); }, 1800);
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "visible") {
        window.setTimeout(() => { checkForUpdate(); checkBuildMismatch(); refreshCacheState(); }, 900);
      }
    });
    if (reg.active) refreshCacheState();
    window.addEventListener("pageshow", () => {
      window.setTimeout(() => { checkForUpdate(); checkBuildMismatch(); refreshCacheState(); }, 600);
    });
    window.setInterval(() => {
      if (document.visibilityState === "visible") { checkForUpdate(); checkBuildMismatch(); }
    }, 45000);
  } catch (_) {}
  cacheTimer = window.setInterval(refreshCacheState, 700);
  window.setTimeout(() => { refreshCacheState(); }, 500);
}
bootServiceWorker();
window.__mobileCheckForUpdate = checkForUpdate;
window.__mobileCheckBuildMismatch = checkBuildMismatch;
window.__mobileRefreshCache = refreshCacheState;
window.__mobileBootReady = true;
