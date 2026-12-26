// 烃 / 移动版 M4 — 设置页「自定义音乐与场景绑定」面板。
// 独立离线实现：音频文件存本机 IndexedDB（coal-e-mobile-music），绑定/手动选曲存 localStorage；
// 播放与解析由 /audio.js 统一负责；不引入桌面 music-settings.js / 服务端。
import {
  getMusicState,
  listMusicTracks,
  refreshMusicLibrary,
  saveCustomMusicFile,
  deleteCustomMusicTrack,
  setManualMusicTrack,
  bindMusicMood,
  bindMusicScene,
  unbindMusicScene,
  previewMusicTrack,
  stopMusicPreview,
  onAudioChange
} from "/audio.js";

const esc = (value) => String(value ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const escAttr = esc;
const MAX_UPLOAD_BYTES = 30 * 1024 * 1024;
const MOOD_KEYS = ["field", "tense", "battle", "heroic", "sad"];
const MOOD_LABELS = { field: "探索", tense: "紧张", battle: "战斗", heroic: "昂扬", sad: "感伤" };
const DEFAULT_LABELS = { field: "探索 · 日常 / 原野", tense: "紧张", battle: "战斗", heroic: "昂扬", sad: "感伤" };

const TEMPLATE = `<section class="panel music-settings-card" data-music-settings>
  <header class="music-head">
    <div class="music-head-title">
      <span class="panel-tag">AUDIO / CUSTOM MUSIC</span>
      <h2>自定义音乐与场景绑定</h2>
    </div>
    <span class="music-count" data-music-count>自定义 0 首</span>
  </header>
  <p class="panel-sub">上传的曲目只保存在本机（IndexedDB，离线可用）；手动选曲覆盖场景 / 氛围绑定，切回「自动」后按当前场景与氛围解析。</p>
  <div class="music-now" data-music-now>
    <div class="music-now-text">
      <span class="music-now-kicker">NOW PLAYING</span>
      <b data-music-now-label>当前：—</b>
      <small data-music-now-source>自动解析：—</small>
      <small data-music-now-context>上下文：—</small>
      <small class="music-warning" data-music-warning hidden></small>
    </div>
    <button type="button" class="music-mini-button primary" data-music-preview-current>试听</button>
  </div>
  <p class="status" data-music-status role="status" aria-live="polite"></p>
  <div class="music-grid">
    <div class="music-col">
      <div class="music-block">
        <div class="music-block-head"><b>音乐曲目</b><small>无手动选曲时按场景 / 氛围自动解析</small></div>
        <div class="music-field-row">
          <label class="music-label" for="musicManualSelect">当前曲目</label>
          <select id="musicManualSelect" data-music-manual aria-label="音乐曲目"></select>
        </div>
      </div>
      <div class="music-block">
        <div class="music-block-head"><b>场景绑定</b><small>优先于氛围绑定；精确匹配，忽略大小写与首尾空格</small></div>
        <form class="music-scene-form" data-music-scene-form>
          <input type="text" data-music-scene-name list="musicSceneCandidates" maxlength="80" placeholder="场景名，如：冷库" aria-label="场景名称" autocomplete="off">
          <select data-music-scene-track aria-label="场景绑定曲目"></select>
          <button type="submit" class="music-mini-button primary" data-music-scene-add>绑定</button>
        </form>
        <datalist id="musicSceneCandidates" data-music-scene-candidates></datalist>
        <div class="music-bind-list" data-music-scene-bindings></div>
      </div>
      <div class="music-block">
        <div class="music-block-head"><b>氛围绑定</b><small>场景未命中时，按当前叙事氛围选择曲目</small></div>
        <div class="music-bind-list" data-music-mood-bindings></div>
      </div>
    </div>
    <div class="music-col">
      <div class="music-block">
        <div class="music-block-head"><b>自定义曲目</b><small>MP3 / WAV / OGG / M4A / FLAC · 单首 ≤30MB</small></div>
        <div class="music-upload-row">
          <input type="file" data-music-upload accept=".mp3,.wav,.ogg,.m4a,.flac,audio/mpeg,audio/wav,audio/ogg,audio/mp4,audio/flac" multiple hidden>
          <button type="button" class="music-mini-button primary" data-music-upload-button>上传音乐文件</button>
          <span class="music-upload-note" data-music-upload-note>保存在本机，不上传服务器</span>
        </div>
        <div class="music-track-list" data-music-custom-list></div>
      </div>
    </div>
  </div>
</section>`;

function formatSize(bytes) {
  const n = Number(bytes) || 0;
  if (n >= 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(1)} MB`;
  if (n >= 1024) return `${Math.round(n / 1024)} KB`;
  return `${n} B`;
}

function formatKind(type) {
  const map = { "audio/mpeg": "MP3", "audio/wav": "WAV", "audio/ogg": "OGG", "audio/mp4": "M4A", "audio/flac": "FLAC" };
  return map[String(type || "").toLowerCase()] || String(type || "AUDIO").replace(/^audio\//, "").toUpperCase();
}

function formatDate(stamp) {
  const n = Number(stamp) || 0;
  if (!n) return "";
  try {
    const d = new Date(n);
    const p = (v) => String(v).padStart(2, "0");
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
  } catch (_) { return ""; }
}

function trackLabelOf(key) {
  if (!key) return "";
  return listMusicTracks().find((track) => track.key === key)?.label || key;
}

function describeSource(info) {
  if (!info) return "默认曲目";
  if (info.source === "manual") return "手动选曲";
  if (info.source === "scene") return `场景绑定「${info.scene}」`;
  if (info.source === "mood") return `氛围绑定「${MOOD_LABELS[info.mood] || info.mood}」`;
  return info.mood === "title" ? "标题默认" : "默认曲目";
}

function optionsHtml(tracks, { placeholder = "", includeDefault = false, defaultLabel = "", selected = "" } = {}) {
  const parts = [];
  if (placeholder) parts.push(`<option value="">${escAttr(placeholder)}</option>`);
  if (includeDefault) parts.push(`<option value="">默认（${escAttr(defaultLabel)}）</option>`);
  const custom = tracks.filter((track) => track.custom);
  const builtin = tracks.filter((track) => track.builtin);
  if (custom.length) {
    parts.push(`<optgroup label="自定义曲目">${custom.map((track) => `<option value="${escAttr(track.key)}"${track.key === selected ? " selected" : ""}>${esc(track.label)}</option>`).join("")}</optgroup>`);
  }
  parts.push(`<optgroup label="内置曲目">${builtin.map((track) => `<option value="${escAttr(track.key)}"${track.key === selected ? " selected" : ""}>${esc(track.label)}</option>`).join("")}</optgroup>`);
  return parts.join("");
}

export function mountMusicSettings(host, { toast, onChange } = {}) {
  const root = typeof host === "string" ? document.querySelector(host) : host;
  if (!root) return { dispose() {} };
  root.innerHTML = TEMPLATE;
  const card = root.querySelector("[data-music-settings]");
  if (!card) return { dispose() {} };

  const nodes = {
    count: card.querySelector("[data-music-count]"),
    nowLabel: card.querySelector("[data-music-now-label]"),
    nowSource: card.querySelector("[data-music-now-source]"),
    nowContext: card.querySelector("[data-music-now-context]"),
    warning: card.querySelector("[data-music-warning]"),
    previewCurrent: card.querySelector("[data-music-preview-current]"),
    status: card.querySelector("[data-music-status]"),
    manual: card.querySelector("[data-music-manual]"),
    sceneForm: card.querySelector("[data-music-scene-form]"),
    sceneName: card.querySelector("[data-music-scene-name]"),
    sceneTrack: card.querySelector("[data-music-scene-track]"),
    sceneCandidates: card.querySelector("[data-music-scene-candidates]"),
    sceneBindings: card.querySelector("[data-music-scene-bindings]"),
    moodBindings: card.querySelector("[data-music-mood-bindings]"),
    upload: card.querySelector("[data-music-upload]"),
    uploadButton: card.querySelector("[data-music-upload-button]"),
    uploadNote: card.querySelector("[data-music-upload-note]"),
    customList: card.querySelector("[data-music-custom-list]")
  };

  let disposed = false;
  let busy = false;
  let uploading = false;

  function setStatus(text = "", tone = "", { say = false } = {}) {
    if (nodes.status) {
      nodes.status.textContent = text;
      nodes.status.className = "status" + (tone ? " " + tone : "");
    }
    if (say && typeof toast === "function") {
      try { toast(text, tone === "error" ? "error" : tone === "warn" ? "warn" : "ok"); } catch (_) {}
    }
  }

  function renderManual(state, tracks) {
    if (!nodes.manual) return;
    const selected = state.manual === "auto" ? "auto" : state.manual;
    nodes.manual.innerHTML = `<option value="auto">自动（按场景 / 氛围）</option>${optionsHtml(tracks, { selected: selected === "auto" ? "" : selected })}`;
    nodes.manual.value = selected;
    if (nodes.manual.value !== selected) nodes.manual.value = "auto";
  }

  function renderMoods(state, tracks) {
    if (!nodes.moodBindings) return;
    nodes.moodBindings.innerHTML = state.moods.map((mood) => {
      const current = state.bindings.moods[mood.key] || "";
      return `<div class="music-bind-row">
        <div class="music-bind-meta"><b>${esc(mood.label)}</b><small>默认：${esc(mood.defaultLabel)}</small></div>
        <select data-music-mood="${escAttr(mood.key)}" aria-label="${escAttr(mood.label)}氛围曲目">${optionsHtml(tracks, { includeDefault: true, defaultLabel: mood.defaultLabel, selected: current })}</select>
      </div>`;
    }).join("");
  }

  function sceneCandidates(state) {
    const names = [state.scene.name, state.scene.location, ...state.recentScenes, ...Object.keys(state.bindings.scenes || {})]
      .map((name) => String(name || "").trim()).filter(Boolean);
    return [...new Set(names)].slice(0, 40);
  }

  function renderScenes(state, tracks) {
    if (nodes.sceneBindings) {
      const entries = Object.entries(state.bindings.scenes || {}).sort((a, b) => a[0].localeCompare(b[0], "zh-CN"));
      if (!entries.length) {
        nodes.sceneBindings.innerHTML = `<p class="music-empty">尚未绑定场景。未命中场景时，自动模式会跟随氛围绑定或内置默认曲目。</p>`;
      } else {
        nodes.sceneBindings.innerHTML = entries.map(([name, key]) => `<div class="music-bind-row music-bind-row-scene">
          <div class="music-bind-meta"><b>${esc(name)}</b><small>当前：${esc(trackLabelOf(key))}</small></div>
          <div class="music-bind-controls">
            <select data-music-scene-select="${escAttr(name)}" aria-label="场景 ${escAttr(name)} 的绑定曲目">${optionsHtml(tracks, { placeholder: "解除绑定（跟随氛围 / 默认）", selected: key })}</select>
            <button type="button" class="music-mini-button danger" data-music-scene-remove="${escAttr(name)}" aria-label="解除场景绑定 ${escAttr(name)}">解除</button>
          </div>
        </div>`).join("");
      }
    }
    if (nodes.sceneTrack) {
      const previous = nodes.sceneTrack.value;
      nodes.sceneTrack.innerHTML = optionsHtml(tracks, { placeholder: "选择要绑定的曲目…" });
      if (previous && tracks.some((track) => track.key === previous)) nodes.sceneTrack.value = previous;
    }
    if (nodes.sceneCandidates) {
      nodes.sceneCandidates.innerHTML = sceneCandidates(state).map((name) => `<option value="${escAttr(name)}"></option>`).join("");
    }
  }

  function renderCustom(state, tracks) {
    const custom = tracks.filter((track) => track.custom);
    const countText = `自定义 ${state.customCount} 首`;
    if (nodes.count) nodes.count.textContent = countText;
    if (nodes.uploadNote) nodes.uploadNote.textContent = uploading ? "正在保存…" : "保存在本机，不上传服务器";
    if (!nodes.customList) return;
    if (!custom.length) {
      nodes.customList.innerHTML = `<p class="music-empty">还没有自定义曲目。上传一首后，它会出现在曲目下拉框与所有绑定里；文件只保存在本机。</p>`;
      return;
    }
    const previewKey = state.nowPlaying.previewing ? state.nowPlaying.previewKey : "";
    nodes.customList.innerHTML = custom.map((track) => {
      const isPreviewing = previewKey === track.key;
      const meta = [formatSize(track.size), formatKind(track.type), formatDate(track.createdAt)].filter(Boolean).join(" · ");
      return `<div class="music-track-row" data-music-track-key="${escAttr(track.key)}">
        <div class="music-track-meta"><b title="${escAttr(track.label)}">${esc(track.label)}</b><small>${esc(meta)}</small></div>
        <div class="music-track-actions">
          <button type="button" class="music-mini-button" data-music-preview="${escAttr(track.key)}" aria-label="试听 ${escAttr(track.label)}">${isPreviewing ? "停止" : "试听"}</button>
          <button type="button" class="music-mini-button danger" data-music-delete="${escAttr(track.key)}" aria-label="删除自定义曲目 ${escAttr(track.label)}">删除</button>
        </div>
      </div>`;
    }).join("");
  }

  function renderNow(state) {
    const np = state.nowPlaying;
    const autoSource = describeSource(state.trackInfo);
    if (nodes.nowLabel) {
      if (np.previewing) nodes.nowLabel.textContent = `试听中：${np.previewingLabel || "自定义曲目"}`;
      else if (!np.enabled) nodes.nowLabel.textContent = "当前：已关闭";
      else if (np.key) nodes.nowLabel.textContent = `当前：${np.label || trackLabelOf(np.key)}`;
      else nodes.nowLabel.textContent = `当前：${np.unlocked ? "准备播放…" : "等待首次点按解锁"}`;
    }
    if (nodes.nowSource) {
      if (np.previewing) nodes.nowSource.textContent = `试听约 8 秒后恢复：${state.resolvedLabel}（${autoSource}）`;
      else if (state.manual !== "auto") nodes.nowSource.textContent = `手动选曲《${state.resolvedLabel}》（覆盖场景 / 氛围绑定）`;
      else nodes.nowSource.textContent = `自动解析：${state.resolvedLabel}（${autoSource}）`;
    }
    if (nodes.nowContext) {
      if (state.inGame) {
        const bits = [];
        if (state.scene.name) bits.push(`场景「${state.scene.name}」`);
        if (state.scene.location && state.scene.location !== state.scene.name) bits.push(`地点「${state.scene.location}」`);
        nodes.nowContext.textContent = `上下文：游戏 · ${bits.join(" · ") || "场景未同步"} · 氛围「${state.moodLabel}」`;
      } else {
        nodes.nowContext.textContent = `上下文：${state.route === "settings" ? "设置 / 菜单" : "标题 / 菜单"}（自动使用标题曲）`;
      }
    }
    if (nodes.warning) {
      const warning = state.error ? `本机音乐库不可用：${state.error}` : state.warning;
      nodes.warning.textContent = warning || "";
      nodes.warning.hidden = !warning;
    }
    if (nodes.previewCurrent) {
      nodes.previewCurrent.textContent = np.previewing ? "停止试听" : "试听";
      nodes.previewCurrent.disabled = !state.trackInfo.key;
    }
  }

  function renderAll() {
    if (disposed) return;
    const state = getMusicState();
    const tracks = listMusicTracks();
    renderManual(state, tracks);
    renderMoods(state, tracks);
    renderScenes(state, tracks);
    renderCustom(state, tracks);
    renderNow(state);
    if (typeof onChange === "function") {
      try { onChange(state); } catch (_) {}
    }
  }

  async function withBusy(task, errorPrefix) {
    if (busy) return;
    busy = true;
    try {
      await task();
    } catch (error) {
      setStatus(`${errorPrefix}${error?.message || "操作失败"}`, "error", { say: true });
    } finally {
      busy = false;
      renderAll();
    }
  }

  async function handleManual(value) {
    const next = value || "auto";
    await withBusy(async () => {
      setManualMusicTrack(next);
      if (next === "auto") setStatus("已恢复自动选曲：按场景 / 氛围绑定解析。", "ok", { say: true });
      else setStatus(`已手动选择《${trackLabelOf(next)}》；场景 / 氛围绑定暂不生效，切回「自动」后恢复。`, "ok", { say: true });
    }, "切换曲目失败：");
  }

  async function handleMood(moodKey, value) {
    await withBusy(async () => {
      bindMusicMood(moodKey, value || "");
      const manualNote = getMusicState().manual !== "auto" ? "；当前为手动选曲，切回自动后生效" : "";
      setStatus(value ? `已保存：${MOOD_LABELS[moodKey] || moodKey} → ${trackLabelOf(value)}${manualNote}` : `已恢复默认：${MOOD_LABELS[moodKey] || moodKey} 使用内置曲目${manualNote}`, "ok", { say: true });
    }, "保存氛围绑定失败：");
  }

  async function handleSceneBind(name, value) {
    await withBusy(async () => {
      bindMusicScene(name, value || "");
      const manualNote = getMusicState().manual !== "auto" && getMusicState().inGame ? "；当前为手动选曲，切回自动后生效" : "";
      setStatus(value ? `已保存：场景「${name}」→ ${trackLabelOf(value)}${manualNote}` : `已解除场景绑定：「${name}」`, "ok", { say: true });
    }, "保存场景绑定失败：");
  }

  async function handleSceneRemove(name) {
    await withBusy(async () => {
      unbindMusicScene(name);
      setStatus(`已解除场景绑定：「${name}」`, "ok", { say: true });
    }, "解除场景绑定失败：");
  }

  async function handleSceneSubmit() {
    const name = String(nodes.sceneName?.value || "").trim();
    const value = String(nodes.sceneTrack?.value || "");
    if (!name) { setStatus("请填写场景名称（与游戏内当前场景名或地点一致）。", "error"); nodes.sceneName?.focus(); return; }
    if (!value) { setStatus("请先选择要绑定的曲目。", "error"); nodes.sceneTrack?.focus(); return; }
    await withBusy(async () => {
      bindMusicScene(name, value);
      if (nodes.sceneName) nodes.sceneName.value = "";
      if (nodes.sceneTrack) nodes.sceneTrack.value = "";
      setStatus(`已绑定场景：「${name}」→ ${trackLabelOf(value)}`, "ok", { say: true });
    }, "绑定场景失败：");
  }

  async function handleUpload(files) {
    const list = [...(files || [])];
    if (!list.length || uploading) return;
    uploading = true;
    if (nodes.uploadButton) nodes.uploadButton.disabled = true;
    if (nodes.uploadNote) nodes.uploadNote.textContent = "正在保存…";
    setStatus(`正在保存 ${list.length} 个音乐文件到本机音乐库…`);
    const added = [];
    const failed = [];
    try {
      for (const file of list) {
        try {
          if (file.size > MAX_UPLOAD_BYTES) throw new Error("音乐文件不能超过 30MB");
          const track = await saveCustomMusicFile(file);
          added.push(track);
        } catch (error) {
          failed.push(`${file?.name || "文件"}：${error?.message || "保存失败"}`);
        }
      }
    } finally {
      uploading = false;
      if (nodes.uploadButton) nodes.uploadButton.disabled = false;
      if (nodes.upload) nodes.upload.value = "";
      if (nodes.uploadNote) nodes.uploadNote.textContent = "保存在本机，不上传服务器";
      renderAll();
    }
    if (failed.length) {
      const prefix = added.length ? `已添加 ${added.length} 首；` : "";
      setStatus(`${prefix}${failed.length} 个文件失败：${failed[0]}`, "error", { say: true });
    } else if (added.length === 1) {
      setStatus(`已添加自定义曲目《${added[0].label}》，可在曲目下拉框或绑定里选用。`, "ok", { say: true });
    } else {
      setStatus(`已添加 ${added.length} 首自定义曲目，可在曲目下拉框或绑定里选用。`, "ok", { say: true });
    }
  }

  async function handleDelete(key) {
    const label = trackLabelOf(key);
    let confirmed = true;
    try {
      if (typeof window !== "undefined" && typeof window.confirm === "function") {
        confirmed = window.confirm(`删除自定义曲目《${label}》？引用它的场景 / 氛围绑定会一并解除，手动选曲会回到「自动」；内置曲目与存档不受影响。`);
      }
    } catch (_) { confirmed = true; }
    if (!confirmed) return;
    await withBusy(async () => {
      const removed = await deleteCustomMusicTrack(key);
      setStatus(`已删除自定义曲目《${removed?.name || label}》，相关绑定已清理。`, "ok", { say: true });
    }, "删除自定义曲目失败：");
  }

  function handlePreview(key) {
    const state = getMusicState();
    if (state.nowPlaying.previewing && state.nowPlaying.previewKey === key) {
      stopMusicPreview();
      setStatus("已停止试听，恢复自动解析。", "ok");
      return;
    }
    const ok = previewMusicTrack(key);
    if (ok) setStatus(`正在试听《${trackLabelOf(key)}》（约 8 秒，不改变手动选曲与绑定）`);
    else setStatus(`试听失败：《${trackLabelOf(key)}》无法播放或文件缺失。`, "error", { say: true });
  }

  function handlePreviewCurrent() {
    const state = getMusicState();
    if (state.nowPlaying.previewing) {
      stopMusicPreview();
      setStatus("已停止试听，恢复自动解析。", "ok");
      return;
    }
    const key = state.trackInfo.key;
    const ok = previewMusicTrack(key);
    if (ok) setStatus(`正在试听《${trackLabelOf(key)}》（约 8 秒，不改变手动选曲与绑定）`);
    else setStatus("试听失败：当前解析曲目无法播放。", "error", { say: true });
  }

  const onClick = async (event) => {
    const target = event.target?.closest?.("button");
    if (!target || !card.contains(target)) return;
    if (target.matches("[data-music-upload-button]")) { nodes.upload?.click(); return; }
    if (target.matches("[data-music-preview-current]")) { handlePreviewCurrent(); return; }
    if (target.matches("[data-music-preview]")) { handlePreview(target.dataset.musicPreview || ""); return; }
    if (target.matches("[data-music-delete]")) { await handleDelete(target.dataset.musicDelete || ""); return; }
    if (target.matches("[data-music-scene-remove]")) { await handleSceneRemove(target.dataset.musicSceneRemove || ""); return; }
  };

  const onChangeEvent = async (event) => {
    const target = event.target;
    if (!target || !card.contains(target)) return;
    if (target.matches("[data-music-upload]")) {
      await handleUpload(target.files);
      return;
    }
    if (target.matches("[data-music-manual]")) { await handleManual(target.value); return; }
    if (target.matches("[data-music-mood]")) { await handleMood(target.dataset.musicMood || "", target.value); return; }
    if (target.matches("[data-music-scene-select]")) { await handleSceneBind(target.dataset.musicSceneSelect || "", target.value); return; }
  };

  const onSubmit = async (event) => {
    if (event.target?.matches?.("[data-music-scene-form]")) {
      event.preventDefault();
      await handleSceneSubmit();
    }
  };

  card.addEventListener("click", onClick);
  card.addEventListener("change", onChangeEvent);
  card.addEventListener("submit", onSubmit);
  const unsubscribe = onAudioChange(() => { if (!disposed) renderAll(); });

  renderAll();
  // 设置页挂载时强制从 IndexedDB 刷新一次（多标签页/重载后状态一致）。
  void refreshMusicLibrary({ force: true }).then((state) => {
    if (disposed) return;
    renderAll();
    if (state?.error) setStatus(`读取本机音乐库失败：${state.error}`, "error");
  }).catch(() => {});

  return {
    dispose() {
      disposed = true;
      try { unsubscribe(); } catch (_) {}
      card.removeEventListener("click", onClick);
      card.removeEventListener("change", onChangeEvent);
      card.removeEventListener("submit", onSubmit);
    }
  };
}
