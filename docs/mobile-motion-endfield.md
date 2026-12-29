# 功能过渡动效设计（参考“明日方舟：终末地”的过渡方法）

> 需求：界面动效偏少，参考《明日方舟：终末地》的功能过渡效果设计。
> 边界：**只借鉴其功能性过渡的方法**（方向、分层、扫描、编号标签、节拍、按下反馈），不复制其视觉资产、LOGO、角色、字体文件或配色；落地仍用烃的暖纸 / 墨绿 / 青 accent。运行时代码与 CSS 中不出现外部作品名。
> 构建：`n202612291747`（2026-12-30）；实现：`apps/mobile/motion.js` + `app.css` 功能过渡层 + `terminal.css` + `app.js` 路由挂载。

## 1. 借鉴什么（终末地的功能过渡）

不是“多放几个装饰动画”，而是让**每次界面变化都像仪表/协议在切换**：

| 终末地的做法 | 我们借用为 | 我们的落地 |
|---|---|---|
| 场景切换有方向：前进/返回/进入不同层级，不是统一淡入 | 路由方向性 | `routeMotionDirection`：`title→settings→game` 前进；回标题/回上层为 back；内容 `route-view-in` / `route-view-back` |
| 顶部/侧边一条“协议条”：编号 + 英文代号 + 中文标签 + 细线扫描 | 路由协议条 | `.route-fx`：顶部 2px 扫描线 + 34% 斜切光带 + 左下角 `02 / SETTINGS | 设置` 标签（斜切角、左侧青色竖线） |
| 面板/抽屉不是“弹出来”，而是从所属方向滑入，内部信息分层出现 | 面板/弹窗进入 | `.hud-sheet` 上浮 + 头部先入 + 菜单项 25ms 错峰；`.modal-card` 上浮 + 子项错峰；`.action-preview-card` 同上 |
| 列表/信息块按节拍出现，不是整块同时出现 | 错峰 | `motion-item`：卡片 30ms、弹窗子项 30ms、菜单项 25ms（60ms 起，最多 210ms） |
| 快、硬、少回弹；有机械感但可读 | 时间/缓动 | 140–320ms；`cubic-bezier(.2,.8,.2,1)`；位移 5–18px；不使用弹簧/回弹；不做 layout 动画 |
| 按钮按下有明确响应，但不改变布局 | 按下反馈 | 1px 下压 + .982 缩放 + 背景/边框/颜色过渡（仅按钮/菜单项/步骤/关闭键） |
| 扫描线/光带作为“正在接入”的信号 | 扫描 | 路由 0.58s 细线 + 0.64s 光带；终端接入 `motion-terminal`；阅读器每拍 `motion-beat` |
| 文案/标签是系统的一部分（编号、代号、状态） | 仪表文案 | `00 TITLE 标题`、`01 SETUP 前置处理`、`02 SETTINGS 设置`、`03 ARCHIVE 资源与存档`、`04 ASSETS 素材匹配`、`05 DEPLOY 接入场景` |

## 2. 动效 token

- **时长**：按下 140ms；遮罩 180–200ms；内容/卡片 240–320ms；路由条 440–640ms（`holdMs=560` 后淡出）；阅读器单拍 260ms；终端 320ms。
- **缓动**：`cubic-bezier(.2,.8,.2,1)`（快出慢停）；遮罩用 `ease`；不用弹簧、不回弹。
- **位移**：卡片 14–18px；内容 8–10px；阅读器 5px；标签 14px；光带斜切 12°。
- **只用** `transform` / `opacity`；不触发布局；`will-change` 不常驻。
- **减弱动效**：`prefers-reduced-motion: reduce` 下路由条 `display:none`、所有进入动画 `animation:none`、按下不缩放；`playRouteFx` 也会直接返回 null。
- **不与既有舞台冲突**：不动 `.hud-bottom` / `.hud-cast` 的既有 transform；立绘的呼吸/入场、场景切换仍由原有 `stage-cast` / `scene-slate` 接管。

## 3. 组件清单

| 组件 | 触发 | 动画 | 代码 |
|---|---|---|---|
| 路由协议条 | `render()` 路由变化 / 首次挂载 | 细线 `route-line` + 光带 `route-band` + 标签 `route-tag-in`；560ms 后淡出；期间暂时隐藏缓存/更新条避免重叠 | `motion.js` `playRouteFx`、`app.js` render、`app.css` `.route-fx*` |
| 内容区进入 | 路由变化/首次挂载 | `.view.is-route-enter` → `route-view-in`（返回 `route-view-back`）；`.game-view` → `route-game-in` | `app.js` + `app.css` |
| 菜单/历史/图鉴等 sheet | 打开 | 遮罩 `motion-scrim`、面板 `motion-sheet`、头部 `motion-item`、菜单项错峰 | `game.js` 既有 `.hud-sheet*` + `app.css` |
| 弹窗（开局/失败/确认） | `openModal` | 遮罩 `motion-scrim`、卡片 `motion-card`、直接子项 `motion-item` 错峰 | `ui.js` 既有 `.modal*` + `app.css` |
| 行动预览 | 点击行动 | 遮罩 + 卡片上浮 | `.action-preview*` + `app.css` |
| 阅读器节拍 | 每拍插入/替换 `.hud-beat-inner` | 5px 上浮 + 淡入；不延迟打字机 | `.hud-beat-inner` + `app.css` |
| 终端接入 | 打开终端 overlay | 遮罩淡入 + `.mt-shell` 轻推入 | `terminal.js` overlay + `terminal.css` |
| 按下反馈 | 按钮/菜单项/步骤/关闭键 | 1px 下压、.982 缩放；不改变尺寸 | `app.css` `:is(...):active` |
| 缓存/更新条让位 | 路由协议条播放期间 | 淡出 + 上移 4px，结束后恢复 | `body.is-route-fx` + `app.css` |

