// 头像自动裁剪计划：优先人脸；无脸时用人物主体包围盒的顶部做“头肩”兜底；都没有则交给剪影。
// 该模块被 tools/server.mjs 与测试/实测脚本共用，避免规则分叉。

export const AVATAR_CROP = Object.freeze({
  bodyWidthFactor: 1.05,
  bodyHeightFactor: 0.26,
  bodyMinSideRatio: 0.18,
  bodyMaxSideRatio: 0.44,
  bodyMinWidthRatio: 0.06,
  bodyMinHeightRatio: 0.18,
  bodyTopOffsetRatio: 0.02
});

function finite(value) {
  const number = Number(value);
  return Number.isFinite(number) ? number : 0;
}

export function avatarCropPlans(stage) {
  const plans = [];
  if (!stage || typeof stage !== "object") return plans;
  const face = stage.face;
  if (finite(face?.width) > 0 && finite(face?.height) > 0) {
    plans.push({
      mode: "face",
      x: finite(face.x),
      y: finite(face.y),
      width: finite(face.width),
      height: finite(face.height),
      ...(Number.isFinite(Number(face.score)) ? { score: Number(face.score) } : {})
    });
  }
  const width = finite(stage.source?.width);
  const height = finite(stage.source?.height);
  const body = stage.body;
  if (width > 0 && height > 0 && body && typeof body === "object") {
    const bx = finite(body.x) * width;
    const by = finite(body.y) * height;
    const bw = finite(body.width) * width;
    const bh = finite(body.height) * height;
    const minDim = Math.min(width, height);
    if (minDim > 0 && bw >= minDim * AVATAR_CROP.bodyMinWidthRatio && bh >= minDim * AVATAR_CROP.bodyMinHeightRatio) {
      const side = Math.max(
        minDim * AVATAR_CROP.bodyMinSideRatio,
        Math.min(Math.max(bw * AVATAR_CROP.bodyWidthFactor, bh * AVATAR_CROP.bodyHeightFactor), minDim * AVATAR_CROP.bodyMaxSideRatio)
      );
      const cx = bx + bw / 2;
      const left = Math.max(0, Math.min(width - side, cx - side / 2));
      const top = Math.max(0, Math.min(height - side, by - side * AVATAR_CROP.bodyTopOffsetRatio));
      plans.push({
        mode: "body",
        box: { x: left / width, y: top / height, width: side / width, height: side / height }
      });
    }
  }
  return plans;
}
