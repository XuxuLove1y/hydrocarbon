// 立绘身体类型判定：不再只看原图高宽比（带透明留白的 2:3 全身像常被误判成半身像），
// 而是测量实际内容包围盒 + 底部宽度轮廓：
// - 全身像：内容高宽比大，或底部明显收窄（双腿/双脚），腰线默认 66%；
// - 半身像：内容高宽比小且底部仍宽（胸口/衣摆/手臂），图片底边即腰线；
// - 透明画布/方形画布上的全身像也能正确识别。

function clampNumber(value, min, max, fallback) {
  const n = Number(value);
  return Number.isFinite(n) ? Math.max(min, Math.min(max, n)) : fallback;
}

export function portraitBodyType(width, height, metrics = null) {
  const w = Number(width) || 0;
  const h = Number(height) || 0;
  if (!w || !h) return "full";
  const natural = h / w;
  if (!metrics || typeof metrics !== "object") return natural >= 1.42 ? "full" : "half";
  const ratio = Number(metrics.ratio) > 0 ? Number(metrics.ratio) : natural;
  const bottomNarrow = Number.isFinite(Number(metrics.bottomNarrow)) ? Number(metrics.bottomNarrow) : null;
  // 很高的内容：直接全身；否则看底部是否收窄成腿/脚。
  if (ratio >= 1.72 || natural >= 1.72) return "full";
  if (ratio >= 1.12 && (bottomNarrow === null || bottomNarrow < 0.58)) return "full";
  return "half";
}

// 在浏览器里把图片画到小采样画布，量内容包围盒、脸部以下底部宽度，返回 {ratio, bottomNarrow, content}。
export function measurePortraitMetrics(img, sampleWidth = 128) {
  return new Promise((resolve) => {
    try {
      const width = img?.naturalWidth || img?.width || 0;
      const height = img?.naturalHeight || img?.height || 0;
      if (!width || !height) { resolve(null); return; }
      const sw = Math.max(16, Math.min(160, Math.round(sampleWidth)));
      const sh = Math.max(16, Math.round(height * (sw / width)));
      const canvas = document.createElement("canvas");
      canvas.width = sw; canvas.height = sh;
      const ctx = canvas.getContext("2d", { willReadFrequently: true });
      if (!ctx) { resolve(null); return; }
      ctx.drawImage(img, 0, 0, sw, sh);
      const data = ctx.getImageData(0, 0, sw, sh).data;
      let top = sh, bottom = -1, left = sw, right = -1;
      let opaqueCount = 0;
      const rowMin = new Array(sh).fill(sw);
      const rowMax = new Array(sh).fill(-1);
      for (let y = 0; y < sh; y += 1) {
        for (let x = 0; x < sw; x += 1) {
          if (data[(y * sw + x) * 4 + 3] > 250) opaqueCount += 1;
          if (data[(y * sw + x) * 4 + 3] > 20) {
            if (y < top) top = y;
            if (y > bottom) bottom = y;
            if (x < left) left = x;
            if (x > right) right = x;
            if (x < rowMin[y]) rowMin[y] = x;
            if (x > rowMax[y]) rowMax[y] = x;
          }
        }
      }
      if (bottom < top || right < left) { resolve(null); return; }
      const contentW = Math.max(1, right - left + 1);
      const contentH = Math.max(1, bottom - top + 1);
      // 不透明整图（无透明留白/背景不透明）：无法用 alpha 轮廓判断底部收窄，退回原图高宽比（≥1.42 视为全身）。
      if (opaqueCount >= sw * sh * 0.97) {
        resolve({ ratio: height / width, bottomNarrow: null, opaque: true, content: { left: 0, top: 0, width: sw, height: sh }, contentTop: 0, contentHeight: 1, naturalRatio: height / width });
        return;
      }
      // 透明留白：内容占比很低时仍按内容；不透明照片/插画：内容即整图。
      let maxRow = 1;
      for (let y = top; y <= bottom; y += 1) {
        const w = rowMax[y] >= rowMin[y] ? rowMax[y] - rowMin[y] + 1 : 0;
        if (w > maxRow) maxRow = w;
      }
      // 底部 16% 的平均宽度 / 最宽处：双腿/双脚通常明显窄，半身胸像/长袍下摆较宽。
      const bandTop = Math.max(top, bottom - Math.max(1, Math.round(contentH * 0.16)) + 1);
      let sum = 0, count = 0;
      for (let y = bandTop; y <= bottom; y += 1) {
        const w = rowMax[y] >= rowMin[y] ? rowMax[y] - rowMin[y] + 1 : 0;
        if (w > 0) { sum += w; count += 1; }
      }
      const bottomAvg = count ? sum / count : contentW;
      resolve({
        ratio: contentH / contentW,
        bottomNarrow: clampNumber(bottomAvg / maxRow, 0, 1, 1),
        content: { left, top, width: contentW, height: contentH },
        contentTop: top / sh,
        contentHeight: contentH / sh,
        naturalRatio: height / width
      });
    } catch (_) { resolve(null); }
  });
}

