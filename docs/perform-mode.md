# 演绎模式：独立于 RPG 的「写脚本 → AI 扩写」模式

> 需求：做一个独立于 RPG 模式的演绎模式，玩家写剧情脚本，AI 扩写。
> 构建：`n202612292021`（2026-12-30）；入口：标题「演绎模式」/ 顶栏「演绎」/ `#/perform`；Release v0.1.14。

## 1. 定位与边界

- **玩家是作者/导演，不是角色**：玩家写每一幕的剧情脚本（事件、动作、对白、氛围、结尾），AI 按脚本扩写成第三人称成片。
- **独立于 RPG**：不读世界书/书架/角色卡，不生成开局、行动卡、判定、骰子、属性、好感、日程、终端、系统提示、存档；走独立路由 `#/perform`、独立存储 `vmodel.perform.v1`、独立接口 `POST /api/perform/expand`；不写 RPG 存档（QA 亲测 `/api/strict/saves` 仍为 0）。
- **共享的只有模型配置**：复用「设置 → 云端模型」的 provider/Key/额度；不配模型也能写脚本并自动保存，扩写前会提示去配置。
- **统一声音延续**：成片沿用第三人称限知、中短句、现代干净口语、克制的温度、比喻从现场长出来；不写“你/我”叙述（对白里可），不跑 RPG 机制；校验器 `narrationStyleIssues(..., {narrativeProfile:"scene"})` 直接复用。
- 入口：标题主按钮旁「演绎模式」+ 标题提示 + 顶栏「演绎」；路由协议条 `06 / PERFORM | 演绎`。

## 2. 数据模型（独立存储）

`localStorage["vmodel.perform.v1"]`：

```json
{
  "version": 1,
  "activeId": "pj_...",
  "projects": [{
    "id": "pj_...", "title": "雨停之前", "tone": "克制、都市", "premise": "林夏与周衡在旧城区重逢……",
    "createdAt": "…", "updatedAt": "…",
    "scenes": [{
      "id": "sc_...", "title": "第一幕", "script": "雨夜，林夏回到旧城区……",
      "error": "",
      "expanded": {
        "title": "雨停之前", "beats": [{"type":"narration","text":"…"},{"type":"speech","speaker":"周衡","text":"「你还是老样子。」"}],
        "summary": "≤100字事实摘要", "scriptHash": "…", "scriptSnapshot": "…", "expandedAt": "…",
        "stats": {"chars": 763, "paragraphs": 15, "issues": []}, "warning": ""
      }
    }]
  }]
}
```

- 多项目：`我的演绎` 弹窗可打开/删除/新建；新建空白演绎会复用当前空白项目，避免垃圾项。
- 分幕：每幕独立脚本/成片/错误；`＋ 新分幕`；删除本幕（≥2 幕时）；自动重排“第一幕/第二幕…”。
- 脏状态：`scriptHash` 与当前 `script` 不一致 → 状态显示“脚本已改，成片可能过期”，按钮变“重写本幕（脚本已改）”；不会偷偷覆盖成片。
- 自动保存：输入 320ms 防抖 + 切换/扩写/离开时立即落盘；状态栏显示“已保存 HH:MM”；`pagehide`/`visibilitychange` flush。
- 成片为准：只导出 `expanded` 的幕；未扩写的幕跳过。

## 3. 使用流程

1. 标题点「演绎模式」→ 默认新建/恢复上次项目。
2. 写标题、基调、可选设定/角色（默认折叠，标注“已填”）；点「＋ 新分幕」逐幕写脚本。
3. 写本幕脚本：动作、对白、氛围、结尾；示例：
   > 雨夜，林夏回到旧城区，在便利店门口遇见周衡。两人都没带伞。周衡：「你还是老样子。」林夏没接话。结尾：周衡把伞递过去，林夏没有接，转身走进雨里。
4. 点「AI 扩写本幕」→ 右栏进入 `EXPANDING` 扫描态 → 成片；逐拍阅读（点击成片 / ← → 按钮 / 键盘 ←→），进度 `1 / N`，末拍提示“本幕完”。
5. 写下一幕再扩写：自动把前几幕的 **摘要 + 收束两拍 / 未扩写脚本节选** 带给模型做前情衔接；已扩写幕按摘要，未扩写幕给脚本节选。
6. 「重写本幕」重跑；「复制本幕」「导出成片」导出 Markdown；「我的演绎」管理项目。

## 4. 提示词与校验（`packages/framework/src/perform.js`）

