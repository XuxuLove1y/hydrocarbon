// 烃 / 移动版 — 资源与存档（书架 / 书库 / 存档 / 审核历史）
// 独立 UI，不复用桌面 DOM/CSS；数据与操作复用离线 API（offline-api / offline-content）。
import { esc, api, toast, confirmDialog, openModal } from "/ui.js";

const TABS = [
  { id: "libraries", label: "书架" },
  { id: "bundles", label: "管理书库" },
  { id: "saves", label: "存档" },
  { id: "reviews", label: "审核历史" }
];

const EXTRACTION_LABEL = {
  ai: "AI 提取",
  reviewed: "人工审核后保存",
  fallback: "本地规则兜底",
  disabled: "未启用自动提取",
  error: "提取失败",
  none: "无"
};

function formatTime(value) {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return String(value);
  try {
    return date.toLocaleString("zh-CN", { hour12: false, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" });
  } catch (_) {
    return String(value);
  }
}

// 与桌面一致：第 N 天 · HH:MM（含 HH:MM 最新进度）。
function formatClock(minutes) {
  const total = Math.max(0, Number(minutes) || 0);
  const day = Math.floor(total / 1440) + 1;
  const minute = total % 1440;
  return `第 ${day} 天 · ${String(Math.floor(minute / 60)).padStart(2, "0")}:${String(minute % 60).padStart(2, "0")}`;
}

function pretty(value) {
  try { return JSON.stringify(value ?? null, null, 2); } catch (_) { return String(value ?? ""); }
}

function extractionSummary(extraction) {
  if (!extraction || typeof extraction !== "object") return "无自动提取记录";
  const by = String(extraction.generatedBy || "none");
  const parts = [EXTRACTION_LABEL[by] || by];
  const count = Number(extraction.characters);
  if (Number.isFinite(count)) parts.push(`${count} 个角色`);
  if (extraction.error) parts.push("错误：" + String(extraction.error).slice(0, 80));
  return parts.join(" · ");
}

export async function mountManage(container, ctx = {}) {
  if (!container) return { dispose() {} };

  let disposed = false;
  const modals = new Set();
  const detailCache = new Map();

  const state = {
    tab: "libraries",
    loading: true,
    busy: false,
    status: null,
    loadError: "",
    libraries: [],
    active: "",
    bundles: [],
    packs: [],
    saves: [],
    reviews: [],
    detail: null
  };

  /* ------------------------------ 事件工具 ------------------------------ */

  function setStatus(text, tone = "") {
    state.status = text ? { text: String(text), tone } : null;
  }

  function applyStatus(message, { tone = "ok", fallbackTone = "warn" } = {}) {
    if (state.loadError) {
      state.status = { text: [message, state.loadError].filter(Boolean).join("；"), tone: tone === "error" ? "error" : fallbackTone };
      return;
    }
    state.status = message ? { text: message, tone } : null;
  }

  async function afterMutation(message) {
    await refresh();
    if (disposed) return;
    applyStatus(message, { tone: "ok" });
    if (message) toast(message, "ok");
    render();
  }

  function afterFailure(error, prefix = "操作失败：") {
    if (disposed) return;
    const message = prefix + (error?.message || error || "未知错误");
    state.status = { text: message, tone: "error" };
    toast(message, "error");
    render();
  }

  async function runOperation(action, { confirm = null, success = "", errorPrefix = "操作失败：" } = {}) {
    if (state.busy || disposed) return;
    state.busy = true;
    try {
      if (typeof confirm === "function") {
        const confirmed = await confirm();
        if (!confirmed || disposed) return;
      }
      const result = await action();
      await refresh();
      if (disposed) return;
      const message = typeof success === "function" ? success(result) : success;
      applyStatus(message, { tone: "ok" });
      if (message) toast(message, "ok");
    } catch (error) {
      if (disposed) return;
      const message = errorPrefix + (error?.message || error || "未知错误");
      state.status = { text: message, tone: "error" };
      toast(message, "error");
    } finally {
      state.busy = false;
      if (!disposed) render();
    }
  }

  async function refreshAndRender() {
    if (state.busy || disposed) return;
    state.busy = true;
    try {
      await refresh();
      if (disposed) return;
      state.status = state.loadError ? { text: state.loadError, tone: "warn" } : { text: "已刷新。", tone: "ok" };
    } catch (error) {
      if (disposed) return;
      state.status = { text: "刷新失败：" + (error?.message || error || "未知错误"), tone: "error" };
    } finally {
      state.busy = false;
      if (!disposed) render();
    }
  }

  /* ------------------------------ 数据刷新 ------------------------------ */

  async function refresh() {
    const errors = [];
    const safe = (promise, fallback) => Promise.resolve(promise).catch((error) => {
      errors.push(String(error?.message || error || "读取失败"));
      return fallback;
    });
    const [libraryData, bundleData, packData, saveData, reviewData] = await Promise.all([
      safe(api("/api/libraries"), { ok: true, libraries: [], active: "" }),
      safe(api("/api/bundles"), { ok: true, bundles: [] }),
      safe(api("/api/asset-packs"), { ok: true, packs: [] }),
      safe(api("/api/strict/saves?all=1"), { ok: true, entries: [] }),
      safe(api("/api/import/constraint-reviews"), { ok: true, reviews: [] })
    ]);
    state.libraries = Array.isArray(libraryData?.libraries) ? libraryData.libraries : [];
    state.active = String(libraryData?.active || "");
    state.bundles = Array.isArray(bundleData?.bundles) ? bundleData.bundles : [];
    state.packs = Array.isArray(packData?.packs) ? packData.packs : [];
    state.saves = Array.isArray(saveData?.entries) ? saveData.entries : [];
    state.reviews = Array.isArray(reviewData?.reviews) ? reviewData.reviews : [];
    state.loadError = errors.length ? "部分数据读取失败：" + [...new Set(errors)].join("；") : "";
    if (!state.active && state.libraries.length) state.active = state.libraries[0].id || "";
    if (state.active && !state.libraries.some((library) => library.id === state.active)) state.active = state.libraries[0]?.id || "";
    if (state.detail && !state.bundles.some((bundle) => bundle.id === state.detail.id)) state.detail = null;
    for (const id of [...detailCache.keys()]) {
      if (!state.bundles.some((bundle) => bundle.id === id)) detailCache.delete(id);
    }
  }

  /* ------------------------------ 渲染辅助 ------------------------------ */

  function activeLibrary() {
    return state.libraries.find((library) => library.id === state.active) || null;
  }

  function activeName() {
    return activeLibrary()?.name || state.active || "未选择";
  }

  function packsForBundle(bundleId) {
    return state.packs.filter((pack) => pack && !pack.isBase && pack.bundleId === bundleId);
  }

  function ownerLibraryOf(bundleId) {
    return state.libraries.find((library) => (Array.isArray(library.bundles) ? library.bundles : []).includes(bundleId)) || null;
  }

  function saveShelfLabel(latest) {
    const libraryId = String(latest?.libraryId || "");
    if (!libraryId) return "未知书架";
    const library = state.libraries.find((item) => item.id === libraryId);
    if (!library) return `已删除书架（${libraryId}）`;
    if (latest.bundleId && !state.bundles.some((item) => item.id === latest.bundleId)) return `书架 ${library.name || library.id}（书库已删除）`;
    return `书架 ${library.name || library.id}`;
  }

  function emptyHtml(title, hint = "", actions = "") {
    return `<div class="manage-empty">
      <span class="eyebrow">EMPTY</span>
      <b>${esc(title)}</b>
      ${hint ? `<p>${esc(hint)}</p>` : ""}
      ${actions ? `<div class="manage-empty-actions">${actions}</div>` : ""}
    </div>`;
  }

  function tabButton(tab) {
    const count = ({ libraries: state.libraries.length, bundles: state.bundles.length, saves: state.saves.length, reviews: state.reviews.length })[tab.id] || 0;
    const selected = state.tab === tab.id;
    return `<button type="button" role="tab" aria-selected="${selected}" class="manage-tab${selected ? " on" : ""}" data-action="tab" data-tab="${esc(tab.id)}">${esc(tab.label)}<b>${esc(count)}</b></button>`;
  }

  function statusBar() {
    const current = state.status || (state.loadError ? { text: state.loadError, tone: "warn" } : null);
    if (!current) return "";
    const tone = ["ok", "error", "warn"].includes(current.tone) ? " is-" + current.tone : "";
    return `<p class="manage-status${tone}" role="status" aria-live="polite">${esc(current.text)}</p>`;
  }

  /* ------------------------------ 书架页 ------------------------------ */

  function renderLibraries() {
    const rows = state.libraries.map((library) => {
      const isActive = library.id === state.active;
      const bundleCount = Number.isFinite(Number(library.count)) ? Number(library.count) : (Array.isArray(library.bundles) ? library.bundles.length : 0);
      const scenario = library.scenario && typeof library.scenario === "object" ? library.scenario : null;
      const scenarioTitle = scenario ? String(scenario.title || scenario.scenarioTitle || "").trim() : "";
      const last = state.libraries.length <= 1;
      return `<article class="manage-card manage-library-card${isActive ? " is-current" : ""}">
        <div class="manage-card-main">
          <div class="manage-card-title">
            <b>${esc(library.name || library.id)}</b>
            ${isActive ? `<span class="manage-badge current">当前书架</span>` : ""}
            <span class="manage-badge">${esc(bundleCount)} 个书库</span>
            ${scenario ? `<span class="manage-badge scenario" title="${esc(scenarioTitle || "已保存开局场景")}">${esc(scenarioTitle ? `场景：${scenarioTitle}` : "已保存开局场景")}</span>` : `<span class="manage-badge muted">未设开局场景</span>`}
          </div>
          <p class="manage-card-sub"><code>${esc(library.id || "")}</code>${library.description ? ` · ${esc(library.description)}` : ""}</p>
        </div>
        <div class="manage-card-actions">
          ${isActive ? "" : `<button type="button" class="btn small" data-action="activate-library" data-id="${esc(library.id)}">设为当前书架</button>`}
          <button type="button" class="btn small danger" data-action="delete-library" data-id="${esc(library.id)}" ${last ? `disabled title="至少保留一个书架；请先新建书架"` : ""}>删除书架</button>
        </div>
      </article>`;
    }).join("");
    const list = rows
      ? `<div class="manage-list">${rows}</div>`
      : emptyHtml("还没有书架。", "点「新建书架」创建一个书架，再在「书库」页把书库加入当前书架。");
    return `<div class="manage-toolbar">
        <div class="manage-toolbar-info"><b>${esc(state.libraries.length)} 个书架</b><span>当前：${esc(activeName())}</span></div>
        <div class="manage-toolbar-actions">
          <button type="button" class="btn small primary" data-action="new-library">新建书架</button>
        </div>
      </div>
      <p class="manage-lead">书架用来组织书库。删除书架会一并删除它名下的书库、素材包与人物图鉴；旧存档会保留但失效；至少保留一个书架，删除当前书架后会自动切换到其他书架。</p>
      ${list}`;
  }

  /* ------------------------------ 书库页 ------------------------------ */

  function renderBundleDetail(bundle) {
    const detail = state.detail;
    if (!detail || detail.id !== bundle.id) return "";
    if (detail.loading) return `<div class="manage-detail"><p class="data-note">正在读取书库内容…</p></div>`;
    if (detail.error) {
      return `<div class="manage-detail">
        <p class="status error">读取书库内容失败：${esc(detail.error)}</p>
        <button type="button" class="btn small" data-action="toggle-bundle" data-id="${esc(bundle.id)}">重试</button>
      </div>`;
    }
    const data = detail.data || {};
    const books = Array.isArray(data.worldbooks) ? data.worldbooks : [];
    const entities = Array.isArray(data.entities) ? data.entities : [];
    const characters = entities.filter((entity) => entity && entity.kind === "character");
    const entryTotal = books.reduce((sum, book) => sum + (Array.isArray(book.entries) ? book.entries.length : 0), 0);
    const bookHtml = books.length ? books.map((book) => {
      const entries = Array.isArray(book.entries) ? book.entries : [];
      return `<div class="manage-detail-book">
        <div class="manage-detail-book-head"><b>${esc(book.name || book.title || book.id || "未命名世界书")}</b><span>${entries.length} 条目</span></div>
        ${entries.length
          ? `<ul class="manage-entry-list">${entries.map((entry) => `<li><details class="manage-entry"><summary>${esc(entry.title || entry.id || "未命名条目")}</summary><p>${esc(entry.content || "（无内容）")}</p></details></li>`).join("")}</ul>`
          : `<p class="data-note">这本书还没有条目。</p>`}
      </div>`;
    }).join("") : `<p class="data-note">这个书库没有世界书。</p>`;
    const characterHtml = characters.length
      ? `<ul class="manage-character-list">${characters.map((entity) => `<li><b>${esc(entity.name || entity.id)}</b><span>${esc(entity.role || "人物")}${entity.id ? ` · ${esc(entity.id)}` : ""}</span></li>`).join("")}</ul>`
      : `<p class="data-note">这个书库没有人物卡。</p>`;
    return `<div class="manage-detail" aria-label="书库内容（只读）">
      <div class="manage-detail-head">
        <span class="manage-detail-tag">书库内容 · 只读</span>
        <span class="manage-detail-readonly">${books.length} 本世界书 · ${entryTotal} 条目 · ${characters.length} 位人物</span>
      </div>
      <section class="manage-detail-section">
        <h3>世界书条目 <em>${entryTotal} 条</em></h3>
        ${bookHtml}
      </section>
      <section class="manage-detail-section">
        <h3>人物卡 <em>${characters.length} 位</em></h3>
        ${characterHtml}
      </section>
    </div>`;
  }

  function renderBundleCard(bundle) {
    const id = String(bundle.id || "");
    const owner = ownerLibraryOf(id);
    const isCurrent = Boolean(owner && owner.id === state.active);
    const packCount = packsForBundle(id).length;
    const detailOpen = state.detail?.id === id;
    const detailLoading = detailOpen && state.detail.loading;
    const ownerText = owner ? (isCurrent ? `当前书架 · ${owner.name || owner.id}` : `书架：${owner.name || owner.id}`) : "未加入书架";
    return `<article class="manage-card manage-bundle-card${isCurrent ? " is-current" : ""}">
      <div class="manage-card-main">
        <div class="manage-card-title">
          <b>${esc(bundle.name || id)}</b>
          <span class="manage-badge${isCurrent ? " current" : owner ? "" : " warn"}">${esc(ownerText)}</span>
          ${bundle.committedAt ? `<span class="manage-badge muted">${esc(formatTime(bundle.committedAt))}</span>` : ""}
        </div>
        <p class="manage-card-sub"><code>${esc(id)}</code></p>
        ${bundle.description ? `<p class="manage-card-desc" title="${esc(bundle.description)}">${esc(bundle.description)}</p>` : ""}
        <div class="manage-stats" aria-label="书库统计">
          <span><b>${esc(bundle.entities ?? 0)}</b>实体</span>
          <span><b>${esc(bundle.worldbooks ?? 0)}</b>世界书</span>
          <span><b>${esc(bundle.worldbookEntries ?? 0)}</b>条目</span>
          <span><b>${esc(bundle.cards ?? 0)}</b>人物</span>
          <span><b>${esc(packCount)}</b>素材包</span>
        </div>
      </div>
      <div class="manage-card-actions">
        ${isCurrent ? "" : `<button type="button" class="btn small" data-action="add-bundle" data-id="${esc(id)}" ${state.active ? "" : `disabled title="请先在「书架」页新建或启用一个书架"`}>加入当前书架</button>`}
        <button type="button" class="btn small" data-action="edit-bundle" data-id="${esc(id)}">重命名 / 简介</button>
        <button type="button" class="btn small" data-action="toggle-bundle" data-id="${esc(id)}" aria-expanded="${detailOpen}" ${detailLoading ? "disabled" : ""}>${detailLoading ? "读取中…" : detailOpen ? "收起内容" : "查看内容"}</button>
        <button type="button" class="btn small danger" data-action="delete-bundle" data-id="${esc(id)}">删除书库</button>
      </div>
      ${detailOpen ? renderBundleDetail(bundle) : ""}
    </article>`;
  }

  function renderBundles() {
    const rows = state.bundles.map(renderBundleCard).join("");
    const packTotal = state.bundles.reduce((sum, bundle) => sum + packsForBundle(bundle.id).length, 0);
    const list = rows
      ? `<div class="manage-list">${rows}</div>`
      : emptyHtml("还没有书库。", "请先点上方「导入新剧本」导入世界书/人物卡；转换、保存、加入书架会自动完成。", `<a class="btn small primary" href="#/setup">去导入新剧本</a>`);
    return `<div class="manage-toolbar">
        <div class="manage-toolbar-info"><b>${esc(state.bundles.length)} 个书库</b><span>${esc(packTotal)} 个素材包 · 当前书架：${esc(activeName())}</span></div>
      </div>
      <div class="manage-tools" aria-label="管理书库工具">
        <article class="manage-tool-card">
          <div><b>素材匹配</b><p>给角色、场景、物品配图；自动匹配、头像裁剪与压缩都在本机完成，可随时补充或重配。</p></div>
          <a class="btn small primary" href="#/assets">打开素材匹配</a>
        </article>
        <article class="manage-tool-card">
          <div><b>导入新剧本</b><p>导入世界书 / 人物卡（JSON / PNG / ZIP）；选文件后点一次「分析并下一步」，转换、保存、加入书架会自动完成。</p></div>
          <a class="btn small ghost" href="#/setup">导入新剧本</a>
        </article>
      </div>
      <p class="manage-lead">「加入当前书架」会把书库迁移到当前书架（一个书库只属于一个书架）；删除书库会清理它的素材包与人物图鉴，旧存档保留但失效。</p>
      ${list}`;
  }

  /* ------------------------------ 存档页 ------------------------------ */

  function renderSaves() {
    const rows = state.saves.map((entry) => {
      const latest = entry.latest || {};
      const key = String(entry.key || "");
      const title = latest.scenarioTitle || "未命名开局";
      const points = Array.isArray(entry.savePoints) ? entry.savePoints : [];
      const count = Number.isFinite(Number(entry.saveCount)) ? Number(entry.saveCount) : points.length;
      return `<article class="manage-card manage-save-card">
        <div class="manage-card-main">
          <div class="manage-card-title">
            <b>${esc(title)}</b>
            <span class="manage-badge">${esc(count)} 个存档点</span>
            ${latest.libraryId && !state.libraries.some((library) => library.id === latest.libraryId) ? `<span class="manage-badge warn">旧存档</span>` : ""}
          </div>
          <p class="manage-card-sub">${esc(latest.actorName || "未知角色")} · ${esc(saveShelfLabel(latest))}</p>
          <div class="manage-save-meta">
            <span><i>最新进度</i><b>${esc(formatClock(latest.time))}</b></span>
            <span><i>更新时间</i><b title="${esc(entry.updatedAt || "")}">${esc(formatTime(entry.updatedAt))}</b></span>
          </div>
          <details class="manage-save-points">
            <summary>查看存档点（${points.length}）</summary>
            ${points.length
              ? `<ul>${points.map((point) => `<li><span>${esc(point.label || "存档点")}</span><time>${esc(formatTime(point.savedAt))}</time></li>`).join("")}</ul>`
              : `<p class="data-note">没有存档点记录。</p>`}
          </details>
        </div>
        <div class="manage-card-actions">
          <button type="button" class="btn small danger" data-action="delete-save" data-key="${esc(key)}">删除整组存档</button>
        </div>
      </article>`;
    }).join("");
    const list = rows
      ? `<div class="manage-list">${rows}</div>`
      : emptyHtml("还没有存档。", "进入游戏后会自动创建存档点；删除书库/书架不会删除这里的旧存档。");
    return `<div class="manage-toolbar">
        <div class="manage-toolbar-info"><b>${esc(state.saves.length)} 组存档</b><span>删除后不可恢复；需要保留时请先在「设置」导出备份。</span></div>
      </div>
      <p class="manage-lead">旧存档按开局分组：书架或书库被删除后，存档仍保留在这里，并标记为「已删除书架」或「书库已删除」，但无法从标题页继续。</p>
      ${list}`;
  }

  /* ------------------------------ 审核历史页 ------------------------------ */

  function renderReviewDiff(review) {
    if (!review || typeof review !== "object") return `<p class="data-note">没有人工审核快照。</p>`;
    const changed = Array.isArray(review.changedCharacters) ? review.changedCharacters : [];
    if (!changed.length) return `<p class="data-note">没有人工修改，直接采用自动提取结果。</p>`;
    return `<div class="manage-diff-list">${changed.map((id) => `<details class="manage-diff">
      <summary><b>${esc(id)}</b><span>人工修改</span></summary>
      <div class="manage-diff-columns">
        <div><span class="eyebrow">AUTO / ORIGINAL</span><pre>${esc(pretty(review.original?.[id]))}</pre></div>
        <div><span class="eyebrow">REVIEWED / AFTER</span><pre>${esc(pretty(review.reviewed?.[id]))}</pre></div>
      </div>
    </details>`).join("")}</div>`;
  }

  function renderReviews() {
    const rows = state.reviews.map((item) => {
      const review = item.review && typeof item.review === "object" ? item.review : null;
      const changed = Array.isArray(review?.changedCharacters) ? review.changedCharacters : [];
      return `<article class="manage-card manage-review-card">
        <div class="manage-card-main">
          <div class="manage-card-title">
            <b>${esc(item.bundleName || item.bundleId || "未命名书库")}</b>
            <span class="manage-badge${changed.length ? " scenario" : ""}">${esc(changed.length ? `人工修改 ${changed.length} 个角色` : "未人工修改")}</span>
            <span class="manage-badge muted" title="${esc(item.committedAt || "")}">${esc(formatTime(item.committedAt))}</span>
          </div>
          <p class="manage-card-sub"><code>${esc(item.bundleId || "")}</code></p>
          <div class="manage-review-extraction"><span>自动提取</span><b>${esc(extractionSummary(item.extraction))}</b></div>
          ${renderReviewDiff(review)}
        </div>
      </article>`;
    }).join("");
    const list = rows
      ? `<div class="manage-list">${rows}</div>`
      : emptyHtml("还没有带约束提取记录的书库。", "完成导入剧本并保存书库后，自动提取结果与人工修改差异会出现在这里。");
    return `<div class="manage-toolbar">
        <div class="manage-toolbar-info"><b>${esc(state.reviews.length)} 条审核记录</b><span>跨书库查看自动提取与人工修改差异（只读）。</span></div>
      </div>
      <p class="manage-lead">审核历史来自已保存书库的约束提取记录：自动提取摘要 + 人工修改前后对比；删除书库后对应记录一并移除。</p>
      ${list}`;
  }

  /* ------------------------------ 页面骨架 ------------------------------ */

  function bodyHtml() {
    if (state.tab === "libraries") return renderLibraries();
    if (state.tab === "bundles") return renderBundles();
    if (state.tab === "saves") return renderSaves();
    return renderReviews();
  }

  function shell() {
    return `<section class="manage-view" aria-label="资源与存档">
      <header class="manage-head">
        <div class="manage-head-copy">
          <span class="eyebrow">CONTROL ROOM / RESOURCES &amp; SAVES</span>
          <h1>资源与存档</h1>
          <p>书架 → 管理书库 → 存档：管理书架与书库；素材匹配与导入新剧本都在「管理书库」里，清理旧存档与审核历史也在本页。</p>
        </div>
        <div class="manage-head-actions">
          <button type="button" class="btn small" data-action="refresh" ${state.busy ? "disabled" : ""}>刷新</button>
          <button type="button" class="btn ghost" data-action="back">返回标题</button>
        </div>
      </header>
      <nav class="manage-tabs" role="tablist" aria-label="资源与存档分类">
        ${TABS.map(tabButton).join("")}
      </nav>
      ${statusBar()}
      <div class="manage-body" data-manage-body>
        ${state.loading
          ? `<div class="manage-empty manage-loading"><span class="eyebrow">LOADING</span><b>正在读取资源与存档…</b><p>书架、书库、存档与审核历史都来自本机数据。</p></div>`
          : bodyHtml()}
      </div>
    </section>`;
  }

  function render({ preserveScroll = true } = {}) {
    if (disposed) return;
    const previous = container.querySelector("[data-manage-body]");
    const scrollTop = preserveScroll && previous ? previous.scrollTop : 0;
    container.innerHTML = shell();
    const next = container.querySelector("[data-manage-body]");
    if (next && scrollTop > 0) next.scrollTop = scrollTop;
  }

  /* ------------------------------ 弹窗：新建书架 ------------------------------ */

  function openNewLibraryModal() {
    if (state.busy || disposed) return;
    const modal = openModal({
      eyebrow: "LIBRARY / 书架",
      title: "新建书架",
      desc: "书架用来组织书库；至少保留一个书架。创建后可在「书库」页把书库加入当前书架。",
      body: `<div class="field manage-modal-field">
          <label for="manageNewLibraryName">书架名称</label>
          <input id="manageNewLibraryName" data-new-library-name type="text" maxlength="80" autocomplete="off" spellcheck="false" placeholder="例如：主世界 / 测试书架">
        </div>
        <p class="status" data-modal-status role="status"></p>`,
      actions: `<button type="button" class="btn" data-modal-cancel>取消</button><button type="button" class="btn primary" data-modal-save>创建书架</button>`,
      onMount(wrap, close) {
        const input = wrap.querySelector("[data-new-library-name]");
        const statusNode = wrap.querySelector("[data-modal-status]");
        const saveButton = wrap.querySelector("[data-modal-save]");
        let saving = false;
        const setModalStatus = (text, tone = "") => {
          if (!statusNode) return;
          statusNode.textContent = text;
          statusNode.className = "status" + (tone ? " " + tone : "");
        };
        const submit = async () => {
          if (saving || disposed) return;
          const name = String(input?.value || "").trim();
          if (!name) { setModalStatus("请填写书架名称。", "error"); input?.focus(); return; }
          saving = true;
          if (saveButton) saveButton.disabled = true;
          setModalStatus("正在创建…");
          try {
            await api("/api/libraries", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name }) });
            close();
            await afterMutation(`已新建书架「${name}」。`);
          } catch (error) {
            setModalStatus("创建失败：" + (error?.message || error || "未知错误"), "error");
          } finally {
            saving = false;
            if (saveButton) saveButton.disabled = false;
          }
        };
        wrap.querySelector("[data-modal-cancel]")?.addEventListener("click", close);
        saveButton?.addEventListener("click", () => { void submit(); });
        input?.addEventListener("keydown", (event) => {
          if (event.key === "Enter") { event.preventDefault(); void submit(); }
        });
        window.setTimeout(() => input?.focus(), 30);
      }
    });
    modals.add(modal);
    return modal;
  }

  /* ------------------------------ 弹窗：重命名 / 简介 ------------------------------ */

  function openEditBundleModal(id) {
    if (state.busy || disposed) return;
    const bundle = state.bundles.find((item) => item.id === id);
    if (!bundle) { setStatus("书库不存在，请刷新后重试。", "error"); render(); return; }
    const modal = openModal({
      eyebrow: "BUNDLE / 书库",
      title: "重命名 / 简介",
      desc: "只修改书库的名称与简介；实体、世界书、人物卡、素材包与审核记录保持不变。",
      body: `<div class="field manage-modal-field">
          <label for="manageEditBundleName">书库名称</label>
          <input id="manageEditBundleName" data-edit-bundle-name type="text" maxlength="80" autocomplete="off" spellcheck="false" value="${esc(bundle.name || "")}">
        </div>
        <div class="field manage-modal-field">
          <label for="manageEditBundleDesc">简介（最多 500 字）</label>
          <textarea id="manageEditBundleDesc" data-edit-bundle-desc rows="3" maxlength="500" placeholder="可选：一句话说明这个书库的世界观或用途">${esc(bundle.description || "")}</textarea>
        </div>
        <p class="data-note">书库 ID：<code>${esc(id)}</code></p>
        <p class="status" data-modal-status role="status"></p>`,
      actions: `<button type="button" class="btn" data-modal-cancel>取消</button><button type="button" class="btn primary" data-modal-save>保存修改</button>`,
      onMount(wrap, close) {
        const nameInput = wrap.querySelector("[data-edit-bundle-name]");
        const descInput = wrap.querySelector("[data-edit-bundle-desc]");
        const statusNode = wrap.querySelector("[data-modal-status]");
        const saveButton = wrap.querySelector("[data-modal-save]");
        let saving = false;
        const setModalStatus = (text, tone = "") => {
          if (!statusNode) return;
          statusNode.textContent = text;
          statusNode.className = "status" + (tone ? " " + tone : "");
        };
        const submit = async () => {
          if (saving || disposed) return;
          const name = String(nameInput?.value || "").trim();
          const description = String(descInput?.value || "").trim();
          if (!name) { setModalStatus("书库名称不能为空。", "error"); nameInput?.focus(); return; }
          saving = true;
          if (saveButton) saveButton.disabled = true;
          setModalStatus("正在保存…");
          try {
            await api("/api/bundles/" + encodeURIComponent(id), {
              method: "PATCH",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ name, description })
            });
            detailCache.delete(id);
            close();
            await afterMutation(`已更新书库「${name}」。`);
          } catch (error) {
            setModalStatus("保存失败：" + (error?.message || error || "未知错误"), "error");
          } finally {
            saving = false;
            if (saveButton) saveButton.disabled = false;
          }
        };
        wrap.querySelector("[data-modal-cancel]")?.addEventListener("click", close);
        saveButton?.addEventListener("click", () => { void submit(); });
        nameInput?.addEventListener("keydown", (event) => {
          if (event.key === "Enter") { event.preventDefault(); void submit(); }
        });
        window.setTimeout(() => { nameInput?.focus(); nameInput?.select?.(); }, 30);
      }
    });
    modals.add(modal);
    return modal;
  }

  /* ------------------------------ 操作：书架 ------------------------------ */

  async function removeLibrary(id) {
    if (state.busy || disposed) return;
    const library = state.libraries.find((item) => item.id === id);
    if (!library) { setStatus("书架不存在，请刷新后重试。", "error"); render(); return; }
    if (state.libraries.length <= 1) { setStatus("至少保留一个书架；请先新建书架再删除。", "warn"); render(); return; }
    const name = library.name || library.id;
    const bundleCount = Array.isArray(library.bundles) ? library.bundles.length : (Number(library.count) || 0);
    const isActive = library.id === state.active;
    const message = `删除书架「${name}」及其中的 ${bundleCount} 个书库？书架、书库、素材包与人物图鉴会一并删除（不可恢复）；旧存档保留但失效，可在「存档」中查看或删除。${isActive ? "这是当前书架，删除后会自动切换到其他书架。" : ""}`;
    await runOperation(
      () => api("/api/libraries/" + encodeURIComponent(id), { method: "DELETE" }),
      {
        confirm: () => confirmDialog(message, { title: "删除书架", okText: "删除", danger: true }),
        success: (result) => `已删除书架「${name}」${bundleCount ? `及其 ${bundleCount} 个书库` : ""}；旧存档已保留但失效。${isActive || result?.activeChanged ? "已自动切换到其他书架。" : ""}`
      }
    );
  }

  /* ------------------------------ 操作：书库 ------------------------------ */

  async function addBundleToActive(id) {
    if (state.busy || disposed) return;
    const bundle = state.bundles.find((item) => item.id === id);
    if (!bundle) { setStatus("书库不存在，请刷新后重试。", "error"); render(); return; }
    if (!state.active) { setStatus("当前没有可用书架；请先在「书架」页新建或启用一个书架。", "warn"); render(); return; }
    const target = activeLibrary();
    const targetName = target?.name || state.active;
    await runOperation(
      () => api("/api/libraries/" + encodeURIComponent(state.active) + "/add", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ bundleId: id })
      }),
      {
        success: (result) => {
          const moved = Array.isArray(result?.movedFrom) && result.movedFrom.length ? "（已从原书架迁出）" : "";
          return `已把书库「${bundle.name || id}」加入当前书架「${targetName}」${moved}。`;
        }
      }
    );
  }

  async function removeBundle(id) {
    if (state.busy || disposed) return;
    const bundle = state.bundles.find((item) => item.id === id);
    if (!bundle) { setStatus("书库不存在，请刷新后重试。", "error"); render(); return; }
    const packCount = packsForBundle(id).length;
    const worldbookCount = Number(bundle.worldbooks) || 0;
    const characterCount = Number(bundle.cards) || 0;
    const message = `删除书库「${bundle.name || id}」及其素材？世界书 ${worldbookCount} 本、人物 ${characterCount} 位、素材包 ${packCount} 个与人物图鉴会一并清理；旧存档保留但删除后无法继续，可在「存档」中删除；此操作不可恢复。`;
    await runOperation(
      () => api("/api/bundles/" + encodeURIComponent(id), { method: "DELETE" }),
      {
        confirm: () => confirmDialog(message, { title: "删除书库", okText: "删除", danger: true }),
        success: () => `已删除书库「${bundle.name || id}」及其素材；旧存档已保留但失效。`
      }
    );
  }

  async function toggleBundleDetail(id) {
    if (disposed) return;
    if (state.detail?.id === id) {
      if (state.detail.loading) return;
      // 已成功展开：再点一次收起；读取失败时保留在展开态，点击即重试。
      if (!state.detail.error) {
        state.detail = null;
        render();
        return;
      }
    }
    const cached = detailCache.get(id);
    if (cached) {
      state.detail = { id, loading: false, data: cached, error: "" };
      render();
      return;
    }
    state.detail = { id, loading: true, data: null, error: "" };
    render();
    try {
      const data = await api("/api/bundles/" + encodeURIComponent(id));
      if (disposed) return;
      detailCache.set(id, data);
      if (state.detail?.id === id && state.detail.loading) state.detail = { id, loading: false, data, error: "" };
      render();
    } catch (error) {
      if (disposed) return;
      if (state.detail?.id === id && state.detail.loading) state.detail = { id, loading: false, data: null, error: error?.message || error || "读取失败" };
      render();
    }
  }

  /* ------------------------------ 操作：存档 ------------------------------ */

  async function removeSave(key) {
    if (state.busy || disposed) return;
    if (!key) { setStatus("缺少存档标识，请刷新后重试。", "error"); render(); return; }
    const entry = state.saves.find((item) => item.key === key);
    if (!entry) { setStatus("存档不存在，请刷新后重试。", "error"); render(); return; }
    const latest = entry.latest || {};
    const title = latest.scenarioTitle || "未命名开局";
    const count = Number.isFinite(Number(entry.saveCount)) ? Number(entry.saveCount) : (Array.isArray(entry.savePoints) ? entry.savePoints.length : 0);
    const message = `删除「${title}」的整组存档（${count} 个存档点）？删除后无法恢复；若正在游玩该组，本页不会中断游戏内当前进度。`;
    await runOperation(
      () => api("/api/strict/saves?key=" + encodeURIComponent(key), { method: "DELETE" }),
      {
        confirm: () => confirmDialog(message, { title: "删除整组存档", okText: "删除", danger: true }),
        success: () => `已删除「${title}」的整组存档。`
      }
    );
  }

  /* ------------------------------ 事件委托 ------------------------------ */

  function onClick(event) {
    const target = event.target?.closest?.("[data-action]");
    if (!target || !container.contains(target) || target.disabled) return;
    const action = target.dataset.action;
    const id = target.dataset.id || "";
    switch (action) {
      case "back":
        location.hash = "#/";
        break;
      case "refresh":
        void refreshAndRender();
        break;
      case "tab": {
        const tab = target.dataset.tab || "";
        if (!TABS.some((item) => item.id === tab) || state.tab === tab) return;
        state.tab = tab;
        state.status = null;
        render({ preserveScroll: false });
        break;
      }
      case "new-library":
        openNewLibraryModal();
        break;
      case "activate-library":
        void runOperation(
          () => api("/api/libraries/" + encodeURIComponent(id) + "/activate", { method: "POST" }),
          { success: "已切换当前书架。" }
        );
        break;
      case "delete-library":
        void removeLibrary(id);
        break;
      case "add-bundle":
        void addBundleToActive(id);
        break;
      case "edit-bundle":
        openEditBundleModal(id);
        break;
      case "toggle-bundle":
        void toggleBundleDetail(id);
        break;
      case "delete-bundle":
        void removeBundle(id);
        break;
      case "delete-save":
        void removeSave(target.dataset.key || "");
        break;
      default:
        break;
    }
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    container.removeEventListener("click", onClick);
    for (const modal of modals) {
      try { modal?.close?.(); } catch (_) {}
    }
    modals.clear();
    detailCache.clear();
  }

  container.addEventListener("click", onClick);

  state.loading = true;
  render();
  try {
    await refresh();
  } catch (error) {
    if (!disposed) state.loadError = "读取失败：" + (error?.message || error || "未知错误");
  }
  state.loading = false;
  if (!disposed) render();

  return { dispose };
}
