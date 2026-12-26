// 独立手机版启动脚本：在任何前端模块之前接管 /api/*，本机运行前端与数据，AI 直连云端。
// 独立版就是“烃”本身：不再额外做独立版入口/浮窗；模型配置沿用设置页，本机备份收进设置页「本机数据与备份」。
import { handleOfflineApi } from "./offline-api.js";
import { exportAll, importAll, resetAll, readSettings, readProviderState } from "./offline-store.js";
import { publicProviders, testAiConnection } from "./offline-ai.js";

window.__COAL_E_STANDALONE__ = true;
const inIframe = Boolean(window.parent && window.parent !== window);

// ---------- 1) 接管同源 /api/*（在 app.js 之前执行） ----------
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

if (!inIframe) bootUi();

function bootUi() {
  const STYLE_ID = "coal-e-standalone-style";
  if (!document.getElementById(STYLE_ID)) {
    const style = document.createElement("style");
    style.id = STYLE_ID;
    style.textContent = `
      /* 测试版走完整前置处理循环：保留前置处理入口与步骤流程；只隐藏离线不可用的“资源与存档”管理页入口。 */
      body.standalone-mode #titleManage { display: none !important; }
      .standalone-hint { display: flex; align-items: center; gap: 8px; margin: 0 0 10px; padding: 8px 11px; border: 1px solid rgba(176,104,30,.42); border-radius: 11px; background: #fff4e4; color: #7a4512; font: 600 11px/1.45 "Inter","Noto Sans SC",sans-serif; }
      .standalone-hint::before { content: "!"; flex: 0 0 auto; width: 17px; height: 17px; display: grid; place-items: center; border-radius: 50%; background: #d07b24; color: #fff8ee; font: 800 11px/1 sans-serif; }
      /* 首次下载进度条：固定在顶栏下方居中，避开底部 step 流程条。 */
      .standalone-cache-card { position: fixed; z-index: 96; left: 50%; top: calc(env(safe-area-inset-top) + 62px); transform: translateX(-50%); width: min(460px, 88vw); padding: 9px 13px 10px; border: 1px solid rgba(47,109,117,.34); border-radius: 13px; background: rgba(250,248,243,.97); color: #274c51; font: 600 10.5px/1.4 "Inter","Noto Sans SC",sans-serif; box-shadow: 0 8px 24px rgba(15,30,32,.18); pointer-events: none; }
      .standalone-cache-card[hidden] { display: none; }
      .standalone-cache-card.is-done { border-color: rgba(47,139,120,.5); color: #1f6b57; }
      .standalone-cache-card.is-error { border-color: rgba(176,80,40,.55); color: #8c3a25; }
      .standalone-cache-card .sc-head { display: flex; align-items: baseline; justify-content: space-between; gap: 10px; margin-bottom: 6px; }
      .standalone-cache-card .sc-head b { font-weight: 700; font-size: 11px; }
      .standalone-cache-card .sc-head span { font-variant-numeric: tabular-nums; font-size: 10.5px; opacity: .9; }
      .standalone-cache-card .sc-bar { height: 5px; border-radius: 999px; background: rgba(47,109,117,.15); overflow: hidden; }
      .standalone-cache-card .sc-bar i { display: block; height: 100%; width: 0%; border-radius: 999px; background: linear-gradient(90deg, #3b8b84, #74b9ad); transition: width .25s ease; }
      .standalone-cache-card.is-done .sc-bar i { background: linear-gradient(90deg, #2f8b78, #7cc3ad); }
      .standalone-cache-card.is-error .sc-bar i { background: #c06a45; }
      .standalone-cache-card .sc-sub { margin-top: 6px; font-weight: 500; font-size: 10px; color: inherit; opacity: .86; }
      .standalone-data-panel { grid-column: 1 / -1; }
      .standalone-data-panel .settings-actions { flex-wrap: wrap; }
      .standalone-data-panel .settings-actions .primary, .standalone-data-panel .settings-actions .ghost { min-height: 36px; }
      .standalone-data-status { margin-top: 8px; padding: 7px 9px; border-radius: 8px; background: #eef3f2; color: #284f54; font-size: 10.5px; line-height: 1.5; white-space: pre-wrap; word-break: break-word; }
      .standalone-data-status.is-error { background: #fdeeea; color: #8c3a25; }
      .standalone-data-status[hidden] { display: none; }
      @media (max-height: 430px) {
        .standalone-cache-card { top: calc(env(safe-area-inset-top) + 44px); padding: 6px 10px 7px; width: min(420px, 90vw); }
        .standalone-cache-card .sc-head b { font-size: 10px; }
        .standalone-cache-card .sc-sub { font-size: 9px; margin-top: 4px; }
        .standalone-hint { margin-bottom: 6px; padding: 6px 8px; font-size: 10px; }
      }
    `;
    document.head.appendChild(style);
  }
  document.body.classList.add("standalone-mode");
  if (!document.getElementById("standaloneCacheNote")) {
    const note = document.createElement("div");
    note.id = "standaloneCacheNote";
    note.className = "standalone-cache-card";
    note.hidden = true;
    note.innerHTML = `<div class="sc-head"><b>首次下载离线资源</b><span data-sc-pct>0%</span></div><div class="sc-bar"><i data-sc-fill></i></div><div class="sc-sub" data-sc-sub>准备下载…</div>`;
    document.body.appendChild(note);
  }

  let providerConfigured = false;
  let lastNoticeTimer = 0;
  function showNotice(message) {
    let node = document.getElementById("standaloneNotice");
    if (!node) {
      node = document.createElement("div");
      node.id = "standaloneNotice";
      node.style.cssText = "position:fixed;z-index:210;left:50%;bottom:max(18px,env(safe-area-inset-bottom));transform:translateX(-50%);max-width:min(560px,86vw);padding:10px 14px;border-radius:12px;background:rgba(24,40,42,.94);color:#f4f1e8;font:600 11px/1.5 Inter,'Noto Sans SC',sans-serif;box-shadow:0 8px 26px rgba(0,0,0,.3);text-align:center;";
      document.body.appendChild(node);
    }
    node.textContent = message;
    node.hidden = false;
    clearTimeout(lastNoticeTimer);
    lastNoticeTimer = setTimeout(() => { node.hidden = true; }, 5200);
  }
  window.__coalEStandaloneNotice = showNotice;

  // 测试版从空白开始：#/setup 完整走前置处理；仅“资源与存档”管理页暂不提供（书库在设置页备份/重置）。
  function guardRoute() {
    const hash = location.hash || "#/";
    if (hash === "#/manage") {
      location.hash = "#/";
      showNotice("测试版不提供素材/书库管理页；素材匹配可在前置处理里跳过，书库与备份在设置页处理。");
    }
  }
  window.addEventListener("hashchange", guardRoute);
  guardRoute();

  // 未配置/切换后未配置时：点“进入游戏”改为去设置，不让玩家进入无 Key 的死路。
  document.addEventListener("click", async (event) => {
    const primary = event.target.closest?.("#titlePrimary");
    if (!primary) return;
    if (primary.dataset.target !== "/strict") return;
    try {
      const data = await publicProviders();
      const active = data.providers?.find((item) => item.provider === data.active) || {};
      if (!active.configured) {
        event.preventDefault();
        event.stopImmediatePropagation();
        showNotice("请先配置云端模型 API Key（仅保存在本机）。");
        location.hash = "#/settings";
      }
    } catch (_) {}
  }, true);

  // 首次下载进度条：读取 precache-meta（总数/体积）+ 统计当前缓存文件数；完成后短暂提示并自动消失。
  const cacheState = { done: false, sawProgress: false, startedAt: Date.now(), meta: null, lastCount: -1, lastChangeAt: Date.now() };
  async function loadCacheMeta() {
    if (cacheState.meta) return cacheState.meta;
    try {
      const response = await fetch("/apps/web/offline/data/precache-meta.json", { cache: "no-store" });
      if (response.ok) cacheState.meta = await response.json();
    } catch (_) {}
    return cacheState.meta;
  }
  async function refreshCacheState() {
    const card = document.getElementById("standaloneCacheNote");
    if (!card) return;
    if (!("serviceWorker" in navigator)) { card.hidden = true; return; }
    if (cacheState.done) return;
    const meta = await loadCacheMeta();
    const total = Number(meta?.total) || 0;
    const bytes = Number(meta?.totalBytes) || 0;
    const pctNode = card.querySelector("[data-sc-pct]");
    const fillNode = card.querySelector("[data-sc-fill]");
    const subNode = card.querySelector("[data-sc-sub]");
    try {
      const reg = await navigator.serviceWorker.getRegistration();
      const keys = "caches" in window ? (await caches.keys()).filter((key) => key.startsWith("coal-e-mobile-")) : [];
      const cache = keys.length ? await caches.open(keys[0]) : null;
      const count = cache ? (await cache.keys()).length : 0;
      const active = Boolean(reg?.active);
      if (count !== cacheState.lastCount) { cacheState.lastCount = count; cacheState.lastChangeAt = Date.now(); }
      // 新策略：先缓存核心（代码/数据/导入台）并快速激活，图片/字体/BGM 后台补齐。
      // 若激活后后台缓存长时间没有新增（少数文件失败/网络慢），也视为完成，避免进度条卡死。
      const settled = active && count > 0 && Date.now() - cacheState.lastChangeAt > 10000;
      const complete = active && (total > 0 ? (count >= total || settled) : count > 0);
      if (complete) {
        cacheState.done = true;
        card.classList.remove("is-error");
        card.classList.add("is-done");
        if (!cacheState.sawProgress) { card.hidden = true; return; }
        const pct = total ? Math.min(100, Math.round((count / total) * 100)) : 100;
        if (pctNode) pctNode.textContent = pct + "%";
        if (fillNode) fillNode.style.width = pct + "%";
        if (subNode) {
          subNode.textContent = count >= (total || count)
            ? `${bytes ? (bytes / 1048576).toFixed(1) + "MB" : "离线资源"} 已缓存 · 可添加到主屏幕并离线启动`
            : `已缓存 ${count} / ${total} 个文件 · 其余资源将按需加载 · 可添加到主屏幕`;
        }
        card.hidden = false;
        setTimeout(() => { card.hidden = true; }, 5200);
        return;
      }
      if (count > 0) cacheState.sawProgress = true;
      if (active) { try { reg?.active?.postMessage({ type: "coal-e-precache-continue" }); } catch (_) {} }
      const pct = total ? Math.min(99, Math.round((count / total) * 100)) : 0;
      card.classList.remove("is-done");
      const stalled = Date.now() - cacheState.startedAt > 45000 && count === 0 && !reg?.installing && !reg?.waiting && !active;
      card.classList.toggle("is-error", stalled);
      if (pctNode) pctNode.textContent = total ? `${pct}%` : "…";
      if (fillNode) fillNode.style.width = total ? `${pct}%` : "18%";
      if (subNode) {
        subNode.textContent = stalled
          ? "缓存尚未开始或失败：请保持联网后刷新重试"
          : (total ? `已下载 ${count} / ${total} 个文件 · 请保持页面打开` : "正在准备首次下载…");
      }
      card.hidden = false;
    } catch (_) {
      card.hidden = true;
    }
  }

  // 设置页：本机数据与备份（导出/导入/重置）收进现有设置页，不再单做“独立版”浮窗。
  function syncSettingsPanel() {
    if (location.hash !== "#/settings") return;
    const grid = document.querySelector(".settings-grid");
    if (!grid || document.getElementById("standaloneDataPanel")) return;
    const panel = document.createElement("section");
    panel.className = "panel standalone-data-panel";
    panel.id = "standaloneDataPanel";
    panel.innerHTML = `
      <span class="eyebrow">LOCAL DATA / BACKUP</span>
      <p class="muted">存档只保存在这台手机；更换设备或清理 Safari 数据前，请先导出备份（备份不含 API Key，导入不会覆盖已保存的 Key）。</p>
      <div class="settings-actions">
        <button type="button" class="primary" data-sa-export>导出存档备份</button>
        <button type="button" class="ghost" data-sa-import>导入备份文件</button>
        <button type="button" class="ghost" data-sa-reset>重置本机进度</button>
        <input type="file" accept=".json,application/json" data-sa-file hidden>
      </div>
      <p class="standalone-data-status" data-sa-backup hidden></p>
      <p class="standalone-data-status" data-sa-cache>正在检查离线资源缓存…</p>
      <div class="settings-actions">
        <button type="button" class="ghost" data-sa-refresh>检查更新 / 重装离线资源</button>
      </div>
      <p class="standalone-data-status" data-sa-build>正在读取构建版本…</p>`;
    grid.appendChild(panel);
    const backupStatus = panel.querySelector("[data-sa-backup]");
    const cacheStatus = panel.querySelector("[data-sa-cache]");
    const buildStatus = panel.querySelector("[data-sa-build]");
    const fileInput = panel.querySelector("[data-sa-file]");
    const updateCache = async () => {
      try {
        if (!("serviceWorker" in navigator)) { cacheStatus.textContent = "当前浏览器不支持 Service Worker（仍可在线游玩；请用 Safari 打开并添加到主屏幕）。"; return; }
        await Promise.race([navigator.serviceWorker.ready, new Promise((resolve) => setTimeout(resolve, 2500))]);
        const reg = await navigator.serviceWorker.getRegistration();
        const keys = "caches" in window ? (await caches.keys()).filter((key) => key.startsWith("coal-e-mobile-")) : [];
        const cache = keys.length ? await caches.open(keys[0]) : null;
        const count = cache ? (await cache.keys()).length : 0;
        let total = 0; let buildId = "";
        try { const meta = await (await fetch("/apps/web/offline/data/precache-meta.json", { cache: "no-store" })).json(); total = Number(meta?.total) || 0; buildId = String(meta?.buildId || ""); } catch (_) {}
        if (buildStatus) buildStatus.textContent = buildId ? `当前构建：${buildId} · 首次下载进度/版本更新都在此处校验；旧图标/旧缓存异常时可点上方按钮重装。` : "当前构建：未知（预缓存元信息缺失；可点上方按钮重装）";
        cacheStatus.textContent = reg?.active && count >= (total || 900)
          ? `离线外壳已缓存（构建 ${String(keys[0] || "").replace("coal-e-mobile-", "")}，${count} 个文件）。安装到主屏幕后无需电脑；AI 调用仍需网络。`
          : `离线外壳正在缓存（首次约 39.7MB，可能需要 3–5 分钟；请保持页面打开并联网，直到此处显示已缓存）。`;
      } catch (_) {}
    };
    void updateCache();
    panel.querySelector("[data-sa-export]")?.addEventListener("click", async () => {
      backupStatus.hidden = false;
      backupStatus.classList.remove("is-error");
      try {
        const data = await exportAll();
        const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
        const url = URL.createObjectURL(blob);
        const stamp = new Date().toISOString().slice(0, 16).replace(/[-:T]/g, "");
        const link = document.createElement("a");
        link.href = url;
        link.download = `coal-e-backup-${stamp}.json`;
        link.rel = "noopener";
        document.body.appendChild(link);
        link.click();
        link.remove();
        setTimeout(() => URL.revokeObjectURL(url), 8000);
        backupStatus.textContent = `已导出 ${Object.keys(data.saves || {}).length} 组存档（不含 API Key）。`;
      } catch (error) {
        backupStatus.classList.add("is-error");
        backupStatus.textContent = "导出失败：" + (error?.message || error);
      }
    });
    panel.querySelector("[data-sa-import]")?.addEventListener("click", () => fileInput?.click());
    fileInput?.addEventListener("change", async () => {
      const file = fileInput.files?.[0];
      if (!file) return;
      backupStatus.hidden = false;
      backupStatus.classList.remove("is-error");
      backupStatus.textContent = "正在导入备份…";
      try {
        const payload = JSON.parse(await file.text());
        const result = await importAll(payload, { merge: true });
        backupStatus.textContent = `已导入 ${result.importedKeys} 组存档；刷新后生效。`;
        setTimeout(() => location.reload(), 700);
      } catch (error) {
        backupStatus.classList.add("is-error");
        backupStatus.textContent = "导入失败：" + (error?.message || error);
      } finally {
        fileInput.value = "";
      }
    });
    panel.querySelector("[data-sa-refresh]")?.addEventListener("click", async () => {
      if (!window.confirm("清理离线缓存并重新下载最新版？不会清除存档、书库、素材包与 API Key；页面会刷新。")) return;
      backupStatus.hidden = false;
      backupStatus.classList.remove("is-error");
      backupStatus.textContent = "正在清理旧缓存并重装最新版…";
      try {
        if ("serviceWorker" in navigator) {
          const regs = await navigator.serviceWorker.getRegistrations();
          for (const reg of regs) await reg.unregister();
        }
        if ("caches" in window) {
          const keys = await caches.keys();
          await Promise.all(keys.filter((key) => key.startsWith("coal-e-mobile-")).map((key) => caches.delete(key)));
        }
        try { sessionStorage.removeItem("coal-e-sw-reload"); } catch (_) {}
        setTimeout(() => location.reload(), 350);
      } catch (error) {
        backupStatus.classList.add("is-error");
        backupStatus.textContent = "重装失败：" + (error?.message || error);
      }
    });
    panel.querySelector("[data-sa-reset]")?.addEventListener("click", async () => {
      if (!window.confirm("重置本机进度？将清除手机上的存档与图鉴（保留云端模型配置）；预装初始存档会重新载入。此操作不可撤销，建议先导出备份。")) return;
      await resetAll({ keepProvider: true });
      location.hash = "#/";
      location.reload();
    });
  }

  async function refreshProviderStatus() {
    try {
      const data = await publicProviders();
      const active = data.providers?.find((item) => item.provider === data.active) || {};
      providerConfigured = Boolean(active.configured);
    } catch (_) {}
  }

  // 新 SW 接管后只给“新版本已就绪”提示，由用户点击刷新；不再自动 reload，避免旧页面/多层 SW 引发刷新循环。
  function showUpdateBanner() {
    if (document.getElementById("coal-e-update-banner")) return;
    const bar = document.createElement("div");
    bar.id = "coal-e-update-banner";
    bar.setAttribute("role", "status");
    bar.style.cssText = "position:fixed;left:50%;top:calc(env(safe-area-inset-top, 0px) + 64px);transform:translateX(-50%);z-index:99999;display:flex;align-items:center;gap:8px;padding:8px 10px 8px 14px;border-radius:999px;background:#202020;color:#f4f1e8;font:600 12px/1.4 Inter,'Noto Sans SC','Microsoft YaHei',sans-serif;box-shadow:0 12px 32px rgba(0,0,0,.38);max-width:calc(100vw - 24px);";
    bar.innerHTML = '<span>新版本已就绪</span><button type="button" data-update-reload style="border:0;border-radius:999px;background:#f4f1e8;color:#202020;font:700 11px/1 Inter,sans-serif;padding:6px 11px;cursor:pointer;">点击刷新</button><button type="button" data-update-dismiss aria-label="关闭提示" style="border:0;background:transparent;color:#cfcac0;font:400 16px/1 sans-serif;padding:2px 4px;cursor:pointer;">×</button>';
    bar.querySelector("[data-update-reload]")?.addEventListener("click", () => location.reload());
    bar.querySelector("[data-update-dismiss]")?.addEventListener("click", () => bar.remove());
    document.body.appendChild(bar);
  }
  // 主动检查更新：新 SW 用固定 /sw.js 地址，避免浏览器节流导致长期停在旧版。
  if ("serviceWorker" in navigator) {
    const checkForUpdate = () => {
      try { navigator.serviceWorker.getRegistration().then((reg) => reg?.update?.().catch(() => {})).catch(() => {}); } catch (_) {}
    };
    window.setTimeout(checkForUpdate, 2600);
    document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") window.setTimeout(checkForUpdate, 1200); });
  }
  if ("serviceWorker" in navigator) {
    let hadController = Boolean(navigator.serviceWorker.controller);
    navigator.serviceWorker.addEventListener("controllerchange", () => {
      if (!hadController) { hadController = true; return; }
      try { window.__coalUpdatePending = true; } catch (_) {}
      showUpdateBanner();
    });
  }
  window.addEventListener("hashchange", () => { guardRoute(); void refreshProviderStatus(); void refreshCacheState(); setTimeout(syncSettingsPanel, 350); });
  window.addEventListener("focus", () => void refreshProviderStatus());
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") void refreshProviderStatus(); });
  const hideDesktopEntries = () => {
    document.querySelectorAll("#titleManage").forEach((node) => { node.hidden = true; node.style.display = "none"; });
  };
  const observer = new MutationObserver(() => { hideDesktopEntries(); syncSettingsPanel(); });
  observer.observe(document.body, { childList: true, subtree: true });
  hideDesktopEntries();
  setTimeout(syncSettingsPanel, 600);
  void refreshProviderStatus();
  void refreshCacheState();
  setInterval(() => { void refreshProviderStatus(); syncSettingsPanel(); }, 2500);
  setInterval(() => { void refreshCacheState(); }, 600);

  // 暴露给自动化验收/调试（不是用户入口）。
  window.__coalEStandalone = { exportAll, importAll, resetAll, testAiConnection, refreshProviderStatus };
}
