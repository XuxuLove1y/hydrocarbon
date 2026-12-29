// 统一视口高度/键盘判定（纯函数）：解决 iOS 横屏“工具栏高度被当成键盘高度”、
// 以及重新进入后 focus 仍留在输入框导致页面停在 374px（底部留白/整体上移）的问题。
// 约定：只有 focused 且 visualViewport 比完整高度明显缩小（≥max(90px, 22%)）才算软键盘打开；
// 工具栏/重新进入后的 374 vs 440（差 66px）不算键盘，回退到完整屏幕高度；--kb-top 只在键盘打开时跟随 offsetTop。
export function resolveViewport({ focused = false, vvHeight = 0, innerHeight = 0, screenHeight = 0, iphoneLandscape = false, minHeight = 120 } = {}) {
  const vv = Math.max(0, Math.round(Number(vvHeight) || 0));
  const inner = Math.max(0, Math.round(Number(innerHeight) || 0));
  const screen = Math.max(0, Math.round(Number(screenHeight) || 0));
  const screenFull = iphoneLandscape ? screen : 0;
  const full = Math.max(inner, screenFull);
  const shrink = full > 0 && vv > 0 ? full - vv : 0;
  const threshold = Math.max(90, Math.round(full * 0.22));
  const keyboardOpen = Boolean(focused && vv > 0 && full > 0 && shrink >= threshold);
  let height;
  if (keyboardOpen) height = vv;
  else if (full > 0) height = full;
  else height = vv || inner || screenFull || 0;
  return { height: Math.max(minHeight, Math.round(height || 0)), keyboardOpen, fullHeight: full, shrink, threshold };
}
