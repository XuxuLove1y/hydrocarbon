# 豆包 v2 落地说明（工程侧）

- 来源：豆包交付包（2026-12-25，已归档到本目录）
- 归档：本目录（`copy.md` / `tokens.md` / `motion-notes.md` / `changes.md` / `design/` / `assets/` / `png/`）
- 对应构建：`n202612251100`（35.4MB / 800 文件 / 802 预缓存；封包 803 文件，SHA-256 `db30d86ba5aed177b1f00a6a671f16c1790c46f81dd9735344f0028f3d3f8853`）
- 线上：项目演示地址见仓库 README

## 1. 落地映射

| 豆包交付 | 工程落地 |
| --- | --- |
| `copy.md` | 发布页 `#landing` 全量文案、FAQ、安装步骤、按钮/提示微文案 |
| `design/landing-v2.html` + `.css` | 发布页 DOM 与样式；CSS 全部 scope 到 `.landing` 下（避免与 app 的 `.btn/.section/.footer` 等冲突），keyframes 加 `lp-` 前缀；`html.no-anim` 仅设计稿用，产品改用 `prefers-reduced-motion` |
| `motion-notes.md` | 动效参数落地：首屏错峰入场、LIVE 2.6s、三拍 6s（同 keyframes + delay 0/2/4s）、按钮扫光 6.5s；去掉面板浮动与流光点；reduce 下全关且保持最终可见 |
| `design/install-sheet.html` | 安装弹窗改为 `.install-sheet-layer` / `.install-sheet`（430 底部抽屉、≥720 横屏居中双栏）；加入「稍后 / 不再提示」与原生安装按钮 |
| `tokens.md` | 颜色/字号/间距/圆角/对比度落入 `apps/mobile/landing.css` 顶部 `.landing` token；正文 16px、卡片 14px、说明 12.5px |
| `assets/mark-flow.svg` | 仅作分享/评审图，未进页面（页面主视觉为纯 CSS 抽象引擎） |
| `design/png/*` | 设计参考稿，未进页面；实装截图在 `docs/qa/mobile-next/` |

## 2. 相对设计稿的必要偏差（功能/事实优先）

1. **发布页主按钮按运行环境切换**：手机浏览器（无原生安装事件时）为「安装到主屏幕」→ 打开安装引导弹窗；微信/内置浏览器与桌面为「复制链接」；standalone 为「横屏开始」。没有原生 `beforeinstallprompt` 时不伪造一键安装。
2. **安装弹窗按钮**：有 `beforeinstallprompt` 时主按钮为「立即安装」+「复制链接」；否则主按钮为「复制链接」；额外保留「稍后 / 不再提示」（行为与旧版一致，dismiss 仅关闭自动引导）。
3. **安装步骤按平台动态渲染**：iOS Safari 3 步（第 1 步同时写竖屏底部/横屏顶部右侧）；iOS 其他浏览器 2 步；微信/QQ 2 步；Android Chrome 3 步；桌面不展示步骤；standalone 隐藏安装区。文案采用 `copy.md §4.1`。
4. **页脚构建号只显示 `构建 n…`**（由 `/build-report.json` 注入）；`35MB / 800 个离线文件` 在安装区与 FAQ 文案中说明。
5. **FAQ 4 条**按 `changes.md` §6 建议保留（自备 / 收费 / 数据 / 旧页面）。
6. **安装卡数据提示**沿用 `changes.md` §4 的三点（可能需重配 / 先备份 / 备份不含 Key），文案微调为豆包风格。
7. 设计稿里 `html.no-anim` 用于截图；产品内不启用，改用 `prefers-reduced-motion: reduce`（QA 默认 headless 若命中 reduce，则看到最终静态态，属预期）。

## 3. 验证

- `tmp/qa-landing.mjs`：iPhone 430×932、桌面 1280×860、standalone、微信、安装弹窗、进入、横屏；`engineOk=true`、`engineAnim=lp-engine-in`、无 `<img>`/角色名、无横向溢出；截图 `185`–`190`。
- `tmp/qa-install-guide.mjs`：iOS 3 步、Android 原生安装、微信 2 步、standalone/桌面不弹、dismiss；截图 `182`。
- `tmp/qa-public-landing.mjs` / `tmp/qa-public-r23.mjs`：公网构建 `n202612251100`、802/802 预缓存、离线冷启动、公网发布页 `engineOk=true` / `noGameImg=true`。
- 其余：drift、reader、core、fresh、manage、crop QA；根测试 84/84。
- 记录：`docs/mobile-next-rebuild.md` 第二十七轮、`docs/mobile-next-parity-audit.md` §34、`docs/mobile-next-public-launch-20261225.md` §12。
