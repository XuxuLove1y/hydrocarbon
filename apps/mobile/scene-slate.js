// 场记头（场景导语）出现时机：纯函数，便于测试“每场景一次、场景边界才放、不重复”。
// - 本段 beats 带 sceneChanged：读者翻到第一个 sceneChanged beat 才显示；同一个 turnId+changedAt 不重复；
// - 无 sceneChanged（开场/旧存档）：场景 baseKey 变化时在回合开始显示；
// - 场景切换回合之后，若下一回合仍在同一场景，不会因为 key 带了 scene-change 后缀而再次弹场记头。
export function planSceneSlate({ sceneKey = "", beats = [], index = 0, turnId = "", lastBaseKey = "", lastBoundaryKey = "" } = {}) {
  const list = Array.isArray(beats) ? beats : [];
  const at = Math.max(0, Math.min(Math.max(0, list.length - 1), Number(index) || 0));
  const changedAt = list.findIndex((beat) => beat?.sceneChanged === true);
  if (changedAt >= 0 && at < changedAt) {
    return { show: false, deferred: true, baseKey: lastBaseKey, boundaryKey: lastBoundaryKey };
  }
  const boundary = changedAt >= 0 ? `${turnId}:${changedAt}` : "";
  const show = boundary ? boundary !== lastBoundaryKey : sceneKey !== lastBaseKey;
  if (!show) return { show: false, deferred: false, baseKey: lastBaseKey, boundaryKey: lastBoundaryKey };
  return { show: true, deferred: false, baseKey: sceneKey, boundaryKey: boundary || lastBoundaryKey };
}
