# 通用剪影立绘（实心人形，10 个年龄/性别槽位）

无立绘 / 立绘加载失败 / NPC 的通用剪影兜底；**当前为逆光深色剪影**（整人统一深炭黑/近黑，外缘极细冷白轮廓；头、头发、颈、肩、躯干、双臂、双手、双腿、双脚完整；自然站姿、现代日常衣装；无浅色脸/纸人/木偶、无光晕、无几何、无幽灵）。

## 槽位

幼年 / 少年 / 青年 / 中年 / 老年 × 男 / 女（10 槽位：`child-*`、`teen-*`、`young-*`、`middle-*`、`elder-*`）。

## 文件

- `stage-human-<slot>.svg`：10 张本地实心人形矢量稿（内置兜底；manifest/WebP 加载失败时使用）。
- `stage-silhouette-<slot>.webp`：768×1152 透明底展示立绘（10 槽位）。
- `avatars/stage-avatar-<slot>.webp`：512×512 头肩通用头像（深青底；终端/标题设置/图鉴/素材卡复用）。
- `manifest.json`：`source: "local-vector-human"`（Trae 重生成后为 `"trae-human"`）；每项含 `file` 与 `avatar`。
- 预览：`docs/qa/stage-fallback/seedream-ten-preview.png`、`seedream-avatar-preview.png`（文件名沿用历史，内容为新稿）。
- 规则与接入：`docs/stage-fallback.md`、`docs/generic-avatars.md`、`docs/trae-handoff-silhouettes.md`。

## 重新生成

- 本地逆光剪影（当前默认兜底）：`python tools/build-stage-fallbacks-human.py`（改 `CFG` 中的身高/头身比/发型/衣装即可调 10 个槽位；输出 SVG+WebP+头像+预览+manifest）。
- **Seedream（推荐，更自然）**：按 `docs/seedream-handoff-silhouettes.md` 生成 **纯白底 + 逆光深色剪影** 10 张 → 放入 `tools/stage-fallbacks-raw/<slot>.png` → `python tools/process-seedream-silhouettes.py`（白底抠图 → 透明 WebP + 512 头像 + 预览 + manifest `source: "seedream-human"`）；或配好 `ARK_API_KEY` 后 `node tools/generate-seedream-silhouettes.mjs` 一键完成。
- 旧黑底发光 Seedream 流程（`process-stage-fallbacks.py` / `generate-stage-fallbacks.mjs`）仅作历史保留，**不要再用来生成兜底**（会得到幽灵/线条感）；旧幽灵稿与浅色脸纸人稿已清理。

## 约束

- 槽位 id/顺序、2:3、768×1152、512×512、`avatars/stage-avatar-<slot>.webp`、`stage-silhouette-<slot>.webp` 路径不变。
- 通用、不指向具体作品/角色；逆光深色剪影、无浅色脸/纸人/木偶；无文字/水印/武器/道具/多人/光晕/几何/幽灵。
- 旧纸白头像 SVG（`apps/web/assets/avatars/silhouette-*.svg`）继续保留为 `fallbackFile`。
