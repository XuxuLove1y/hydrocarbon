// 烃 / 移动版 M2 — 素材匹配（沿用桌面端设计逻辑）
// 自动匹配（文件名 / 素材包名 / 描述）→ 未匹配手动绑定 / 按描述匹配 → 差分与头像自动裁剪 → 压缩入库 → 懒加载。
// 复用 /apps/web/offline/offline-assets.js 引擎；新 UI 独立实现，不复用旧 media 页面 DOM/CSS。
import { $, esc, api, toast, confirmDialog, getProviders } from "/ui.js";
import { matchEntity } from "/packages/assets/src/visual-asset.js";
import { resolveAssetAvatar } from "/apps/web/features/avatar-directory.js";

const CATEGORY_LABEL = { environment: "场景包", character: "人物包", item: "物品包" };
const CATEGORY_ORDER = ["environment", "character", "item"];
const CATEGORY_KINDS = {
  environment: ["location", "event", "world"],
  character: ["character"],
  item: ["item", "weapon", "ability"]
};
const ROLES = ["scene", "icon", "portrait", "map", "background", "emblem", "image", "unknown"];

function categoryRole(category) { return category === "environment" ? "scene" : category === "item" ? "icon" : "portrait"; }
function safeId(value, fallback = "asset") {
  const id = String(value || "").toLowerCase().replace(/[^a-z0-9_-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 48);
  return id || fallback + "-" + Math.random().toString(36).slice(2, 8);
}
function imagesSizeText(images) {
  let chars = 0;
  for (const set of Object.values(images || {})) {
    for (const value of Object.values(set || {})) {
      if (typeof value === "string" && value.startsWith("data:image/")) chars += value.length;
    }
  }
  return chars ? ` 图片已压缩至约 ${(chars * 0.75 / 1048576).toFixed(1)}MB。` : "";
}
function readFileDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ""));
    reader.onerror = () => reject(new Error("读取文件失败：" + (file?.name || "")));
    reader.readAsDataURL(file);
  });
}