// 立绘大小归一（纯函数，便于单测）：
// - 有 stage.face 的素材：按“脸高”统一缩放 → 不同画风/半身/全身角色的头部大小一致；腰线仍对到阅读器上沿。
// - 无 face 时退回内容包围盒：按“头到腰的内容高度”统一，而不是按整张图（含透明留白）统一。
// - 半身像（底边即腰）与全身像使用同一个“头到腰可见内容高度”目标，避免半身像整体偏大。
export function portraitLayout({ metrics = null, stage = null, fallback = false, bodyType = "full", viewportHeight = 440 } = {}) {
  const vh = Math.max(280, Number(viewportHeight) || 440);
  const targetVisible = Math.max(140, Math.min(230, vh * 0.37));
  const targetFace = Math.max(38, Math.min(64, vh * 0.105));
  const body = bodyType === "half" ? "half" : "full";
  const top = Number(metrics?.contentTop);
  const ch = Number(metrics?.contentHeight);
  // 统一按“头到腰的可见内容高度”缩放：不管有没有 stage.face、是真人立绘还是通用剪影，卡在阅读器上沿以上的可见高度都一致。
  // 之前“有 face 的按脸、没 face 的按内容”混用，会导致同一屏里一个偏大一个偏小；现在内容实测优先，stage.face 只在没有实测时兜底。
  if (Number.isFinite(top) && Number.isFinite(ch) && ch > 0.05) {
    if (body === "half") {
      const h = Math.max(160, Math.min(820, targetVisible / Math.max(0.15, ch)));
      return { body, actorHeight: Math.round(h), waist: 1, source: "content", targetVisible: Math.round(targetVisible) };
    }
    const factor = fallback ? 0.4 : 0.45;
    const waist = Math.max(0.35, Math.min(0.82, top + factor * ch));
    const h = targetVisible / Math.max(0.12, waist - top);
    return { body, actorHeight: Math.round(Math.max(220, Math.min(900, h))), waist: Number(waist.toFixed(3)), source: "content", targetVisible: Math.round(targetVisible) };
  }
  const face = stage?.face && Number(stage.face.height) > 0 ? stage.face : null;
  const faceH = face ? Number(face.height) : 0;
  if (faceH > 0.02 && faceH < 0.9) {
    const h = Math.max(200, Math.min(900, targetFace / faceH));
    const rawWaist = Number(stage?.waistRatio);
    const waist = body === "half" ? 1 : (Number.isFinite(rawWaist) && rawWaist > 0.3 && rawWaist < 0.9 ? rawWaist : 0.45);
    return { body, actorHeight: Math.round(h), waist, source: "face", targetFace: Math.round(h * faceH), targetVisible: Math.round(targetVisible) };
  }
  const h = body === "half" ? Math.max(180, Math.min(280, vh * 0.5)) : Math.max(300, Math.min(430, vh * 0.84));
  return { body, actorHeight: Math.round(h), waist: body === "half" ? 1 : 0.45, source: "default" };
}


// 成熟 galgame 的立绘构图：不按素材里旧的腰线比例硬套，而是按“内容真实占比”把自然腰线对到阅读器上沿：
// - 全身像：可见部分 = 头 → 腰（腰线以上），腰线以下藏阅读器后；头身比自然放大（不是把整张全身像缩得很小）。
// - 半身像：图片底边即腰线，底边贴阅读器上沿。
// - 通用剪影（Seedream 全身剪影，上下有透明留白）用更贴腰的 0.40；真人/自定义立绘用 0.45。
export async function applyPortraitBody(actorNode, img) {
  if (!actorNode || !img) return null;
  const metrics = await measurePortraitMetrics(img);
  const body = portraitBodyType(img.naturalWidth || img.width, img.naturalHeight || img.height, metrics);
  let stage = null;
  try { stage = JSON.parse(actorNode.dataset.stage || "null"); } catch (_) { stage = null; }
  const fallback = actorNode.classList.contains("is-fallback");
  const layout = portraitLayout({ metrics, stage, fallback, bodyType: body, viewportHeight: window.innerHeight || 440 });
  actorNode.dataset.body = layout.body;
  // 用实测/检测结果重设整张立绘尺寸：不同画风/半身/全身角色按脸或头腰内容统一到同一比例，不再“一个偏大一个偏小”。
  try {
    actorNode.style.setProperty("--actor-h", `${layout.actorHeight}px`);
    actorNode.style.setProperty("--waist", String(layout.waist));
  } catch (_) {}
  return { body: layout.body, metrics, waist: layout.waist, layout };
}
