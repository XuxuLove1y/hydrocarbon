// 人物图鉴客户端：按当前书库（bundle）读取/同步“已遇见”人物。
// - 只把客户端文本/时间线匹配到的新人物发给服务端；服务端负责持久化、去重与 AI 补写。
// - 串行队列避免同一轮多个触发重复提交；同一人物不会重复生成 AI 介绍。
import { collectEncounterTexts, findEncounteredCharacters } from "/packages/framework/src/character-codex.js";

const text = (value) => String(value ?? "").trim();

export function createCodexClient({ bundleId = "", actorId = "", characters = [] } = {}) {
  const state = {
    bundleId: text(bundleId),
    entries: [],
    loaded: false,
    loading: false,
    syncing: false,
    error: "",
    pending: 0
  };
  const listeners = new Set();
  let queue = Promise.resolve();

  const snapshot = () => ({
    ...state,
    entries: state.entries.slice(),
    entryIds: state.entries.map((entry) => entry.id)
  });
  const emit = () => {
    const payload = snapshot();
    for (const listener of listeners) {
      try { listener(payload); } catch (_) {}
    }
  };
  const setEntries = (entries) => {
    state.entries = Array.isArray(entries) ? entries : [];
    state.pending = state.entries.filter((entry) => entry?.introStatus === "pending").length;
    state.loaded = true;
  };
  const enqueue = (task) => {
    const run = queue.then(task, task);
    queue = run.catch(() => {});
    return run;
  };

  async function loadInternal({ silent = false } = {}) {
    if (!state.bundleId) {
      state.loaded = true;
      state.error = "缺少当前书库，无法读取人物图鉴";
      if (!silent) emit();
      return snapshot();
    }
    state.loading = true;
    if (!silent) emit();
    try {
      const actorParam = actorId ? `&actorId=${encodeURIComponent(actorId)}` : "";
      const response = await fetch(`/api/character-codex?bundleId=${encodeURIComponent(state.bundleId)}${actorParam}`, { cache: "no-store" });
      const data = await response.json().catch(() => ({}));
      if (!response.ok || data.ok === false) throw new Error(data.error || "人物图鉴读取失败");
      setEntries(data.entries);
      state.error = "";
    } catch (error) {
      state.error = error?.message || "人物图鉴读取失败";
    } finally {
      state.loading = false;
      if (!silent) emit();
    }
    return snapshot();
  }

  async function load({ force = false } = {}) {
    if (state.loaded && !force) return snapshot();
    return enqueue(() => loadInternal());
  }

  async function postEncounter(payload) {
    if (!state.bundleId) return { ok: false, error: "缺少当前书库" };
    state.syncing = true;
    emit();
    try {
      const response = await fetch("/api/character-codex/encounter", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ bundleId: state.bundleId, actorId, ...payload })
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok || data.ok === false) throw new Error(data.error || "人物图鉴同步失败");
      setEntries(data.entries);
      state.error = "";
      return data;
    } catch (error) {
      state.error = error?.message || "人物图鉴同步失败";
      return { ok: false, error: state.error };
    } finally {
      state.syncing = false;
      emit();
    }
  }

  // 每次旁白/行动/读档后调用：只提交新遇见的人物；若已有待补写介绍，服务端会按节流自动重试。
  function sync({ transcript = [], scene = null, opening = "", timeline = [], presentIds = [], sceneName = "", location = "", timeLabel = "" } = {}) {
    return enqueue(async () => {
      if (!state.loaded) await loadInternal({ silent: true });
      const texts = collectEncounterTexts({ transcript, scene, opening });
      const matched = findEncounteredCharacters({
        characters,
        texts,
        timeline,
        presentIds,
        excludeIds: [actorId].filter(Boolean)
      });
      const known = new Set(state.entries.map((entry) => entry.id));
      const encounters = matched
        .filter((item) => !known.has(item.id))
        .slice(0, 32)
        .map((item) => ({
          id: item.id,
          name: item.name,
          context: {
            sceneName: text(sceneName).slice(0, 80),
            location: text(location).slice(0, 80),
            timeLabel: text(timeLabel).slice(0, 80),
            excerpt: item.excerpt || (sceneName ? `在${sceneName}遇见${item.name}` : ""),
            source: item.source
          }
        }));
      // 玩家角色：始终作为图鉴首条；首次同步/尚未持久化时提交一次，之后不再重复。
      const player = actorId ? (characters || []).find((item) => text(item?.id) === text(actorId)) : null;
      const playerEntry = actorId ? state.entries.find((entry) => text(entry.id) === text(actorId)) : null;
      const playerPersisted = Boolean(playerEntry?.isPlayer && playerEntry?.firstMet?.at);
      if (player && !playerPersisted) {
        encounters.unshift({
          id: text(player.id),
          name: text(player.name),
          context: {
            sceneName: text(sceneName).slice(0, 80),
            location: text(location).slice(0, 80),
            timeLabel: text(timeLabel).slice(0, 80),
            excerpt: "玩家角色 · 开局",
            source: "player"
          }
        });
      }
      if (!encounters.length && !state.pending) return { ok: true, added: 0, skipped: true };
      return postEncounter({ encounters, retryPending: false, playerContext: player ? { source: "player", excerpt: "玩家角色 · 开局" } : null });
    });
  }

  // 打开图鉴或点击“重试”：显式重试 AI 未完成的介绍（不受节流/次数限制）。
  function retryPending() {
    return enqueue(async () => {
      if (!state.loaded) await loadInternal({ silent: true });
      return postEncounter({ encounters: [], retryPending: true });
    });
  }

  function subscribe(listener) {
    listeners.add(listener);
    return () => listeners.delete(listener);
  }

  return {
    state,
    load,
    sync,
    retryPending,
    subscribe,
    getEntry: (id) => state.entries.find((entry) => entry.id === id) || null,
    getSnapshot: snapshot
  };
}
