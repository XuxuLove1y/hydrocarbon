# 烃 / Hydrocarbon

> **规则交给程序，故事留给你。**  
> 一套本地优先的 **AI 角色扮演前端**（类似 SillyTavern / Chatbox）+ 内置 **TRPG 规则与记忆引擎**。你照常导入世界书/人物卡、接自己的模型 Key；角色还拥有持续记忆、自己的日程与想法，会在终端主动找你聊天，检定/时间/物品由程序结算，而不是聊着聊着就散了。

[![License: AGPL v3](https://img.shields.io/badge/license-AGPL--3.0-2f6f77.svg)](LICENSE)
[![PWA](https://img.shields.io/badge/PWA-offline--first-2f6f77.svg)](#怎么玩)
[![Live Demo](https://img.shields.io/badge/demo-150.109.232.110.sslip.io-b4864c.svg)](https://150.109.232.110.sslip.io/)

![烃 · 移动版发布页（含 Q 版烃基核心与实机动态演示）](docs/screenshots/landing-mobile-430.png)

## 这是什么东西

**先说清定位**：烃是一个**本地优先的 AI 角色扮演前端**——和 **SillyTavern（ST）/ Chatbox** 是同一类东西：

- 接你自己的模型 Key（推荐 DeepSeek 等，Key 只存在本机浏览器）；
- 导入自己的世界书、人物卡、素材（JSON / PNG / ZIP，图片可跳过）；
- 没有账号、没有后端数据库、没有内置剧情/IP。

**不同的地方**：在 AI 前端之上，烃多了一层 **TRPG 规则与记忆引擎**——检定、时间、物品、状态与因果由程序结算，角色有记忆和日程，还会主动在终端找你。所以它既能当「更省心的本地 AI 前端」用，也能支撑有规则、有后果的长期跑团。

## 为什么要做这个

有了 ST / Chatbox 之后，为什么还要再做一个？因为我拿普通 AI 聊天框跑团时，聊着聊着就容易出戏：

- 上一轮检定失败、掉了多少状态，过两句 AI 就忘了；
- 刚认识的 NPC，下一轮突然像老朋友一样熟络；
- 说好「明早码头见」，时间一推，这事就再也没下文；
- 所有角色都像围着主角转的工具人，没有自己的生活。

所以 **烃（Hydrocarbon）** 在 AI 前端之上，把「规则」和「叙事」拆开了：

- **角色真正有记忆**：经历过的事、说过的话、答应过的约定都会沉淀下来，不会聊过几轮就忘得一干二净。
- **有想法，会主动找你**：角色有自己的日程与在意的事，推进时间后会在「终端」里主动给你发消息，而不只是被动应答。
- **规则由程序记着**：行动卡、检定、时间、物品、状态与因果都由代码来算，AI 只专心写故事与对白，不会顺手改掉设定。
- **剧本用你自己的**：导入自己的世界书、人物卡和素材（JSON / PNG / ZIP 都支持，没有图片也能玩），工具本身不内置任何现成剧情或 IP。
- **存档都在本地**：模型 Key、存档、图鉴和素材存在你自己的浏览器里，断网也能进标题续玩；只有调用 AI 时需要联网。

> 当前版本：`n202612292021`（首包约 **11.3MB / 587 预缓存**）  
> 在线试玩：**https://150.109.232.110.sslip.io/**

## 怎么玩

1. 用 **iPhone Safari** 或 **Android Chrome** 打开 <https://150.109.232.110.sslip.io/>。
2. 竖屏会先看到发布页；按页面提示把网页**添加到主屏幕**（iPhone：点分享 → 添加到主屏幕；Android：点右上角 ⋮ → 安装应用/添加到主屏幕）。
3. 从桌面图标启动，横屏进入。
4. 首次打开需要自备两样东西：**云端模型 Key**（比如 DeepSeek，只存在本机浏览器）和**你自己的世界书/人物卡**（图片素材可跳过）。
5. 首次下载离线资源约 11.2MB，下完后断网也能进标题和续读之前的进度。

> 公网服务器在首尔，国内直连 11.2MB 首包实测大约 40 秒左右完成；想更快的话，推荐按 [SELF-HOST](docs/SELF-HOST.md) 自己部署到更近的线路。

### 界面预览

| 手机竖屏发布页 | 桌面/横屏发布页 |
| --- | --- |
| ![手机竖屏发布页](docs/screenshots/landing-mobile-430.png) | ![桌面发布页](docs/screenshots/landing-desktop-1280.png) |

| 横屏安装引导 | 首次下载进度（实时 MB / 速率） |
| --- | --- |
| ![横屏安装引导](docs/screenshots/install-sheet-landscape-956.png) | ![下载进度](docs/screenshots/cache-progress-430.png) |

截图里的场景与演示立绘仅作界面展示，实际游玩的角色、立绘与剧情完全由你导入的剧本决定。

## 宣传片

44 秒短片，画面来自发布页实机动效与实机界面演示（演示立绘为项目方提供，不含任何既有 IP）：

- 竖屏 9:16（小红书 / 视频号）：[hydrocarbon-promo-vertical-1080x1920.mp4](https://github.com/XuxuLove1y/hydrocarbon/releases/download/v0.1.1/hydrocarbon-promo-vertical-1080x1920.mp4) · 封面 [cover-vertical-1080x1440.jpg](https://github.com/XuxuLove1y/hydrocarbon/releases/download/v0.1.1/cover-vertical-1080x1440.jpg)
- 横屏 16:9（B站 / YouTube）：[hydrocarbon-promo-horizontal-1920x1080.mp4](https://github.com/XuxuLove1y/hydrocarbon/releases/download/v0.1.1/hydrocarbon-promo-horizontal-1920x1080.mp4) · 封面 [cover-horizontal-product-1920x1080.jpg](https://github.com/XuxuLove1y/hydrocarbon/releases/download/v0.1.1/cover-horizontal-product-1920x1080.jpg)
- 字幕：[hydrocarbon-promo.srt](https://github.com/XuxuLove1y/hydrocarbon/releases/download/v0.1.1/hydrocarbon-promo.srt)


## 近期修复（2026-12-29）

- **演绎模式（2026-12-30）**：独立于 RPG 的「玩家写剧情脚本 → AI 扩写」模式。标题「演绎模式」/ 顶栏「演绎」/ `#/perform`；左栏分幕脚本 + 设定 + 多项目 + 自动保存，右栏逐拍读成片；支持前情衔接、重写、复制、导出 Markdown、键盘单栏写作；不读世界书、不判定、不掷骰、不接终端，独立存储 `vmodel.perform.v1`，不写 RPG 存档。详见 [docs/perform-mode.md](docs/perform-mode.md)。

- **功能过渡补齐（2026-12-30）**：前置处理步骤前进/返回方向过渡 + 25→100% 细线进度条；行动栏解锁扫线 + 发送键轻亮；弹窗 160ms 收束退出；`uiNav/uiStep/uiClose/uiUnlock` 功能音效（受音效开关/音量控制，全局 click 读取 `data-sfx`）。详见 [docs/mobile-motion-endfield.md](docs/mobile-motion-endfield.md) 第 7 节。

- **功能过渡动效（2026-12-30）**：参考“终末地”的功能性过渡方法（方向/分层/扫描/编号标签/节拍；不复制其视觉资产），新增路由协议条、内容方向进入、面板/弹窗分层上浮与错峰、阅读器每拍轻入、终端接入、按钮按下反馈；支持 `prefers-reduced-motion`，不动既有舞台立绘动效。详见 [docs/mobile-motion-endfield.md](docs/mobile-motion-endfield.md)。

- **重新进入后画面向上偏移（2026-12-30）**：修复 iOS 横屏工具栏/重新进入后 374px 视口被误判成软键盘（textarea focus 残留）导致 `--app-vh=374`、弹窗只覆盖 374 的问题；现在只有 focus 且缩小 ≥max(90px,22%) 才算键盘，否则回退整屏；弹窗改用 `--app-vh`/`--game-vh` 与 `--kb-top`；重新进入/窗口 focus 自愈。QA：374+focus → 440、弹窗 0–440；真键盘 230/160 → 弹窗 160–390。

- **改为第三人称叙事（2026-12-29）**：统一声音从第二人称“你”切到**第三人称限知**——玩家首次出现用角色名、之后用名字或她/他；叙述层不用“你/我”指代玩家（对白里可对玩家说“你”）；开场与行动一致；范本“林夏”占位强制替换；校验器新增 `second-person`/`first-person` 并触发重写。真实 DeepSeek：开场 21 拍（“周衡坐在靠窗的位置……”）、行动 17 拍；A/B 805 字/16 段首轮通过。详见 [docs/narrative-framework.md](docs/narrative-framework.md)。

- **风格统一（2026-12-29）**：不再把 16 种 Gal 当 16 套文风拼贴——新增「统一声音宪法」（第二人称“你”、中短句、现代干净口语、克制的温度、比喻只从现场物件长出来）；16 张类型笔法卡改为**场景观察卡**（只决定看什么/听什么，不决定怎么说）；**开场与行动叙述都统一用“你”**，开场也走场景流，不再强制 15 段/心理/钩子。真实 DeepSeek：开场 18 拍（echo=0）、行动 29 拍。详见 [docs/narrative-framework.md](docs/narrative-framework.md)。

- **Gal 类型语料扩充到 16 种（2026-12-29）**：新增 8 种——水仙（医院/临终/公路）、交响乐之雨（雨/音乐/书信）、CLANNAD（小镇/坡道/家庭日常）、月姬（古宅/森林/黑暗）、寒蝉鸣泣之时（夏日/民俗恐怖）、命运石之门（都市/中二/科幻独白）、Ever17（深海/封闭空间/悬疑）、装甲恶鬼村正（剑戟/战斗/理念）；类型笔法卡 8→16，原创同类型范本 4→8。短引文+技法+风险分析，版权片段不进提示词/发行包。全文：[docs/narrative-corpus-gal.md](docs/narrative-corpus-gal.md)。

- **经典 Gal 类型语料（2026-12-29）**：收集 8 种「重描写轻对白」类型选段——AIR（夏日/海边）、腐姬（雨/归乡）、白色相簿2（雪/都市）、樱之诗（樱/死亡）、素晴日（天空/存在）、魔法使之夜（夜/古宅）、星之梦（废墟/末世）、沙耶之歌（异化/恐怖）；短引文+技法+风险分析，提炼 8 张类型笔法卡加入场景流提示词，另写 4 段原创同类型范本。商业脚本受版权保护，只做短引文研究，不进提示词/发行包。全文：[docs/narrative-corpus-gal.md](docs/narrative-corpus-gal.md)。

- **叙述框架重做（2026-12-29）**：针对“像填表一样输出正文”，收集公版文本与原创范本，提炼「场景流」笔法（具体有取舍、视角有偏好、对白像活人、结果藏在变化里、收束留余味、去 AI 腔）。移动端行动叙述默认改用场景流提示词：不再强制 15 段/心理段/钩子、不逐项复述 RESULT/OUTCOMES、不报菜名；注入 3 段原创范本与反例，保留身份、终端所见即所得、金额/物品/失败/观察等硬规则。框架与语料见 [docs/narrative-framework.md](docs/narrative-framework.md)、[docs/narrative-corpus.md](docs/narrative-corpus.md)；真实 DeepSeek 同场景 A/B：旧 1284 字/21 段 → 新 566 字/11 段，完整对局行动 16 拍。

- **立绘/说话人/终端/输入（2026-12-29）**：立绘只展示本页真正出现、说话或被点名的角色（无戏份空台；玩家/心理/系统提示不再默认挂立绘）；有/无脸部数据的立绘统一按头到腰可见高度缩放；阅读器与立绘整体下移 8px；物件拟声词（如「咔哒」）不再归给人物，引语后的说话人（「…」室友靠在门边）正确归属；男友等无名 NPC 按称呼使用男性剪影；玩家身份规则——玩家只扮演当前角色，不再被叫作设定里的其他主角/称谓；终端提示所见即所得（虚构新消息/新邮件/未读红点会先修订再剥离，终端没有实际消息就不显示）；行动输入框在键盘平移时保持可见。

- **软键盘下拉后输入框消失/无法粘贴**：接口密钥改为可遮罩文本输入，新增「粘贴 / 显示」按钮；键盘弹出时自动把焦点输入滚进可视区，键盘收起后恢复高度。
- **开局场景变成复述玩家提示词**：玩家开局描述只作为导演要求，不再被当成开场白；AI 生成失败/复述时会自动重试，仍失败则明确报错并允许重试，不会写入假开局。
- **行动后只剩判定结果**：裁决或叙述失败会恢复行动前状态、弹窗说明原因并支持「再试一次」；模型直接输出纯文本叙述时也会被正常接收（不再要求必须包 JSON）；事实核对请求异常时保留已生成正文。

- **发行包默认值（2026-12-29）**：发行包**不预填任何中转或自定义（OpenAI 兼容）接口 URL 与模型名**；自定义接口默认留空，请在「设置 → 云端模型」里填写你自己的可用地址与模型（HTTPS）。DeepSeek / OpenAI 只使用内置官方地址。如果之前保存过旧的自定义接口，请到设置里更新或改用 DeepSeek；额度不足（403 `insufficient_user_quota`）会明确提示“余额/额度不足”，不再误报 Key 无效。

## 主要功能

- **AI 前端 + 规则硬结算**：接自己的模型 Key、导入世界书/人物卡；行动卡、检定、时间、物品、状态与因果由程序判定，AI 负责叙事和对白。
- **记忆、日程与主动消息**：角色记住经历、按日程推进生活，并在终端主动联系你（具体表现取决于世界书、人物卡和模型）。
- **按拍阅读器**：旁白 / 对白 / 心理逐拍呈现，支持自动播放、快进、续读与历史回顾。
- **世界书与人物卡导入**：支持 JSON / PNG / ZIP，人物、场景、物品素材自动匹配，也可纯文本游玩。
- **完整游玩界面**：行动卡、背包、地图、人物图鉴、终端、商店、存档、设置与用量统计。
- **离线优先 PWA**：Service Worker 预缓存资源，本机 IndexedDB / localStorage 存档，断网可进标题与续玩。
- **独立横屏设计**：专门为手机横屏重做的 UI，不是桌面网页硬缩放。
- **存档导入导出**：设置里可导出存档、书库与素材备份（备份**不含**模型 Key）。

## 适合谁

- 喜欢 TRPG、文字冒险、互动小说，但凑不齐人或时间的人；
- 自己写世界书、捏 OC 人物卡，想让 AI 当叙事引擎而不是单纯陪聊的人；
- 在意规则一致性、角色记忆、后果与长期故事走向的人；
- 愿意自备模型 Key 与剧本、接受「工具不内置 IP」的人。

## 目录与架构

```text
apps/mobile/          独立移动版 PWA（原生 HTML/CSS/JS，无框架）
apps/importer/        导入工作台（iframe，解析 JSON/PNG/ZIP 与素材匹配）
apps/web/offline/     浏览器内离线 API：接管 /api/*，AI 请求从浏览器直连模型服务商
apps/web/features/    移动端复用的视觉、场景特效、图鉴、终端等模块
apps/web/assets/      默认剪影、物品图标、动作图标、字体（Inter, OFL）
packages/             规则、框架、世界书、人物卡、模型、导入器等纯 JS 模块
tools/                本地构建服务、移动端构建/封包、媒体压缩脚本
content/ + assets/    默认场景包等构建素材（不含私人用户内容）
docs/                 架构说明、自建指南、素材授权与截图
```

- 没有服务器端数据库、没有账号系统、没有数据埋点；所有 `/api/*` 请求由 `boot.js` 拦截到本地离线引擎，模型请求从浏览器直连服务商。
- 详细说明见 [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)。

## 本地构建与自建部署

### 方式 A：直接部署 Release 静态包（最省事）

从 [Releases](../../releases) 下载最新的 `hydrocarbon-mobile-next-*.zip`，解压到任意支持 HTTPS 的静态站点根目录即可。纯静态 PWA，不需要 Node 后端，Caddy / Nginx / 对象存储都能跑。

- 当前版本：`n202612292021`（9.3MB zip / 588 文件；SHA-256 `8e2d19c9…fdaf2cf8`）
- Caddy 配置与部署细节见 [docs/SELF-HOST.md](docs/SELF-HOST.md)。

### 方式 B：从源码构建

需要 Node.js ≥ 20、Python 3（带 Pillow）；仓库已自带压缩好的 m4a 背景音乐，不需要额外装 ffmpeg。

```bash
# 1) 启动本地构建服务（提供默认素材包 API，默认 8787）
node tools/server.mjs

# 2) 另开终端构建移动版 PWA
node tools/build-mobile-next.mjs

# 3) 封包
node tools/package-mobile-next.mjs
# 产物：dist/hydrocarbon-mobile-next/ 与 dist/hydrocarbon-mobile-next.zip
```

本地预览可直接在 `dist/hydrocarbon-mobile-next` 下起一个静态服务（`localhost` 可直接测 Service Worker，手机真机需要 HTTPS）。

## 隐私与数据

- **模型 Key**：只存在你的浏览器本地，只用来向你选的模型服务商发请求，不经过本项目服务器。
- **书库、人物卡、素材、存档、图鉴**：全部存在本机浏览器，不上传。
- **导出备份**：设置 → 导出存档备份（备份**不含模型 Key**）。
- **无统计、无广告、无账号**。换设备或清理浏览器站点数据前记得先导出备份。

## 目前的局限

- 完整游玩仅支持**手机横屏**；竖屏进入会看到发布页或横屏提示。
- 需要自备模型 Key 和剧本；**不内置剧情、角色或任何第三方 IP**。
- 和 SillyTavern / Chatbox 相比，它更偏「带规则与记忆的 TRPG 前端」：没有 ST 那么丰富的插件/预设生态，也不做通用聊天客户端；如果你只想要纯聊天，ST/Chatbox 更合适。
- 是添加到主屏幕的 PWA，**不是**应用商店原生 App。
- 离线可进标题和续读，但 **AI 生成仍需联网**。
- 暂无云同步、多端同步、联机、语音朗读或创意工坊。

## 素材与免责声明

- 默认场景、通用剪影、物品图标与内置 BGM（6 首 m4a）均随项目提供，详见 [docs/ASSETS.md](docs/ASSETS.md)。
- 发布页演示立绘由项目作者提供，仅作界面展示，不代表任何既有作品或角色。
- 本项目与任何既有游戏、动漫、小说、角色或组织无关联。用户导入的内容由用户自行确保权利。

## 许可证

代码以 **GNU Affero General Public License v3.0（AGPL-3.0）** 开源，见 [LICENSE](LICENSE)。  
如果你修改并将本软件作为网络服务向他人提供，需按 AGPL-3.0 开放对应源码。

## 参与和反馈

- 遇到 Bug 或有想法：欢迎提 GitHub Issues（附构建号、设备型号和复现步骤，**注意不要贴 API Key 或私人存档**）。
- 安全问题请按 [SECURITY.md](SECURITY.md) 私下反馈；贡献代码见 [CONTRIBUTING.md](CONTRIBUTING.md)。

---

### English Summary

**Hydrocarbon (烃)** is an AI-driven TRPG narrative engine delivered as a local-first, landscape mobile PWA. Characters keep persistent memories, own schedules and agendas, and proactively message you in the in-game terminal instead of only reacting. Rules, checks, time, items and consequences are settled by a deterministic engine, while the LLM handles narrative and dialogue. Bring your own model key and worldbook/character cards (JSON/PNG/ZIP); saves, codex, assets and keys stay in your browser. Licensed under AGPL-3.0; no third-party IP, story or character assets are bundled. Live demo: <https://150.109.232.110.sslip.io/>.
