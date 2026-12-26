// 终端本地会话存储：v2 只用角色名作 key，重新生成开局后旧消息/联系人会继承到新场景。
// v3 把场景身份（scenario.id + scenario.createdAt）并入 key；重新生成/切换场景自动隔离，
// 并在生成成功时主动清空旧的 vmodel.terminal.* 本地缓存（旧存档的终端消息仍在 world.timeline 里，可按需重建）。

export const TERMINAL_FRIENDS_PREFIX = "vmodel.terminal.friends.";
export const TERMINAL_FRIENDS_VERSION = "3";

const text = (value) => String(value ?? "").trim();

export function terminalScenarioKey(scenario = {}) {
  const id = text(scenario?.id);
  const created = text(scenario?.createdAt);
  const key = [id, created].filter(Boolean).join("@");
  return key || "current";
}

export function terminalFriendsStorageKey({ actor = {}, scenario = {} } = {}) {
  const actorKey = text(actor?.id) || text(actor?.name) || "default";
  return `${TERMINAL_FRIENDS_PREFIX}v${TERMINAL_FRIENDS_VERSION}.${encodeURIComponent(terminalScenarioKey(scenario))}.${encodeURIComponent(actorKey)}`;
}

// 清空所有终端本地键（v2/v3 及未来 vmodel.terminal.*）；返回移除数量。用于重新生成开局场景。
export function clearTerminalLocalState(storage = null) {
  const store = storage || (typeof localStorage !== "undefined" ? localStorage : null);
  if (!store) return 0;
  let removed = 0;
  try {
    for (const key of Object.keys(store)) {
      if (String(key).startsWith("vmodel.terminal.")) {
        store.removeItem(key);
        removed += 1;
      }
    }
  } catch (_) {}
  return removed;
}

// 仅清理 v2 旧键（展示层迁移；旧存档的终端消息由 timeline 重建）。返回移除数量。
export function clearLegacyTerminalLocalState(storage = null) {
  const store = storage || (typeof localStorage !== "undefined" ? localStorage : null);
  if (!store) return 0;
  let removed = 0;
  try {
    for (const key of Object.keys(store)) {
      if (String(key).startsWith(`${TERMINAL_FRIENDS_PREFIX}v2.`)) {
        store.removeItem(key);
        removed += 1;
      }
    }
  } catch (_) {}
  return removed;
}
