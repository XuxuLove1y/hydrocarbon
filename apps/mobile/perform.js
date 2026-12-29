// 演绎模式：玩家写剧情脚本，AI 扩写成第三人称成片。
// 独立于 RPG：不读世界书/存档/角色卡，不调判定/终端/行动卡；剧本与成片只存在本机 vmodel.perform.v1。
import { api, toast, friendlyAiError, openModal, confirmDialog, getProviders, providerSummary } from "/ui.js";
import { PERFORM_STORAGE_KEY, hashPerformScript, formatPerformMarkdown } from "/packages/framework/src/perform.js";

const SAVE_DELAY = 320;
let cleanup = null;

function escHtml(value) {
  return String(value ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
}
function uid(prefix = "pf") {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}
function nowIso() { return new Date().toISOString(); }
function clockText(iso) {
  try {
    const d = iso ? new Date(iso) : new Date();
    return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
  } catch (_) { return ""; }
}
function clampInt(value, min, max) {
  const n = Number(value);
  if (!Number.isFinite(n)) return min;
  return Math.min(max, Math.max(min, Math.floor(n)));
}
function sceneLabel(index) {
  const n = ["一", "二", "三", "四", "五", "六", "七", "八", "九", "十", "十一", "十二", "十三", "十四", "十五", "十六", "十七", "十八", "十九", "二十"][index] || String(index + 1);
  return `第${n}幕`;
}
function createScene(index = 0) {
  return { id: uid("sc"), title: sceneLabel(index), script: "", expanded: null, error: "" };
}
function createProject(title = "未命名演绎") {
  const at = nowIso();
  return { id: uid("pj"), title, tone: "", premise: "", createdAt: at, updatedAt: at, scenes: [createScene(0)] };
}
function normalizeExpanded(raw) {
  if (!raw || typeof raw !== "object" || !Array.isArray(raw.beats)) return null;
  const beats = raw.beats.filter((beat) => beat && typeof beat === "object" && beat.text).map((beat) => ({
    type: ["narration", "speech", "thought", "quote"].includes(beat.type) ? beat.type : "narration",
    text: String(beat.text || ""),
    ...(beat.type === "speech" ? { speaker: String(beat.speaker || "角色") } : {})
  }));
  if (!beats.length) return null;
  return {
    title: String(raw.title || "").slice(0, 40),
    beats,
    summary: String(raw.summary || "").slice(0, 200),
    scriptHash: String(raw.scriptHash || ""),
    scriptSnapshot: String(raw.scriptSnapshot || ""),
    expandedAt: String(raw.expandedAt || ""),
    stats: raw.stats && typeof raw.stats === "object" ? { chars: Number(raw.stats.chars) || 0, paragraphs: Number(raw.stats.paragraphs) || beats.length, issues: Array.isArray(raw.stats.issues) ? raw.stats.issues : [] } : {},
    warning: String(raw.warning || "")
  };
}
function normalizeProject(raw) {
  if (!raw || typeof raw !== "object") return null;
  const scenes = (Array.isArray(raw.scenes) ? raw.scenes : []).filter((scene) => scene && typeof scene === "object").map((scene, index) => ({
    id: String(scene.id || uid("sc")),
    title: String(scene.title || sceneLabel(index)),
    script: String(scene.script || ""),
    expanded: normalizeExpanded(scene.expanded),
    error: String(scene.error || "")
  }));
  if (!scenes.length) scenes.push(createScene(0));
  return {
    id: String(raw.id || uid("pj")),
    title: String(raw.title || "未命名演绎"),
    tone: String(raw.tone || ""),
    premise: String(raw.premise || ""),
    createdAt: String(raw.createdAt || nowIso()),
    updatedAt: String(raw.updatedAt || nowIso()),
    scenes
  };
}
function loadStore() {
  try {
    const raw = JSON.parse(localStorage.getItem(PERFORM_STORAGE_KEY) || "null");
    const projects = (Array.isArray(raw?.projects) ? raw.projects : []).map(normalizeProject).filter(Boolean);
    if (!projects.length) {
      const project = createProject();
      return { version: 1, activeId: project.id, projects: [project] };
    }
    const activeId = projects.some((item) => item.id === raw?.activeId) ? raw.activeId : projects[0].id;
    return { version: 1, activeId, projects };
  } catch (_) {
    const project = createProject();
    return { version: 1, activeId: project.id, projects: [project] };
  }
}
function isDirty(scene) {
  if (!scene?.expanded) return false;
  return scene.expanded.scriptHash !== hashPerformScript(scene.script || "");
}
function sceneStatusText(scene) {
  if (!scene) return "";
  if (scene.error) return `上次扩写失败：${scene.error}`;
  if (scene.expanded && isDirty(scene)) return "脚本已改，成片可能过期；点「重写本幕」重新扩写。";
  if (scene.expanded) {
    const chars = scene.expanded.stats?.chars || [...(scene.expanded.beats || []).map((b) => b.text).join("")].length;
    const paras = scene.expanded.beats?.length || 0;
    return `本幕已成片：${chars} 字 · ${paras} 段${scene.expanded.warning ? " · 建议重写" : ""}`;
  }
  return "尚未扩写；写完脚本后点「AI 扩写本幕」。";
}

export async function mountPerform(app) {
  let destroyed = false;
  const store = loadStore();
  let state = {
    store,
    activeId: store.activeId,
    selectedSceneId: store.activeId ? (store.projects.find((p) => p.id === store.activeId)?.scenes?.[0]?.id || "") : "",
    readerIndex: 0,
    busy: false,
    busySceneId: "",
    error: "",
    providerConfigured: false,
    providerText: "模型：检查中…",
    savedAt: "",
    saveTimer: 0
  };

  const project = () => state.store.projects.find((item) => item.id === state.activeId) || state.store.projects[0];
  const scene = () => {
    const p = project();
    return p?.scenes?.find((item) => item.id === state.selectedSceneId) || p?.scenes?.[0] || null;
  };
  const selectScene = (id) => {
    const p = project();
    if (!p?.scenes?.some((item) => item.id === id)) return;
    if (state.busy) { toast("本幕正在扩写，等它完成再切换。", "error"); return; }
    state.selectedSceneId = id;
    state.readerIndex = 0;
  };
  const persist = (immediate = true) => {
    const p = project();
    if (p) p.updatedAt = nowIso();
    try { localStorage.setItem(PERFORM_STORAGE_KEY, JSON.stringify(state.store)); state.savedAt = clockText(); } catch (_) {}
    if (immediate && state.saveTimer) { window.clearTimeout(state.saveTimer); state.saveTimer = 0; }
  };
  const scheduleSave = () => {
    if (state.saveTimer) window.clearTimeout(state.saveTimer);
    state.saveTimer = window.setTimeout(() => {
      state.saveTimer = 0;
      if (destroyed) return;
      persist(true);
      updateFooter();
    }, SAVE_DELAY);
  };

  try {
    const providerData = await getProviders().catch(() => ({ providers: [] }));
    const summary = providerSummary(providerData);
    state.providerConfigured = Boolean(summary.configured);
    state.providerText = `模型：${summary.text || "未配置"}`;
  } catch (_) {
    state.providerConfigured = false;
    state.providerText = "模型：未配置";
  }
  if (destroyed) return () => {};

  function beatHtml(beat, index, total) {
    if (!beat) return "";
    if (beat.type === "speech") {
      return `<div class="pf-beat pf-beat-speech" data-pf-beat="${index}">
        <div class="pf-speaker">${escHtml(beat.speaker || "角色")}</div>
        <div class="pf-line">${escHtml(beat.text)}</div>
      </div>`;
    }
    if (beat.type === "thought") return `<div class="pf-beat pf-beat-thought" data-pf-beat="${index}">${escHtml(beat.text)}</div>`;
    if (beat.type === "quote") return `<div class="pf-beat pf-beat-quote" data-pf-beat="${index}">${escHtml(beat.text)}</div>`;
    return `<div class="pf-beat pf-beat-narration" data-pf-beat="${index}">${escHtml(beat.text)}</div>`;
  }

  function readerHtml() {
    const s = scene();
    if (state.busy && state.busySceneId === s?.id) {
      return `<div class="pf-reader-state pf-busy"><span class="pf-busy-tag">EXPANDING</span><b>AI 正在扩写本幕…</b><p>读脚本 → 写此刻 → 校对第三人称与节奏；通常 20–60 秒。</p><div class="pf-scan"><i></i></div></div>`;
    }
    if (!s?.expanded) {
      if (s?.error) {
        return `<div class="pf-reader-state pf-error"><span class="pf-busy-tag">ERROR</span><b>本幕还没有成片</b><p>${escHtml(s.error)}</p><button type="button" class="btn primary" data-pf="expand">再试一次</button></div>`;
      }
      return `<div class="pf-reader-state pf-empty"><span class="pf-empty-mark">演</span><b>成片会出现在这里</b><p>在左边写下这一幕的剧情脚本——谁来了、发生了什么、说了什么、停在哪个画面。AI 会按你的主线把它扩写成第三人称成片，不改结局、不掷骰。</p><span class="pf-empty-hint">示例：雨夜，林夏回到旧城区，在便利店门口遇见周衡。两人都没带伞。周衡：「你还是老样子。」林夏没接话。</span></div>`;
    }
    const beats = s.expanded.beats || [];
    const index = clampInt(state.readerIndex, 0, Math.max(0, beats.length - 1));
    state.readerIndex = index;
    return `<div class="pf-stage">
      ${beatHtml(beats[index], index, beats.length)}
      ${s.expanded.warning ? `<div class="pf-warning">${escHtml(s.expanded.warning)}</div>` : ""}
    </div>`;
  }

  function footerText() {
    const s = scene();
    if (!s) return "";
    if (state.busy) return "AI 正在扩写本幕…";
    const saved = state.savedAt ? ` · 已保存 ${state.savedAt}` : "";
    return sceneStatusText(s) + saved;
  }

  function template() {
    const p = project();
    const s = scene();
    const scenes = p?.scenes || [];
    const tabs = scenes.map((item, index) => `<button type="button" class="pf-scene-tab ${item.id === s?.id ? "is-on" : ""}" data-pf-scene="${escHtml(item.id)}" ${state.busy ? "disabled" : ""}><span>${escHtml(item.title || sceneLabel(index))}</span>${item.expanded ? `<i class="pf-scene-dot ${isDirty(item) ? "is-dirty" : ""}" aria-hidden="true"></i>` : ""}</button>`).join("");
    const expanded = s?.expanded;
    const dirty = s ? isDirty(s) : false;
    const expandLabel = state.busy ? "扩写中…" : expanded ? (dirty ? "重写本幕（脚本已改）" : "重写本幕") : "AI 扩写本幕";
    return `<section class="view perform-view" data-perform>
      <header class="pf-head">
        <div class="pf-head-copy">
          <span class="eyebrow">PERFORM / 演绎模式</span>
          <h1>演绎 <small>你写脚本，AI 扩写成片</small></h1>
          <p>独立于 RPG：不掷骰、不判定、不导入世界书、不接终端；剧本与成片只存在本机。</p>
        </div>
        <div class="pf-head-actions">
          <span class="pf-provider ${state.providerConfigured ? "ok" : "warn"}" title="${escHtml(state.providerText)}">${escHtml(state.providerText)}</span>
          <button type="button" class="btn ghost small" data-pf="projects">我的演绎</button>
          <button type="button" class="btn ghost small" data-pf="new">新建</button>
          <a class="btn ghost small" href="#/">返回标题</a>
        </div>
      </header>
      ${state.providerConfigured ? "" : `<div class="pf-provider-warn">还没配置模型，脚本可以先写并自动保存；扩写前请先到 <a class="inline-link" href="#/settings">设置 → 云端模型</a> 填 Key 并保存启用。</div>`}
      <div class="pf-grid">
        <section class="pf-pane pf-script-pane" aria-label="剧本">
          <div class="pf-meta-row">
            <input class="pf-title-input" data-pf-field="title" maxlength="40" placeholder="给这个故事起个名字" value="${escHtml(p?.title || "")}" aria-label="演绎标题">
            <input class="pf-tone-input" data-pf-field="tone" maxlength="40" placeholder="基调（可选）：雨夜 / 克制 / 轻喜剧" value="${escHtml(p?.tone || "")}" aria-label="基调">
          </div>
          <details class="pf-bible">
            <summary>${p?.premise ? "设定 / 角色（已填）" : "设定 / 角色（可选）"}</summary>
            <textarea data-pf-field="premise" maxlength="2000" rows="3" placeholder="世界观、人物关系、语气、不能出现的东西……可留空，AI 只按本幕脚本扩写。">${escHtml(p?.premise || "")}</textarea>
          </details>
          <div class="pf-scene-row">
            <div class="pf-scene-tabs" role="tablist" aria-label="分幕">${tabs}</div>
            <button type="button" class="pf-add-scene" data-pf="add-scene" ${state.busy ? "disabled" : ""}>＋ 新分幕</button>
          </div>
          <div class="pf-script-head">
            <label for="pfScript">本幕剧情脚本</label>
            <small>写你希望发生的事：动作、对白、氛围、结尾；AI 负责扩写，不改你的主线。成片默认第三人称。</small>
          </div>
          <textarea id="pfScript" class="pf-script" data-pf-script spellcheck="false" placeholder="示例：&#10;雨夜，林夏回到旧城区，在便利店门口遇见周衡。两人都没带伞。&#10;&#10;周衡：「你还是老样子。」&#10;林夏没接话。&#10;&#10;结尾：周衡把伞递过去，林夏没有接，转身走进雨里。">${escHtml(s?.script || "")}</textarea>
          <div class="pf-script-foot">
            <span class="pf-status" data-pf-status>${escHtml(footerText())}</span>
            <div class="pf-script-actions">
              <button type="button" class="btn ghost small" data-pf="delete-scene" ${(p?.scenes?.length || 0) <= 1 || state.busy ? "disabled" : ""}>删除本幕</button>
              <button type="button" class="btn primary" data-pf="expand" data-pf-expand ${state.busy || !String(s?.script || "").trim() ? "disabled" : ""}>${escHtml(expandLabel)}</button>
            </div>
          </div>
        </section>
        <section class="pf-pane pf-reader-pane" aria-label="成片">
          <header class="pf-reader-head">
            <div class="pf-reader-title">
              <span class="eyebrow">成片 / SCENE</span>
              <h2 data-pf-reader-title>${escHtml(expanded?.title || (s?.title || "尚未扩写"))}</h2>
            </div>
            <div class="pf-reader-tools">
              <button type="button" class="pf-nav-btn" data-pf="prev" aria-label="上一拍" ${expanded ? "" : "disabled"}>‹</button>
              <span class="pf-progress" data-pf-progress>—</span>
              <button type="button" class="pf-nav-btn" data-pf="next" aria-label="下一拍" ${expanded ? "" : "disabled"}>›</button>
              <button type="button" class="btn ghost small" data-pf="copy" ${expanded ? "" : "disabled"}>复制本幕</button>
              <button type="button" class="btn ghost small" data-pf="export" ${p?.scenes?.some((item) => item.expanded) ? "" : "disabled"}>导出成片</button>
            </div>
          </header>
          <div class="pf-reader" data-pf-reader tabindex="0" role="region" aria-label="成片阅读区">${readerHtml()}</div>
          <footer class="pf-reader-foot">
            <span data-pf-reader-hint>${expanded ? "点击成片继续 · ←/→ 翻拍" : "等待本幕成片"}</span>
            <span data-pf-reader-meta data-pf-reader-meta>${expanded ? escHtml((expanded.stats?.chars || 0) + " 字 · " + expanded.beats.length + " 段") : ""}</span>
          </footer>
        </section>
      </div>
    </section>`;
  }

  function paintReader() {
    const s = scene();
    const expanded = s?.expanded;
    const beats = expanded?.beats || [];
    if (state.busy && state.busySceneId === s?.id) {
      state.readerIndex = 0;
    } else if (beats.length) {
      state.readerIndex = clampInt(state.readerIndex, 0, beats.length - 1);
    } else {
      state.readerIndex = 0;
    }
    const reader = app.querySelector("[data-pf-reader]");
    if (reader) {
      reader.innerHTML = readerHtml();
      reader.scrollTop = 0;
      reader.classList.toggle("is-clickable", Boolean(expanded && beats.length && !state.busy));
      reader.classList.toggle("is-speech", beats[state.readerIndex]?.type === "speech");
    }
    const titleEl = app.querySelector("[data-pf-reader-title]");
    if (titleEl) titleEl.textContent = expanded?.title || s?.title || "尚未扩写";
    const prog = app.querySelector("[data-pf-progress]");
    if (prog) prog.textContent = beats.length && !state.busy ? `${state.readerIndex + 1} / ${beats.length}` : "—";
    const hint = app.querySelector("[data-pf-reader-hint]");
    if (hint) hint.textContent = state.busy ? "AI 正在扩写…" : expanded ? (state.readerIndex >= beats.length - 1 ? "本幕完 · 可继续写下一幕" : "点击成片继续 · ←/→ 翻拍") : "等待本幕成片";
    const meta = app.querySelector("[data-pf-reader-meta]");
    if (meta) meta.textContent = expanded ? `${expanded.stats?.chars || 0} 字 · ${beats.length} 段` : "";
    app.querySelectorAll("[data-pf='prev']").forEach((btn) => { btn.disabled = !expanded || state.busy || state.readerIndex <= 0; });
    app.querySelectorAll("[data-pf='next']").forEach((btn) => { btn.disabled = !expanded || state.busy || state.readerIndex >= beats.length - 1; });
    app.querySelectorAll("[data-pf='copy']").forEach((btn) => { btn.disabled = !expanded || state.busy; });
    app.querySelectorAll("[data-pf='export']").forEach((btn) => { btn.disabled = state.busy || !project()?.scenes?.some((item) => item.expanded); });
  }

  function updateFooter() {
    const s = scene();
    const p = project();
    const status = app.querySelector("[data-pf-status]");
    if (status) status.textContent = footerText();
    const expand = app.querySelector("[data-pf-expand]");
    if (expand) {
      const expanded = s?.expanded;
      const dirty = s ? isDirty(s) : false;
      expand.textContent = state.busy ? "扩写中…" : expanded ? (dirty ? "重写本幕（脚本已改）" : "重写本幕") : "AI 扩写本幕";
      expand.disabled = state.busy || !String(s?.script || "").trim();
    }
    const del = app.querySelector("[data-pf='delete-scene']");
    if (del) del.disabled = state.busy || (p?.scenes?.length || 0) <= 1;
    app.querySelectorAll("[data-pf='add-scene']").forEach((btn) => { btn.disabled = state.busy; });
    app.querySelectorAll("[data-pf-scene]").forEach((btn) => { btn.disabled = state.busy; });
  }

  function render() {
    if (destroyed) return;
    app.innerHTML = template();
    paintReader();
  }

  async function expandCurrent() {
    if (state.busy) return;
    const p = project();
    const s = scene();
    if (!p || !s) return;
    if (!String(s.script || "").trim()) { toast("先写下本幕的剧情脚本，再让 AI 扩写。", "error"); return; }
    if (!state.providerConfigured) {
      toast("还没配置模型：请先到「设置 → 云端模型」填 API Key 并保存启用。", "error");
      const status = app.querySelector("[data-pf-status]");
      if (status) status.textContent = "还没配置模型：请先到「设置 → 云端模型」填 API Key 并保存启用。";
      return;
    }
    persist(true);
    state.error = "";
    state.busy = true;
    state.busySceneId = s.id;
    state.readerIndex = 0;
    s.error = "";
    render();
    const index = p.scenes.findIndex((item) => item.id === s.id);
    const previous = p.scenes.slice(0, Math.max(0, index)).map((item) => ({
      title: item.title,
      summary: item.expanded?.summary || "",
      ending: item.expanded?.beats?.length ? item.expanded.beats.slice(-2).map((beat) => beat.text).join(" ").slice(-260) : "",
      script: item.expanded ? "" : String(item.script || "").slice(0, 300)
    }));
    try {
      const response = await api("/api/perform/expand", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          project: { title: p.title, tone: p.tone, premise: p.premise },
          scene: { title: s.title, script: s.script },
          index,
          total: p.scenes.length,
          previous
        })
      });
      if (destroyed) return;
      const expanded = normalizeExpanded(response?.scene);
      if (!expanded) throw new Error("AI 返回的成片为空");
      const current = p.scenes.find((item) => item.id === s.id);
      if (current) {
        current.expanded = expanded;
        current.error = "";
        current.scriptHash = expanded.scriptHash || hashPerformScript(current.script);
      }
      state.busy = false;
      state.busySceneId = "";
      state.readerIndex = 0;
      persist(true);
      render();
      const warning = expanded.warning;
      toast(warning ? "本幕已扩写，但还有问题，建议重写本幕。" : "本幕已扩写。", warning ? "error" : "");
    } catch (error) {
      if (destroyed) return;
      state.busy = false;
      state.busySceneId = "";
      const current = p.scenes.find((item) => item.id === s.id);
      const message = friendlyAiError(error, "AI 扩写失败");
      if (current) current.error = message;
      persist(true);
      render();
      toast(message, "error");
    }
  }

  function nextBeat() {
    const s = scene();
    const beats = s?.expanded?.beats || [];
    if (!beats.length || state.busy) return;
    if (state.readerIndex >= beats.length - 1) { toast("本幕已到结尾；可写下一幕或重写本幕。"); return; }
    state.readerIndex += 1;
    paintReader();
  }
  function prevBeat() {
    const s = scene();
    const beats = s?.expanded?.beats || [];
    if (!beats.length || state.busy) return;
    if (state.readerIndex <= 0) return;
    state.readerIndex -= 1;
    paintReader();
  }

  function currentMarkdown() {
    const p = project();
    const s = scene();
    if (!p || !s?.expanded) return "";
    return formatPerformMarkdown({ title: p.title, tone: p.tone, scenes: [{ title: s.title, expanded: s.expanded }] });
  }
  function allMarkdown() {
    const p = project();
    if (!p) return "";
    return formatPerformMarkdown(p);
  }
  async function copyText(text, okMessage = "已复制") {
    if (!text) { toast("还没有可复制的内容。", "error"); return; }
    try {
      if (navigator.clipboard?.writeText) { await navigator.clipboard.writeText(text); toast(okMessage); return; }
    } catch (_) {}
    try {
      const area = document.createElement("textarea");
      area.value = text;
      area.style.position = "fixed";
      area.style.opacity = "0";
      document.body.appendChild(area);
      area.select();
      const ok = document.execCommand("copy");
      area.remove();
      toast(ok ? okMessage : "复制失败，请长按选择。", ok ? "" : "error");
    } catch (_) { toast("复制失败，请长按选择。", "error"); }
  }
  function exportMarkdown() {
    const p = project();
    const md = allMarkdown();
    if (!md || !p?.scenes?.some((item) => item.expanded)) { toast("还没有成片；先扩写至少一幕。", "error"); return; }
    try {
      const blob = new Blob([md], { type: "text/markdown;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      const safe = String(p.title || "演绎成片").replace(/[\\/:*?"<>|]+/g, " ").trim().slice(0, 40) || "演绎成片";
      link.href = url;
      link.download = `${safe}.md`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 4000);
      toast("已导出 Markdown；若浏览器没有自动下载，可用「复制本幕 / 导出」手动保存。");
    } catch (_) { toast("导出失败，请改用「复制本幕」。", "error"); }
  }

  function newProject() {
    const current = project();
    if (current && !current.premise && !current.tone && current.scenes.every((item) => !item.expanded && !String(item.script || "").trim())) {
      toast("当前就是空白演绎，直接写吧。");
      app.querySelector("[data-pf-field='title']")?.focus();
      return;
    }
    const p = createProject();
    state.store.projects.unshift(p);
    state.store.activeId = p.id;
    state.activeId = p.id;
    state.selectedSceneId = p.scenes[0].id;
    state.readerIndex = 0;
    persist(true);
    render();
    toast("已新建演绎；先写标题和第一幕脚本。");
    app.querySelector("[data-pf-field='title']")?.focus();
  }

  function deleteCurrentScene() {
    const p = project();
    const s = scene();
    if (!p || !s || p.scenes.length <= 1 || state.busy) return;
    confirmDialog(`删除「${s.title}」？本幕脚本与成片会一起删除（不影响其他分幕）。`, { title: "删除本幕", okText: "删除", danger: true }).then((ok) => {
      if (!ok) return;
      const at = p.scenes.findIndex((item) => item.id === s.id);
      p.scenes.splice(at, 1);
      p.scenes.forEach((item, index) => {
        if (/^第[一二三四五六七八九十]+幕$/.test(item.title) || /^第\d+幕$/.test(item.title)) item.title = sceneLabel(index);
      });
      const next = p.scenes[Math.min(at, p.scenes.length - 1)];
      state.selectedSceneId = next.id;
      state.readerIndex = 0;
      persist(true);
      render();
      toast("已删除本幕。");
    });
  }

  function openProjects() {
    persist(true);
    const rows = state.store.projects.map((p) => {
      const expandedCount = p.scenes.filter((item) => item.expanded).length;
      const active = p.id === state.activeId;
      return `<div class="pf-proj-row ${active ? "is-active" : ""}">
        <button type="button" class="pf-proj-open" data-pf-open="${escHtml(p.id)}"><b>${escHtml(p.title || "未命名演绎")}</b><small>${p.scenes.length} 幕 · ${expandedCount} 幕已成片 · ${clockText(p.updatedAt)}</small></button>
        <button type="button" class="pf-proj-del" data-pf-del="${escHtml(p.id)}" data-sfx="none" aria-label="删除演绎">删除</button>
      </div>`;
    }).join("");
    openModal({
      eyebrow: "PERFORM / 演绎",
      title: "我的演绎",
      desc: "剧本与成片只保存在本机，独立于 RPG 存档；删除不可恢复。",
      body: rows ? `<div class="pf-proj-list">${rows}</div>` : `<p class="data-note">还没有演绎。</p>`,
      onMount(wrap, close) {
        wrap.addEventListener("click", async (event) => {
          const open = event.target.closest?.("[data-pf-open]");
          if (open) {
            const id = open.dataset.pfOpen;
            const target = state.store.projects.find((item) => item.id === id);
            if (!target) return;
            state.activeId = id;
            state.store.activeId = id;
            state.selectedSceneId = target.scenes[0]?.id || "";
            state.readerIndex = 0;
            persist(true);
            close();
            render();
            return;
          }
          const del = event.target.closest?.("[data-pf-del]");
          if (del) {
            const id = del.dataset.pfDel;
            const target = state.store.projects.find((item) => item.id === id);
            if (!target) return;
            close();
            const ok = await confirmDialog(`删除演绎「${target.title || "未命名演绎"}」？它的剧本与成片会一起删除，不可恢复。`, { title: "删除演绎", okText: "删除", danger: true });
            if (!ok) return;
            state.store.projects = state.store.projects.filter((item) => item.id !== id);
            if (!state.store.projects.length) {
              const project = createProject();
              state.store.projects.push(project);
              state.store.activeId = project.id;
            }
            if (!state.store.projects.some((item) => item.id === state.activeId)) state.activeId = state.store.projects[0].id;
            state.activeId = state.store.activeId;
            const active = project();
            state.selectedSceneId = active?.scenes?.[0]?.id || "";
            state.readerIndex = 0;
            persist(true);
            render();
            toast("已删除演绎。");
          }
        });
      }
    });
  }

  const onInput = (event) => {
    const el = event.target;
    if (!(el instanceof HTMLElement)) return;
    if (el.matches("[data-pf-script]")) {
      const s = scene();
      if (s) s.script = el.value;
      scheduleSave();
      updateFooter();
      return;
    }
    if (el.matches("[data-pf-field]")) {
      const p = project();
      if (!p) return;
      const field = el.dataset.pfField;
      if (field === "title") p.title = el.value;
      else if (field === "tone") p.tone = el.value;
      else if (field === "premise") p.premise = el.value;
      scheduleSave();
    }
  };

  const onClick = (event) => {
    const target = event.target;
    if (!(target instanceof Element)) return;
    const inView = target.closest(".perform-view");
    if (!inView) return;
    const sceneTab = target.closest("[data-pf-scene]");
    if (sceneTab && inView.contains(sceneTab)) {
      selectScene(sceneTab.dataset.pfScene);
      render();
      return;
    }
    if (target.closest("[data-pf-reader]") && !target.closest("button, a, input, textarea, select")) {
      nextBeat();
      return;
    }
    const action = target.closest("[data-pf]")?.dataset.pf;
    if (!action) return;
    if (action === "projects") { openProjects(); return; }
    if (action === "new") { newProject(); return; }
    if (action === "add-scene") {
      if (state.busy) return;
      const p = project();
      const next = createScene(p.scenes.length);
      p.scenes.push(next);
      state.selectedSceneId = next.id;
      state.readerIndex = 0;
      persist(true);
      render();
      app.querySelector("[data-pf-script]")?.focus();
      return;
    }
    if (action === "delete-scene") { deleteCurrentScene(); return; }
    if (action === "expand") { void expandCurrent(); return; }
    if (action === "prev") { prevBeat(); return; }
    if (action === "next") { nextBeat(); return; }
    if (action === "copy") { void copyText(currentMarkdown(), "本幕成片已复制。"); return; }
    if (action === "export") { exportMarkdown(); return; }
  };

  const onKeydown = (event) => {
    if (document.querySelector(".modal")) return;
    const el = event.target;
    if (el instanceof HTMLElement && /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName)) return;
    if (!app.querySelector(".perform-view")) return;
    if (event.key === "ArrowRight") { event.preventDefault(); nextBeat(); }
    else if (event.key === "ArrowLeft") { event.preventDefault(); prevBeat(); }
  };

  const flush = () => {
    if (state.saveTimer) { window.clearTimeout(state.saveTimer); state.saveTimer = 0; }
    try { persist(true); } catch (_) {}
  };
  const onVisibility = () => { if (document.visibilityState === "hidden") flush(); };

  app.addEventListener("input", onInput);
  app.addEventListener("click", onClick);
  app.addEventListener("keydown", onKeydown);
  window.addEventListener("pagehide", flush);
  document.addEventListener("visibilitychange", onVisibility);

  render();
  const warn = app.querySelector(".pf-provider-warn");
  if (warn && !state.providerConfigured) { /* 保留提示，不自动弹 */ }

  cleanup = () => {
    destroyed = true;
    try { document.body.classList.remove("kb-open"); } catch (_) {}
    flush();
    app.removeEventListener("input", onInput);
    app.removeEventListener("click", onClick);
    app.removeEventListener("keydown", onKeydown);
    window.removeEventListener("pagehide", flush);
    document.removeEventListener("visibilitychange", onVisibility);
  };
  return cleanup;
}