- System：AI 扩写者；**不是 RPG**（禁判定/骰子/属性/行动卡/好感/日程/任务/终端/系统提示/存档/选项）；统一声音（第三人称限知；叙述不用你/我；对白可；中短句/2–5 句段/现代口语/比喻限 1–2/克制温度）；扩写原则（脚本是骨架、兑现事件/台词/关系/结尾、可补过渡但不得改主线、对白保留说话人可润色、具体取舍、情绪落身体、收束、不总结）；16 条观察参考（只选 1–3 条）；JSON 输出。
- User：项目标题/基调、设定与角色、前情（前 4 幕摘要/收束/未扩写节选）、本幕 `第 i / total 幕`、**玩家脚本原样**、任务（若脚本短则扩到 9–15 段/900–1500 字；若脚本长则保留关键事件不压缩）。
- 输出 JSON：`{title, beats:[{type:"narration|speech|thought|quote", speaker?, text}], summary}`；只允许四种 beat；`system/effects/commits/options` 直接丢弃；对白自动补「」、心理补（）、引用补《》，并从 `名字：「…」` 推断/去除说话人前缀；最多 40 拍。
- 校验：`beatsToReaderText` → `narrationStyleIssues(scene)`；严重项（too-short/too-few/second-person/first-person/report-tone/cliche-pile/mechanical-transitions/thought-purposeful 等）触发重写；最多 3 次（前两次用 `performRetryInstruction` 给可执行修正）；若 3 次仍有问题，返回最佳结果并带 `warning`（UI 显示“建议重写本幕”，不假装完美）。
- 真实 DeepSeek 单次：15 拍 / 763 字 / 0 issues / 9.3s；保留脚本台词“你还是老样子”，补了“你怎么在这儿”等自然对白，第三人称，无 RPG 词。

## 5. 界面与动效

- 横屏双栏：左“剧本”（标题/基调/设定折叠/分幕/脚本/状态/删除/扩写），右“成片”（暗色阅读区、单拍居中、进度、复制/导出）。
- 空态、忙碌扫描线（`EXPANDING` + `pf-scan`）、错误态（人话 + 再试一次）、脏状态、warning、项目弹窗。
- 键盘打开：`body.kb-open` 下收成**单栏写作**（隐藏标题/成片/设定/分幕/说明），只留脚本与扩写按钮；关闭键盘恢复（QA：230px 可视区，textarea 119–184、按钮 190–219）。
- 路由/弹窗/协议条沿用第 49 轮功能过渡；`06 / PERFORM | 演绎`。
- 动效：`.pf-beat` 260ms 轻入、扫描线；`prefers-reduced-motion` 关闭。

## 6. 验证

- 单测 `tests/perform-mode.test.js`（5 项）：提示词（脚本原样/前情/非 RPG/第三人称/JSON）、解析规范化（围栏、说话人、心理、引用、丢弃 system/effects）、校验（你/我、报告体、过短、对白里的你允许、重试指令）、Markdown 导出与 hash、独立路由/存储/接口/构建/入口/模拟 AI。
- 模拟 AI 浏览器 QA（`tmp/qa-r51-perform.mjs`，956×440，本地 mock）：
  - 标题入口 → `#/perform`；无 `.game-view`/`.hud-actionbar`/`.hud-terminal`；1 空幕；provider 已识别。
  - 第一幕：20 拍/703 字；无 RPG 词；状态“本幕已成片”；`localStorage` 落盘；mock 收到脚本/设定。
  - 翻拍 `1 / 20` → `2 / 20`；第二幕：20 拍，mock 收到第二幕脚本 + 前情摘要；复制 Markdown 730 字；脚本改动 → 脏提示 + “重写本幕（脚本已改）”。
  - RPG 存档 `/api/strict/saves` 仍 0 条；刷新后恢复标题/两幕/路由；项目弹窗 1 行。
  - 截图：`docs/qa/mobile-next/r51-00-title-956.png`、`r51-01-perform-empty-956.png`、`r51-02-perform-scene1-956.png`、`r51-03-perform-scene2-956.png`、`r51-04-perform-restored-956.png`、`r51-05-perform-projects-956.png`。
- 真实 DeepSeek QA（`tmp/qa-r51-real.mjs`）：第一幕 15 拍/763 字、0 issues、9.3s；截图 `r51-real-956.png`。
- 键盘 QA（`tmp/qa-r51-kb.mjs`）：`body.kb-open`、`--app-vh=230`、标题/成片隐藏、脚本与按钮都在可视区；关闭恢复 440；截图 `r51-06-perform-keyboard-956.png`。
- 回归：全量 90 个测试文件 / 150 用例通过；原有 RPG/反馈/视口/动效 QA 仍通过（本轮未改 RPG 数据链路）。

## 7. 已知边界 / 下一步

- 一次扩写一次 AI 调用（无流式、无逐步显示）；真实调用 ~9s，长脚本/复杂设定可能 20–60s。
- 只有“最近一次成片”，没有版本历史/对比；重写会覆盖上一版成片。
- 幕标题自动“第 N 幕”（成片里有 AI 起的小标题）；暂不支持手动改名/拖拽排序；只支持正文导出 Markdown，不导出单独剧本或 JSON。
- 演绎项目**不在** RPG 的“导出存档备份/重置”里；目前删除项目不可恢复（弹窗有警告）。下一步可加 ZIP/JSON 备份与导入。
- 不做人物立绘/舞台/配音/BGM 绑定；不读取世界书/图鉴；纯文字成片。
- 单次脚本上限 6000 字（超出请拆幕）；项目/分幕数量未硬限，但本机 localStorage 有容量上限。
- 真实 DeepSeek 只跑了 1 个简短样本；更多题材（群像/悬疑/战斗/亲密）还需盲测；提示词里 16 条观察参考只给 1–3 条，后续可按脚本自动选卡。
- 标题页/落地页宣传未改；演绎模式的介绍目前只在标题按钮/提示与顶栏。