## 4. 设计取舍

- **不铺满全屏的终末地式大裁切**：这是手机横屏 PWA，大转场会挡住操作、增加延迟；协议条 + 内容进入已能表达“系统切换”，且 `pointer-events:none` 不阻塞点击。
- **保留暖纸/墨绿主视觉**：协议条用深墨绿底 + 青色竖线 + 纸色文字；不改品牌色、不引入工业警示黄/橙做主色。
- **不装饰舞台**：舞台立绘已有呼吸/入场/表情，继续加只会抢戏；动效集中在“功能层”（路由、面板、弹窗、阅读器、终端、按下）。
- **阅读器轻**：每拍只做 5px/260ms 上浮；打字机仍是主节奏，避免翻页感过重。
- **弱机型**：全部 CSS transform/opacity；无 `filter: blur` 动画；无 JS 逐帧；路由条只一个 DOM 层。

## 5. 验证

- 单测：`tests/motion-transitions.test.js`（路由元数据/方向、render 接入、CSS 分层/错峰/减弱动效、无外部资源/品牌名）；`tests/viewport-recovery.test.js` 仍通过。
- 浏览器 QA（`tmp/qa-r49-motion.mjs`，iPhone 横屏 956×440）：
  - 前进 title→settings：`#routeFx.is-on`、`data-dir=forward`、标签 `02 / SETTINGS 设置`、`.view` `animationName=route-view-in`、`route-tag-in`、`route-line`；560ms 后自动结束。
  - 返回 settings→title：`data-dir=back`、标签 `00 / TITLE 标题`、`route-view-back`。
  - `prefers-reduced-motion: reduce`：无路由条、动画 `none`。
  - 截图：`docs/qa/mobile-next/r49-01-route-settings-956.png`、`r49-02-route-back-title-956.png`、`r49-03-reduced-motion-956.png`。
- 弹窗：`qa-r48-viewport` 加断言（`motion-scrim`/`motion-card`/子项 `motion-item`），视口稳态仍 440 正常。
- 游戏：`qa-r49-game-motion`（基于反馈 QA）断言阅读器 `motion-beat`、菜单 `motion-sheet`/`motion-scrim`、菜单项错峰 60/85/110/135ms；截图 `r49-04-game-menu-mid-956.png`、`r49-05-game-menu-settled-956.png`。
- 全量：89 个测试文件 / 144 个用例通过；构建 `n202612291747`（11.2MB / 581 文件 / 583 预缓存；zip 9.3MB / 584；SHA-256 `7d691db1e67c09fd2b3cdd7349b105f9fe683f43db01b001676df50e2b92f50b`）。

## 6. 未做 / 下一步

- 真机 60fps 与 OLED 拖影未测；需要你在手机上确认“快但不闪”。
- 设置/前置处理**步骤内**的面板切换目前只跟路由/局部重绘，没有单独的方向性步骤过渡；下一步可加 `setup-step` 内容滑动与进度条填充。
- 底部行动栏“锁定→解锁”可加一次细线扫过；终端内 iframe 的页签切换属于 terminal-demo 内部，本轮未动。
- 弹窗/sheet 关闭目前是即时移除，没有退出动画（避免关闭延迟/误触）；若需要可加 120ms 退出。
- 未加 UI 音效；现有 `playForRoute` 仍只切音乐。若加，需可关且不与 SFX 抢。

## 7. 第二轮补齐（2026-12-30 · 步骤内过渡 / 解锁扫线 / 弹窗退出 / 音效）

对应上一轮“未做/下一步”的第 2、3 项：
- **前置处理步骤内过渡**：`goStep` 方向性 `setup-step-in`（前进右侧 14px）/ `setup-step-back`（返回左侧 14px），`.setup-progress i` 2px 渐变细线按 25%→50%→75%→100%（0.44s）；`setSetupProgress` 初始 25%；`uiStep` 音效。
- **行动栏解锁扫线**：`takeActionbarUnlock` + `.hud-bottom.is-unlocking`；`.hud-actionbar::after` `action-unlock-sweep` 0.8s；`.hud-send` `send-ready` 0.84s；`uiUnlock`；读完本段/跳到末尾/打字完成触发，锁定时不触发。
- **弹窗退出**：`ui.js` 先 `is-closing` 收束 160ms 再移除；`motion-scrim-out` + `motion-card-out`；`uiClose`；reduced-motion 立即移除。
- **UI 音效**：`uiNav`（路由链接）、`uiStep`（步骤）、`uiClose`（弹窗关闭）、`uiUnlock`（行动解锁）；仍受设置里音效开关/音量控制；全局 click 监听读取 `data-sfx`（`none`/自定义/路由链接），其余仍 `click`。
- **验证**：`qa-r50-setup`（25→50→75→100、前进/返回/完成回看）、`qa-r49-game-motion`（`action-unlock-sweep`/`send-ready`）、`qa-r48-viewport`（`is-closing`/`motion-scrim-out`/`motion-card-out` 后移除）、`qa-r49-motion`（路由回归）；全量 89 文件/144 用例。截图：`r50-01-actionbar-unlock-956.png`、`r50-02-step-forward-956.png`、`r50-03-step-back-956.png`、`r50-04-modal-closing-956.png`、`r50-04-step-finish-back-956.png`。
- **注意**：`setup-progress` 的视觉填充在截图里看起来接近整条渐变线（断言以 `style.width` 为准）；如需更明显的分段刻度，下一步可改成分段或 `transform: scaleX`。