export async function mountAssetMatcher(container, { onBack, embedded = false, onDone = null } = {}) {
  if (!container) return null;
  let bootData = null;
  let entities = [];
  let libraryId = "";
  let bundleId = "";
  let libraryName = "";
  let bundleName = "";
  const state = {
    category: "character",
    packName: "",
    description: "",
    selectedFiles: [],
    archiveName: "",
    status: "",
    statusTone: "",
    analyzing: false,
    saving: false,
    saved: false,
    assets: [],
    images: {},
    characterAssets: [],
    characterImages: {},
    characterUnresolved: [],
    autoAvatars: 0,
    packs: [],
    showDetails: false,
    showPacks: false,
    showMore: false
  };
  const suggested = state.category === "character";

  container.innerHTML = `<section class="assets-view ${embedded ? "is-embedded" : ""}">
    <header class="assets-head">
      <div>
        <span class="eyebrow">ASSETS / 素材匹配</span>
        <h1>素材匹配</h1>
        <p>建议只导入人物包；场景与物品可稍后在「更多素材」补充。自动匹配、头像裁剪与压缩都会在本机完成。</p>
      </div>
      <a class="btn ghost" href="#/" data-assets-back>返回标题</a>
    </header>
    <div class="assets-crumbs" data-assets-crumbs>正在读取书架与书库…</div>
    <div class="assets-tabs" role="tablist">
      <button type="button" class="asset-tab" data-asset-cat="environment" hidden>场景包</button>
      <button type="button" class="asset-tab on" data-asset-cat="character">人物包</button>
      <button type="button" class="asset-tab" data-asset-cat="item" hidden>物品包</button>
      <button type="button" class="link-btn asset-more-btn" data-assets-more>更多素材（场景 / 物品）</button>
      <span class="asset-match-pill" data-match-pill>已匹配 0 · 未匹配 0</span>
    </div>
    <div class="assets-grid">
      <div class="assets-left">
        <section class="panel">
          <div class="asset-pack-form">
            <div class="asset-upload-hint" data-upload-hint>人物包：选择 ZIP 或人物图片，建议只导入人物包。</div>
            <div class="asset-file-row">
              <label class="btn small primary asset-file-btn"><span data-file-label-text>选择人物包</span><input type="file" data-pack-files multiple accept=".zip,image/png,image/jpeg,image/webp" hidden></label>
              <span class="asset-file-name" data-file-name>未选择文件</span>
              <button type="button" class="btn small" data-analyze>分析并匹配</button>
              <button type="button" class="btn small" data-clear>清空</button>
            </div>
            <details class="asset-extra">
              <summary>包名与描述（可选）</summary>
              <div class="field-row" style="margin-top:5px">
                <div class="field"><label for="assetPackName">素材包名</label><input id="assetPackName" data-pack-name placeholder="留空默认使用文件名"></div>
                <div class="field"><label for="assetPackDesc">描述</label><input id="assetPackDesc" data-pack-desc placeholder="例如：角色立绘 / 场景地图"></div>
              </div>
            </details>
            <p class="status" data-asset-status></p>
          </div>
          <button type="button" class="link-btn asset-saved-toggle" data-assets-toggle-packs>查看已保存素材包（3）</button>
        </section>
        <section class="panel assets-saved" data-saved-panel hidden>
          <div class="asset-section-head"><span>已保存素材包</span><em data-pack-count>0</em></div>
          <div data-pack-list><p class="data-note">正在读取…</p></div>
        </section>
      </div>
      <div class="assets-right">
        <section class="panel asset-list-panel">
          <div class="asset-scroll" data-asset-scroll></div>
        </section>
        <footer class="assets-footer">
          <span class="status" data-save-status></span>
          <div class="assets-footer-actions">
            ${onDone ? `<button type="button" class="btn" data-assets-skip>跳过素材，继续</button>` : `<button type="button" class="btn" data-assets-back>返回标题</button>`}
            <button type="button" class="btn primary" data-save disabled>保存素材包</button>
          </div>
        </footer>
      </div>
    </div>
  </section>`;

  const nodes = {
    crumbs: container.querySelector("[data-assets-crumbs]"),
    status: container.querySelector("[data-asset-status]"),
    saveStatus: container.querySelector("[data-save-status]"),
    packList: container.querySelector("[data-pack-list]"),
    packCount: container.querySelector("[data-pack-count]"),
    scroll: container.querySelector("[data-asset-scroll]"),
    save: container.querySelector("[data-save]"),
    analyze: container.querySelector("[data-analyze]"),
    matchPill: container.querySelector("[data-match-pill]"),
    fileName: container.querySelector("[data-file-name]"),
    fileLabel: container.querySelector("[data-file-label-text]"),
    uploadHint: container.querySelector("[data-upload-hint]"),
    savedPanel: container.querySelector("[data-saved-panel]"),
    savedToggle: container.querySelector("[data-assets-toggle-packs]"),
    moreBtn: container.querySelector("[data-assets-more]")
  };

  function setStatus(text, tone = "") {
    state.status = text || "";
    state.statusTone = tone;
    if (nodes.status) { nodes.status.textContent = state.status; nodes.status.className = "status" + (tone ? " " + tone : ""); }
  }
  function setSaveStatus(text, tone = "") {
    if (nodes.saveStatus) { nodes.saveStatus.textContent = text || ""; nodes.saveStatus.className = "status" + (tone ? " " + tone : ""); }
  }

  function pool() { return entities.filter((entity) => (CATEGORY_KINDS[state.category] || []).includes(entity.kind)); }
  function entityOptions(selected = "", emptyLabel = "未绑定 / 自定义") {
    const rows = [`<option value="">${esc(emptyLabel)}</option>`];
    for (const entity of pool()) rows.push(`<option value="${esc(entity.id)}" data-kind="${esc(entity.kind)}" ${entity.id === selected ? "selected" : ""}>${esc(entity.name)} · ${esc(entity.kind)}</option>`);
    return rows.join("");
  }
  function entityKind(entityId, fallback = "unknown") { return entities.find((item) => item.id === entityId)?.kind || fallback; }
  function entityName(entityId) { return entities.find((item) => item.id === entityId)?.name || ""; }
  function packNameValue() {
    const explicit = container.querySelector("[data-pack-name]")?.value.trim() || state.packName;
    if (explicit) return explicit;
    return String(state.archiveName || "").replace(/\.[^.]+$/, "") || "";
  }

  async function loadPacks() {
    try {
      const qs = new URLSearchParams();
      if (libraryId) qs.set("libraryId", libraryId);
      if (bundleId) qs.set("bundleId", bundleId);
      const data = await api("/api/asset-packs" + (qs.toString() ? "?" + qs.toString() : ""));
      state.packs = Array.isArray(data.packs) ? data.packs : [];
    } catch (_) { state.packs = []; }
    renderPacks();
  }

  function renderPacks() {
    const packs = state.packs;
    if (nodes.packCount) nodes.packCount.textContent = String(packs.length);
    if (nodes.savedToggle) nodes.savedToggle.textContent = state.showPacks ? "收起已保存素材包" : `查看已保存素材包（${packs.length}）`;
    if (nodes.savedPanel) nodes.savedPanel.hidden = !state.showPacks;
    if (!nodes.packList) return;
    if (!packs.length) { nodes.packList.innerHTML = `<p class="data-note">还没有素材包。</p>`; return; }
    nodes.packList.innerHTML = CATEGORY_ORDER.map((category) => {
      const rows = packs.filter((pack) => pack.category === category);
      if (!rows.length) return "";
      return `<div class="saved-pack-group"><span class="saved-pack-cat">${esc(CATEGORY_LABEL[category])}</span>${rows.map((pack) => {
        const count = category === "character" ? `${pack.characterCount ?? 0} 人` : `${pack.assetCount ?? 0} 图`;
        return `<div class="saved-pack-row ${pack.isBase ? "is-base" : ""}">
          <div class="saved-pack-info"><b>${esc(pack.name || pack.id)}</b><small>${esc(count)}${pack.isBase ? " · 全局基础包" : ""}</small></div>
          ${pack.isBase ? `<span class="pack-lock">不可删除</span>` : `<button type="button" class="link-btn" data-delete-pack="${esc(pack.id)}">删除</button>`}
        </div>`;
      }).join("")}</div>`;
    }).join("");
    nodes.packList.querySelectorAll("[data-delete-pack]").forEach((button) => button.addEventListener("click", async () => {
      const pack = state.packs.find((item) => item.id === button.dataset.deletePack);
      if (!pack) return;
      const ok = await confirmDialog(`删除素材包「${pack.name || pack.id}」？已保存的图片会从本机移除。`, { title: "删除素材包", okText: "删除", danger: true });
      if (!ok) return;
      try {
        await api("/api/asset-packs/delete", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ libraryId: pack.libraryId || libraryId, bundleId: pack.bundleId || bundleId, category: pack.category, id: pack.id }) });
        toast("素材包已删除", "ok");
        await loadPacks();
      } catch (error) { setStatus("删除失败：" + error.message, "error"); }
    }));
  }

  function matchedRows() {
    if (state.category === "character") {
      return state.characterAssets.map((asset) => {
        const imgs = state.characterImages[asset.id] || {};
        const avatar = resolveAssetAvatar(asset);
        const thumb = imgs.base ? `<img src="${esc(imgs.base)}" alt="">` : (avatar.type === "image" || avatar.type === "silhouette" ? `<img class="${avatar.type === "silhouette" ? "silhouette" : ""}" src="${esc(avatar.file)}" alt="">` : `<span class="text-avatar">${esc(avatar.text || "?")}</span>`);
        const auto = imgs.avatar && asset.visual?.avatar?.auto === true;
        return `<div class="asset-row" data-char-row="${esc(asset.id)}">
          <div class="asset-thumb">${thumb}</div>
          <div class="asset-file"><b>${esc(asset.name || asset.id)}</b><span>基础立绘 ${imgs.base ? "有" : "缺失"} · 头像 ${imgs.avatar ? (auto ? "已自动裁剪" : "有") : "剪影兜底"} · 差分 ${asset.visual?.variants?.length || 0}</span></div>
          <span class="asset-kind">人物</span>
          <button type="button" class="icon-btn" data-remove-char="${esc(asset.id)}" aria-label="移除">×</button>
        </div>`;
      }).join("");
    }
    return state.assets.filter((asset) => asset.entityId).map((asset) => `<div class="asset-row" data-visual-row="${esc(asset.id)}">
      <div class="asset-thumb">${state.images[asset.id] ? `<img src="${esc(state.images[asset.id])}" alt="">` : "—"}</div>
      <div class="asset-file"><b>${esc(asset.file || asset.label || asset.id)}</b><span>${esc(asset.entityKind || "")} · 匹配 ${Math.round((asset.match?.score || 0) * 100)}% · 差分 ${asset.variants?.length || 0}</span></div>
      <select data-row-entity aria-label="绑定实体">${entityOptions(asset.entityId)}</select>
      <select data-row-role aria-label="素材类型">${ROLES.map((role) => `<option value="${role}" ${role === (asset.role || categoryRole(state.category)) ? "selected" : ""}>${role}</option>`).join("")}</select>
      <button type="button" class="icon-btn" data-remove-visual="${esc(asset.id)}" aria-label="移除">×</button>
    </div>`).join("");
  }

  function unresolvedRows() {
    if (state.category === "character") {
      return state.characterUnresolved.map((item, index) => `<div class="asset-row unresolved" data-char-unresolved="${index}">
        <div class="asset-thumb">${item.dataUrl ? `<img src="${esc(item.dataUrl)}" alt="">` : "—"}</div>
        <div class="asset-file"><b>${esc(item.file)}</b><input data-desc placeholder="添加描述，例如：角色立绘" value="${esc(item.description || "")}"></div>
        <div class="asset-row-controls">
          <select data-entity aria-label="目标角色">${entityOptions(item.entityId, "选择目标角色")}</select>
          <select data-target aria-label="绑定类型"><option value="base" ${item.target !== "avatar" ? "selected" : ""}>基础立绘</option><option value="avatar" ${item.target === "avatar" ? "selected" : ""}>头像</option></select>
          <button type="button" class="btn small primary" data-bind-char="${index}">绑定</button>
        </div>
      </div>`).join("");
    }
    return state.assets.filter((asset) => !asset.entityId).map((asset) => `<div class="asset-row unresolved" data-visual-unresolved="${esc(asset.id)}">
      <div class="asset-thumb">${state.images[asset.id] ? `<img src="${esc(state.images[asset.id])}" alt="">` : "—"}</div>
      <div class="asset-file"><b>${esc(asset.file || asset.label || asset.id)}</b><input data-desc placeholder="添加描述后可按描述匹配" value="${esc(asset.description || "")}"></div>
      <div class="asset-row-controls">
        <select data-entity aria-label="绑定实体">${entityOptions("")}</select>
        <select data-role aria-label="素材类型">${ROLES.map((role) => `<option value="${role}" ${role === (asset.role || categoryRole(state.category)) ? "selected" : ""}>${role}</option>`).join("")}</select>
        <button type="button" class="btn small" data-match-desc="${esc(asset.id)}">按描述匹配</button>
        <button type="button" class="btn small primary" data-bind-visual="${esc(asset.id)}">入库</button>
        <button type="button" class="icon-btn" data-ignore-visual="${esc(asset.id)}" aria-label="忽略">×</button>
      </div>
    </div>`).join("");
  }

  function render() {
    const isChar = state.category === "character";
    container.querySelectorAll("[data-asset-cat]").forEach((button) => {
      button.hidden = button.dataset.assetCat !== "character" && !state.showMore;
      button.classList.toggle("on", button.dataset.assetCat === state.category);
    });
    if (nodes.moreBtn) nodes.moreBtn.textContent = state.showMore ? "收起更多素材" : "更多素材（场景 / 物品）";
    if (nodes.crumbs && libraryId && bundleId) nodes.crumbs.innerHTML = `<span>书架</span><b>${esc(libraryName || libraryId)}</b><i>→</i><span>书库</span><b>${esc(bundleName || bundleId)}</b><i>→</i><span>素材包</span><b>${esc(CATEGORY_LABEL[state.category])}</b>`;
    if (nodes.savedPanel) nodes.savedPanel.hidden = !state.showPacks;
    if (nodes.savedToggle) nodes.savedToggle.textContent = state.showPacks ? "收起已保存素材包" : `查看已保存素材包（${state.packs.length}）`;
    if (nodes.uploadHint) nodes.uploadHint.textContent = isChar ? "人物包：选择 ZIP 或人物图片；建议只导入人物包，场景/物品可稍后在「更多素材」补充。" : `可选素材：${CATEGORY_LABEL[state.category]}；不属于主线流程，可稍后补充。`;
    if (nodes.fileLabel) nodes.fileLabel.textContent = isChar ? "选择人物包" : `选择${CATEGORY_LABEL[state.category]}`;
    const matchedCount = isChar ? state.characterAssets.length : state.assets.filter((asset) => asset.entityId).length;
    const unresolvedCount = isChar ? state.characterUnresolved.length : state.assets.filter((asset) => !asset.entityId).length;
    if (nodes.matchPill) nodes.matchPill.textContent = `已匹配 ${matchedCount} · 未匹配 ${unresolvedCount}`;
    const hasData = isChar ? (state.characterAssets.length + state.characterUnresolved.length > 0) : state.assets.length > 0;
    const rows = matchedRows();
    const unresolved = unresolvedRows();
    if (nodes.scroll) {
      if (!hasData) {
        nodes.scroll.innerHTML = `<div class="asset-empty-state">
          <span class="eyebrow">${isChar ? "CHARACTER PACK" : "OPTIONAL PACK"}</span>
          <b>${isChar ? "导入人物包" : `导入${esc(CATEGORY_LABEL[state.category])}`}</b>
          <p>${isChar ? "选择 ZIP 或人物图片 → 自动匹配角色 → 自动裁剪头像并压缩。保存后游戏内即可看到立绘与头像。" : "选择 ZIP 或图片 → 自动匹配实体；未匹配项可在明细中手动绑定。"}</p>
          ${isChar ? `<small>建议只导入人物包；场景包/物品包属于可选素材。</small>` : `<small>这不是必做步骤，可点「跳过素材，继续」。</small>`}
        </div>`;
      } else if (!state.showDetails) {
        const size = imagesSizeText(isChar ? state.characterImages : state.images);
        nodes.scroll.innerHTML = `<div class="asset-summary-card">
          <div class="asset-summary-head"><span class="eyebrow">MATCHED</span><b>${isChar ? `${matchedCount} 个人物已匹配` : `已匹配 ${matchedCount} 个素材`}</b></div>
          <div class="asset-summary-stats">
            <span><b>${matchedCount}</b><small>已匹配</small></span>
            <span><b>${isChar ? state.autoAvatars : Math.max(0, matchedCount)}</b><small>${isChar ? "头像自动裁剪" : "可用"}</small></span>
            <span><b>${unresolvedCount}</b><small>未匹配</small></span>
          </div>
          <p>${isChar ? "未匹配文件可进入明细手动绑定；已匹配人物已自动裁剪头像。" : "未匹配项可按描述匹配或手动选择实体。"}${size}</p>
          <button type="button" class="btn small" data-assets-details>查看 / 调整匹配（${matchedCount + unresolvedCount} 项）</button>
        </div>`;
      } else {
        nodes.scroll.innerHTML = `
          <button type="button" class="link-btn asset-details-toggle" data-assets-details>收起匹配明细</button>
          <div class="asset-section-head"><span>已匹配 / 待确认</span><em>${matchedCount}</em></div>
          <div class="asset-rows">${rows || `<p class="asset-empty">还没有匹配结果。</p>`}</div>
          <div class="asset-section-head"><span>未匹配 / 仍可入库</span><em>${unresolvedCount}</em></div>
          <div class="asset-rows">${unresolved || `<p class="asset-empty">${matchedCount ? "没有未匹配项。" : "等待分析结果。"}</p>`}</div>`;
      }
      nodes.scroll.querySelector("[data-assets-details]")?.addEventListener("click", () => { state.showDetails = !state.showDetails; render(); });
    }
    bindRows();
    if (nodes.fileName) nodes.fileName.textContent = state.selectedFiles.length ? state.selectedFiles.map((file) => file.name).join("、") : "未选择文件";
    if (nodes.analyze) {
      nodes.analyze.disabled = state.analyzing || state.saving;
      nodes.analyze.textContent = state.analyzing ? "分析中…" : (isChar ? "分析并匹配" : `分析并匹配${CATEGORY_LABEL[state.category]}`);
    }
    const canSave = !state.analyzing && !state.saving && !state.saved && (isChar ? state.characterAssets.length > 0 : state.assets.length > 0);
    if (nodes.save) {
      if (state.saved && typeof onDone === "function") { nodes.save.disabled = false; nodes.save.textContent = "继续：结束处理"; }
      else { nodes.save.disabled = !canSave; nodes.save.textContent = state.saving ? "正在保存…" : state.saved ? "已保存" : (isChar ? "保存人物包" : "保存素材包"); }
    }
    setStatus(state.status, state.statusTone);
  }

  function bindRows() {
    const scroll = nodes.scroll;
    if (!scroll) return;
    scroll.querySelectorAll("[data-remove-char]").forEach((button) => button.addEventListener("click", () => {
      const id = button.dataset.removeChar;
      state.characterAssets = state.characterAssets.filter((asset) => asset.id !== id);
      delete state.characterImages[id];
      state.saved = false;
      render();
    }));
    scroll.querySelectorAll("[data-remove-visual]").forEach((button) => button.addEventListener("click", () => {
      state.assets = state.assets.filter((asset) => asset.id !== button.dataset.removeVisual);
      state.saved = false;
      render();
    }));
    scroll.querySelectorAll("[data-visual-row]").forEach((row) => {
      const asset = state.assets.find((item) => item.id === row.dataset.visualRow);
      if (!asset) return;
      row.querySelector("[data-row-entity]")?.addEventListener("change", (event) => {
        const option = event.target.selectedOptions[0];
        asset.entityId = event.target.value;
        asset.entityName = option?.textContent?.split(" · ")[0] || "";
        asset.entityKind = option?.dataset?.kind || "unknown";
        asset.match = asset.entityId ? { entityId: asset.entityId, entityName: asset.entityName, entityKind: asset.entityKind, score: 1, method: "manual" } : { entityId: "", entityName: "", entityKind: "unknown", score: 0, method: "none" };
        state.saved = false;
        render();
      });
      row.querySelector("[data-row-role]")?.addEventListener("change", (event) => { asset.role = event.target.value; state.saved = false; });
    });
    // 未匹配人物：手动绑定
    scroll.querySelectorAll("[data-char-unresolved]").forEach((row) => {
      const item = state.characterUnresolved[Number(row.dataset.charUnresolved)];
      if (!item) return;
      row.querySelector("[data-desc]")?.addEventListener("input", (event) => { item.description = event.target.value; });
      row.querySelector("[data-entity]")?.addEventListener("change", (event) => {
        item.entityId = event.target.value;
        if (!item.entityId && item.description) {
          const match = matchEntity(item.description, entities.filter((entity) => entity.kind === "character"), packNameValue(), []);
          if (match) item.entityId = match.entityId;
        }
      });
      row.querySelector("[data-target]")?.addEventListener("change", (event) => { item.target = event.target.value; });
      row.querySelector("[data-bind-char]")?.addEventListener("click", () => {
        if (!item.entityId) {
          const value = row.querySelector("[data-entity]")?.value || "";
          if (value) item.entityId = value;
          else if (item.description) {
            const match = matchEntity(item.description, entities.filter((entity) => entity.kind === "character"), packNameValue(), []);
            if (match) item.entityId = match.entityId;
          }
        }
        item.target = row.querySelector("[data-target]")?.value || "base";
        bindCharacter(item);
      });
    });
    // 未匹配视觉：手动绑定 / 按描述匹配 / 忽略
    scroll.querySelectorAll("[data-visual-unresolved]").forEach((row) => {
      const asset = state.assets.find((item) => item.id === row.dataset.visualUnresolved);
      if (!asset) return;
      row.querySelector("[data-desc]")?.addEventListener("input", (event) => { asset.description = event.target.value; });
      row.querySelector("[data-entity]")?.addEventListener("change", (event) => {
        const value = event.target.value;
        if (value) bindVisual(asset, value);
      });
      row.querySelector("[data-role]")?.addEventListener("change", (event) => { asset.role = event.target.value; });
      row.querySelector("[data-match-desc]")?.addEventListener("click", () => {
        const text = String(asset.description || "").trim();
        if (!text) { setStatus("先填写这个文件的描述。", "error"); return; }
        const match = matchEntity(text, pool(), packNameValue(), []);
        if (!match) { setStatus("还没有根据描述匹配到实体，可以继续补充描述，或直接选择实体。", "warn"); return; }
        bindVisual(asset, match.entityId);
      });
      row.querySelector("[data-bind-visual]")?.addEventListener("click", () => {
        const value = row.querySelector("[data-entity]")?.value || "";
        if (!value) { setStatus("请先选择要绑定的实体，或使用「按描述匹配」。", "error"); return; }
        asset.role = row.querySelector("[data-role]")?.value || asset.role || categoryRole(state.category);
        bindVisual(asset, value);
      });
      row.querySelector("[data-ignore-visual]")?.addEventListener("click", () => {
        state.assets = state.assets.filter((item) => item.id !== asset.id);
        state.saved = false;
        render();
      });
    });
  }

  function bindVisual(asset, entityId) {
    const entity = entities.find((item) => item.id === entityId);
    if (!entity) { setStatus("目标实体不存在。", "error"); return; }
    asset.entityId = entity.id;
    asset.entityName = entity.name;
    asset.entityKind = entity.kind;
    asset.match = { entityId: entity.id, entityName: entity.name, entityKind: entity.kind, score: 1, method: "manual" };
    asset.role = asset.role || categoryRole(state.category);
    state.saved = false;
    setStatus(`已绑定：${asset.file || asset.label} → ${entity.name}`, "ok");
    render();
  }

  function bindCharacter(item) {
    const entity = entities.find((entry) => entry.id === item.entityId);
    if (!entity) { setStatus("先为未识别人物选择目标角色。", "error"); return; }
    const target = item.target === "avatar" ? "avatar" : "base";
    let asset = state.characterAssets.find((entry) => entry.id === entity.id || entry.name === entity.name);
    if (!asset) {
      asset = {
        schemaVersion: 1,
        id: entity.id,
        bundleId,
        name: entity.name,
        description: { summary: entity.name + "的人物素材" },
        visual: { enabled: true, base: { file: "", transparent: true }, avatar: { file: "", text: "", transparent: true }, expressions: [], poses: [], variants: [] },
        source: { provider: "zip-manual" }
      };
      state.characterAssets.push(asset);
      state.characterImages[asset.id] = {};
    }
    state.characterImages[asset.id] = state.characterImages[asset.id] || {};
    if (state.characterImages[asset.id][target]) { setStatus(`${entity.name} 已经有${target === "avatar" ? "头像" : "基础立绘"}，未覆盖。`, "warn"); return; }
    state.characterImages[asset.id][target] = item.dataUrl;
    asset.visual.enabled = true;
    asset.visual[target] = { ...(asset.visual[target] || {}), file: "", transparent: true, ...(target === "avatar" ? { text: "", auto: false } : {}) };
    state.characterUnresolved = state.characterUnresolved.filter((entry) => entry !== item);
    state.saved = false;
    setStatus(`已把 ${item.file} 绑定为 ${entity.name} 的${target === "avatar" ? "头像" : "基础立绘"}。`, "ok");
    render();
  }

  async function analyze() {
    if (state.analyzing || state.saving) return;
    const files = state.selectedFiles;
    if (!files.length) { setStatus("请选择素材 ZIP 或图片。", "error"); return; }
    state.analyzing = true;
    state.saved = false;
    setStatus(state.category === "character" ? "分析中，正在压缩并自动裁剪头像…（大包可能需要几十秒）" : "分析中，正在压缩并自动匹配…");
    setSaveStatus("");
    render();
    try {
      const zip = files.find((file) => file.name.toLowerCase().endsWith(".zip"));
      const imageFiles = files.filter((file) => file !== zip && (file.type.startsWith("image/") || /\.(png|jpe?g|webp)$/i.test(file.name)));
      state.archiveName = zip?.name || files[0]?.name || "";
      if (state.category === "character") {
        if (!zip && !imageFiles.length) throw new Error("人物包请选择人物图片或 ZIP 压缩包（PNG/JPEG/WebP）。");
        const payload = { entities, bundleId, packName: packNameValue() || "人物包", description: state.description };
        if (zip) payload.zip = await readFileDataUrl(zip);
        if (imageFiles.length) payload.files = [];
        for (const file of imageFiles) payload.files.push({ name: file.name, dataUrl: await readFileDataUrl(file) });
        const data = await api("/api/character-assets/preview", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) });
        state.characterAssets = data.assets || [];
        state.characterImages = data.images || {};
        state.characterUnresolved = (data.unresolved || []).map((item) => ({ ...item, description: "", entityId: "", target: "base" }));
        state.autoAvatars = Number(data.autoAvatars) || 0;
        const withAvatar = state.characterAssets.filter((asset) => state.characterImages[asset.id]?.avatar).length;
        setStatus(`人物包分析完成：${state.characterAssets.length} 个人物，头像自动裁剪 ${state.autoAvatars} 个${withAvatar > state.autoAvatars ? `（共 ${withAvatar} 个有头像）` : ""}。${state.characterUnresolved.length ? "未匹配文件可进入明细手动绑定。" : ""}`, "ok");
      } else {
        const payload = { entities, bundleId, category: state.category, packName: packNameValue(), description: state.description };
        if (zip) payload.zip = await readFileDataUrl(zip);
        else {
          payload.files = [];
          for (const file of imageFiles) payload.files.push({ name: file.name, dataUrl: await readFileDataUrl(file) });
        }
        const data = await api("/api/visual-assets/preview", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) });
        state.assets = (data.assets || []).map((asset) => ({ ...asset, description: asset.description || "", role: asset.role || categoryRole(state.category) }));
        state.images = data.images || {};
        const matched = state.assets.filter((asset) => asset.entityId).length;
        setStatus(`自动匹配完成：已匹配 ${matched}，未匹配 ${state.assets.length - matched}。${state.assets.length - matched ? "未匹配项可进入明细按描述匹配或手动绑定。" : ""}`, "ok");
      }
    } catch (error) {
      setStatus("分析失败：" + error.message, "error");
    } finally {
      state.analyzing = false;
      state.showDetails = false;
      render();
    }
  }

  async function savePack() {
    if (state.saving || state.saved) return;
    state.saving = true;
    setSaveStatus("正在保存素材包…");
    render();
    try {
      const archiveName = state.selectedFiles.find((file) => file.name.toLowerCase().endsWith(".zip"))?.name || state.selectedFiles[0]?.name || "";
      if (state.category === "character") {
        if (!state.characterAssets.length) throw new Error("没有可保存的人物素材。");
        for (const asset of state.characterAssets) {
          if (!state.characterImages[asset.id]?.base) throw new Error((asset.name || asset.id) + " 缺少基础立绘，不能保存");
          asset.bundleId = bundleId;
        }
        const packId = "character-pack-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 6);
        const packName = packNameValue() || "人物包";
        const packImages = {};
        for (const asset of state.characterAssets) packImages[asset.id] = state.characterImages[asset.id] || {};
        await api("/api/asset-packs", {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ libraryId, bundleId, category: "character", archiveName, pack: { schemaVersion: 1, id: packId, name: packName, description: state.description, libraryId, bundleId, characters: state.characterAssets }, images: packImages })
        });
        const auto = state.characterAssets.filter((asset) => state.characterImages[asset.id]?.avatar && asset.visual?.avatar?.auto === true).length;
        state.saved = true;
        state.characterUnresolved = [];
        setSaveStatus(`已保存人物包「${packName}」：${state.characterAssets.length} 个人物入库（头像 ${state.characterAssets.filter((asset) => state.characterImages[asset.id]?.avatar).length}/${state.characterAssets.length}，自动裁剪 ${auto} 个）。${imagesSizeText(packImages)}`, "ok");
        toast("人物包已保存", "ok");
      } else {
        if (!state.assets.length) throw new Error("没有可保存的素材。");
        const packId = state.category + "-pack-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 6);
        const packName = packNameValue() || archiveName.replace(/\.[^.]+$/, "") || "素材包";
        const packAssets = state.assets.map((asset) => {
          const label = String(asset.description || asset.label || asset.file?.replace(/\.[^.]+$/, "") || "素材").trim();
          const { description, ...rest } = asset;
          return { ...rest, label, entityId: asset.entityId || "", entityName: asset.entityName || "", entityKind: asset.entityKind || "unknown", role: asset.role || categoryRole(state.category), match: asset.match || { entityId: "", entityName: "", entityKind: "unknown", score: 0, method: "none" } };
        });
        await api("/api/asset-packs", {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ libraryId, bundleId, category: state.category, archiveName, images: state.images, pack: { schemaVersion: 1, id: packId, name: packName, description: state.description, libraryId, bundleId, category: state.category, assets: packAssets } })
        });
        const matched = packAssets.filter((asset) => asset.entityId).length;
        state.saved = true;
        setSaveStatus(`已保存「${packName}」：${packAssets.length} 个素材（匹配 ${matched}，按文件名/描述入库 ${packAssets.length - matched}）。${imagesSizeText(state.images)}`, "ok");
        toast("素材包已保存", "ok");
      }
      await loadPacks();
    } catch (error) {
      setSaveStatus("保存失败：" + error.message, "error");
    } finally {
      state.saving = false;
      render();
    }
  }

  function clearSelection() {
    state.selectedFiles = [];
    state.archiveName = "";
    state.assets = [];
    state.images = {};
    state.characterAssets = [];
    state.characterImages = {};
    state.characterUnresolved = [];
    state.autoAvatars = 0;
    state.saved = false;
    state.showDetails = false;
    setStatus("");
    setSaveStatus("");
    const input = container.querySelector("[data-pack-files]");
    if (input) input.value = "";
    render();
  }

  // ---------- 事件 ----------
  container.querySelectorAll("[data-asset-cat]").forEach((button) => button.addEventListener("click", () => {
    if (state.category === button.dataset.assetCat) return;
    state.category = button.dataset.assetCat;
    clearSelection();
  }));
  nodes.moreBtn?.addEventListener("click", () => {
    state.showMore = !state.showMore;
    if (!state.showMore && state.category !== "character") { state.category = "character"; clearSelection(); }
    else render();
  });
  nodes.savedToggle?.addEventListener("click", () => { state.showPacks = !state.showPacks; render(); });
  container.querySelector("[data-assets-skip]")?.addEventListener("click", () => { if (typeof onDone === "function") onDone(); });
  container.querySelector("[data-pack-files]")?.addEventListener("change", (event) => {
    state.selectedFiles = [...(event.target.files || [])];
    state.archiveName = state.selectedFiles[0]?.name || "";
    state.saved = false;
    render();
  });
  container.querySelector("[data-pack-name]")?.addEventListener("input", (event) => { state.packName = event.target.value; });
  container.querySelector("[data-pack-desc]")?.addEventListener("input", (event) => { state.description = event.target.value; });
  nodes.analyze?.addEventListener("click", () => { void analyze(); });
  container.querySelector("[data-clear]")?.addEventListener("click", clearSelection);
  nodes.save?.addEventListener("click", () => {
    if (state.saved && typeof onDone === "function") { onDone(); return; }
    void savePack();
  });
  container.querySelectorAll("[data-assets-back]").forEach((node) => node.addEventListener("click", (event) => {
    event.preventDefault();
    if (typeof onBack === "function") onBack();
    else location.hash = "#/";
  }));

  // ---------- 初始化 ----------
  try {
    bootData = await api("/api/strict/bootstrap");
    libraryId = bootData.library?.id || "";
    bundleId = bootData.bundle?.id || "";
    libraryName = bootData.library?.name || "";
    bundleName = bootData.bundle?.name || "";
    entities = Array.isArray(bootData.entities) ? bootData.entities : [];
    if (!libraryId || !bundleId) {
      if (nodes.crumbs) nodes.crumbs.textContent = "还没导入剧本：请先导入世界书/人物卡，并加入书架。";
      setStatus("请先完成「导入剧本」第 2 步（选文件 → 分析并下一步，会自动转换并加入书架），再匹配素材。", "warn");
      nodes.analyze.disabled = true;
      render();
      return { dispose() {} };
    }
    if (nodes.crumbs) nodes.crumbs.innerHTML = `<span>书架</span><b>${esc(libraryName || libraryId)}</b><i>→</i><span>书库</span><b>${esc(bundleName || bundleId)}</b><i>→</i><span>素材包</span><b>${esc(CATEGORY_LABEL[state.category])}</b>`;
    await loadPacks();
    render();
    setSaveStatus(onDone ? "选择文件并分析；也可以跳过素材，继续完成处理。" : "先选择文件并分析；也可直接返回标题。");
  } catch (error) {
    if (nodes.crumbs) nodes.crumbs.textContent = "读取书架/书库失败：" + error.message;
    setStatus("初始化失败：" + error.message, "error");
  }
  return { dispose() {} };
}
