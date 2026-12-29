// 演绎模式（独立于 RPG）：玩家写剧情脚本，AI 扩写成第三人称成片。
// 纯函数模块：提示词、JSON/beats 解析与规范化、文风校验、重写指令、Markdown 导出。
// 不依赖世界书/存档/判定/终端/行动卡；只复用统一声音与文风检查。
import { narrationStyleIssues } from "./narration-style.js";

export const PERFORM_STORAGE_KEY = "vmodel.perform.v1";
export const PERFORM_READER_TYPES = ["narration", "speech", "thought", "quote"];

const CLICHE_NOTE = "禁用套话：仿佛在诉说着、空气中弥漫着、嘴角勾起一抹、眼神复杂、一丝不易察觉、这一刻、命运的齿轮、心中五味杂陈、不由得、不由自主、缓缓地、轻轻地、深深地、仿佛整个世界都安静了。";

const OBSERVATION_HINTS = [
  "光/热/反光/汗与黏/距离（夏日、海边、户外）",
  "雨声/车窗/站台/木造/潮气；让环境先说话（雨、归乡、旧地）",
  "雪把声音和颜色吃掉、手与皮肤的温度、肩膀/呼吸（雪、都市、关系）",
  "月光/花瓣/泥/归宿；意象链要有方向（樱、季节、死亡）",
  "光暗/边界/重复与尺度变化（天空、存在、哲思）",
  "建筑/常春藤/冷气/呼吸/回声；名词准、动词有方向（夜、古宅）",
  "灰色雨烟/变形的日常设施/水声/旧物（废墟、末世）",
  "错乱颜色/粘液/气味/器官；一个触觉动作胜过十个形容词（异化、恐怖）",
  "窗/走廊/消毒水/被褥/窗外的天；留白，对白只留一两个音节（医院、临终）",
  "雨声/石砌路/琴声/信纸/旧城；让雨把城市与距离串起来（雨、音乐、书信）",
  "坡道/校门/饭桌/电视声/邻居；用重复与距离写日常（小镇、家庭）",
  "年/月/蝉/村名先给日常坐标，再让一点“不对”渗进来（夏日、民俗恐怖）",
  "宇宙/有限无限/观测/时间；只做开场或主题段（都市、科幻独白）",
  "下沉/水压/冷/月远离/重复动词；空间感代替解释（深海、封闭空间）",
  "剑戟/战斗：声音→轨迹→颜色→冲击→身体；动词优先（战斗、理念）"
];

export function hashPerformScript(text = "") {
  const input = String(text || "");
  let hash = 5381;
  for (let i = 0; i < input.length; i += 1) hash = ((hash << 5) + hash + input.charCodeAt(i)) >>> 0;
  return hash.toString(36);
}

export function buildPerformExpandPrompt({ project = {}, scene = {}, index = 0, total = 1, previous = [] } = {}) {
  const title = String(project.title || "未命名演绎").trim().slice(0, 60);
  const tone = String(project.tone || "").trim().slice(0, 80);
  const premise = String(project.premise || "").trim().slice(0, 2500);
  const sceneTitle = String(scene.title || `第${index + 1}幕`).trim().slice(0, 40);
  const script = String(scene.script || "").trim().slice(0, 6000);
  const prev = (Array.isArray(previous) ? previous : []).slice(-4).map((item, i) => {
    const parts = [`【前第${i + 1}幕】${String(item.title || "前幕").trim().slice(0, 40)}`];
    if (item.summary) parts.push(`摘要：${String(item.summary).trim().slice(0, 260)}`);
    if (item.ending) parts.push(`上一幕收束：${String(item.ending).trim().slice(0, 280)}`);
    if (item.script) parts.push(`未扩写脚本节选：${String(item.script).trim().slice(0, 260)}`);
    return parts.join("\n");
  }).join("\n\n");

  const system = [
    "你是『烃』「演绎模式」的 AI 扩写者。玩家写剧情脚本，你把它扩写成可直接阅读的成片。",
    "【这不是 RPG】不要判定、骰子、属性、行动卡、好感、日程、任务、终端、系统提示、存档、选项，也不要写“行动成功/失败/结算/本轮/玩家”；不替角色决定后续剧情，不写“接下来可以……”。",
    "【统一声音（最高优先级）】",
    "1. 第三人称：叙述层不用“你”或“我”指代任何角色；对白里角色可以自然说“你/我”。按脚本指定的主角/视角人物写；未指定时选主要角色做贴身第三人称；不跳进其他角色的脑子。",
    "2. 句法：中短句为主；长句一次只做一件事；段落以 2–5 句为主；允许一句成段，但不要连续碎段、不要为节奏硬断行。",
    "3. 语域：现代、干净的口语书面语；不古风、不翻译腔、不中二、不网文、不抖机灵、不写金句；幽默来自动作与对白，不来自叙述者吐槽。",
    "4. 比喻只从现场物件里长出来；一页最多 1–2 个明喻；" + CLICHE_NOTE,
    "5. 温度：克制的旁观，冷里有暖；不煽情、不犬儒、不总结、不替角色解释心理。",
    "【扩写原则】",
    "A. 脚本是骨架，不是待复述的摘要：先把脚本读成“此刻谁在做什么、空气和光是什么样、谁先开口”，再把它写成一个正在发生的场景。",
    "B. 脚本里的关键事件、人物关系、台词归属、结尾/反转必须兑现；可以补过渡、动作、感官与生活细节，但不得改写设定、添加会改变主线的重大事件或替玩家把结局写死（除非脚本明确要求）。",
    "C. 脚本里写到的对白保留说话人和意思，可润色；脚本没写对白的地方，按人物性格补少量自然对白，不要每个人都像旁白代言人。",
    "D. 具体但有取舍：每段选 2–4 个能承载情绪或信息的细节（手的动作、物件位置、声音、温度、气味），不要报菜名。",
    "E. 情绪落在身体和物件上；结果藏在现场变化里；不写“他感到紧张/她很温暖/心情复杂”，让读者自己看出来。",
    "F. 收束落在一个动作、一件东西、一句没说完的话或一个安静画面上；不要总结、不要喊口号、不要“接下来会怎样呢”。",
    "G. 玩家脚本可以有省略、跳跃、只写几句；你用场景把它填满，但不要编造与脚本冲突的事实。",
    "【观察参考（只决定写什么细节，不决定文风；按脚本题材选 1–3 条，不要全用）】",
    ...OBSERVATION_HINTS.map((line) => "- " + line),
    "【输出格式】只返回一个 JSON 对象，不要 Markdown、解释、标题或代码块：",
    "{\"title\":\"本幕场景名（≤20字，可沿用幕名）\",\"beats\":[{\"type\":\"narration|speech|thought|quote\",\"speaker\":\"仅 speech 需要\",\"text\":\"\"}],\"summary\":\"≤100字的本幕事实摘要，供下一幕衔接\"}",
    "【beats 要求】",
    "- narration：每个 beat 是一个逻辑段（2–5 句），不要把一句话拆成一页，也不要把多个动作/场景塞进一段；不要以“首先/其次/然后/最后”串场。",
    "- speech：text 必须是「台词」，speaker 必填；同一说话人连续发言放同一 beat；不要把说话人写进 text 开头。",
    "- thought：用（）包裹，最多 0–2 个；用第三人称（名字/她他）或省略主语，不要用“我”；只写一闪而过的感受/犹豫/身体反应，不写计划、决定、下一步。",
    "- quote：引用/纸条/文件/歌词等，用《…》包裹；不要出现“系统提示/终端提示/PRTS/状态栏”。",
    "- 不要输出 system、effects、commits、options、choices 或任何 RPG 字段；不要出现 [PRTS：…]、[STATUS|…] 等旧标记。",
    "- 规模：9–15 个逻辑段、约 900–1500 个中文字符；简单场景不少于 7 段/700 字；复杂场景最多 20 段/2600 字左右。",
    "- 脚本是中文就写中文；角色名、称呼、关系一律以脚本和设定为准，不要自行改名或换人称。"
  ].join("\n");

  const user = [
    `【项目】\n标题：${title}${tone ? `\n基调：${tone}` : ""}`,
    `【设定与角色】\n${premise || "（玩家未填写。不要自行添加会改变主线的设定；人物关系以本幕脚本为准。）"}`,
    `【前情】\n${prev || "（这是第一幕，没有前情。）"}`,
    `【本幕】\n第 ${index + 1} / ${total} 幕；幕名：${sceneTitle}`,
    `【玩家脚本】\n${script}`,
    `【本次任务】\n把上面的第 ${index + 1} 幕脚本扩写成成片。必须兑现脚本里的事件、台词（可润色）、人物关系和结尾；如果脚本很短，用场景、动作、感官与少量对白把它写成 9–15 段、约 900–1500 字；如果脚本已经很长，保留所有关键事件，不要压缩成摘要。只返回 JSON。`
  ].join("\n\n");

  return { system, user };
}

function stripFence(text = "") {
  return String(text || "").trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/i, "").trim();
}

function escapeRegExp(text = "") {
  return String(text).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function cleanLine(text = "") {
  return String(text || "").replace(/\r\n?/g, "\n").replace(/[ \t]+/g, " ").trim();
}

export function parsePerformExpansion(rawText = "", { index = 0 } = {}) {
  const text = stripFence(rawText);
  let parsed = null;
  try { parsed = JSON.parse(text); } catch (_) {}
  if (!parsed || typeof parsed !== "object") {
    const start = text.indexOf("{");
    const end = text.lastIndexOf("}");
    if (start >= 0 && end > start) {
      try { parsed = JSON.parse(text.slice(start, end + 1)); } catch (_) {}
    }
  }
  if (!parsed || typeof parsed !== "object" || !Array.isArray(parsed.beats)) {
    throw new Error("AI 没有返回可解析的成片 JSON（需要 title/beats/summary）");
  }
  const rawBeats = parsed.beats;
  const beats = [];
  const typeMap = { narrative: "narration", dialogue: "speech", speech: "speech", thought: "thought", inner: "thought", quote: "quote", quotation: "quote", reference: "quote" };
  for (const item of rawBeats) {
    if (!item) continue;
    const rawType = String(item.type || item.kind || "narration").toLowerCase().replace(/[\s-]+/g, "_");
    if (rawType === "system" || rawType === "effects" || rawType === "options" || rawType === "choices") continue;
    const type = PERFORM_READER_TYPES.includes(rawType) ? rawType : (typeMap[rawType] || "narration");
    let value = cleanLine(typeof item === "string" ? item : item.text || item.content || "");
    if (!value) continue;
    let speaker = cleanLine(item.speaker || item.name || "");
    if (type === "speech") {
      // 允许 “林夏：「…」” 或 “「…」林夏说”；优先保留显式 speaker，没有时从 text 推断。
      let guessed = "";
      const prefix = value.match(/^([\u4e00-\u9fa5A-Za-z0-9·]{1,12})\s*[：:]\s*([「『"“].*)$/u);
      if (prefix) { guessed = prefix[1]; value = prefix[2]; }
      const suffix = value.match(/^([「『"“].*[」』"”])\s*([\u4e00-\u9fa5A-Za-z0-9·]{1,12})[说問问答道].*$/u);
      if (!speaker && suffix && !guessed) guessed = suffix[2];
      speaker = speaker || guessed || "角色";
      value = value.replace(/^[「『"“]+/u, "").replace(/[」』"”]+$/u, "").trim();
      if (speaker) {
        value = value.replace(new RegExp(`^${escapeRegExp(speaker)}\\s*[：:]\\s*`), "").replace(/^[「『"“]+/u, "").replace(/[」』"”]+$/u, "").trim();
      }
      if (!value) continue;
      value = `「${value}」`;
    } else if (type === "thought") {
      value = value.replace(/^[（(]+/u, "").replace(/[）)]+$/u, "").trim();
      if (!value) continue;
      value = `（${value}）`;
      speaker = "";
    } else if (type === "quote") {
      value = value.replace(/^[《「『"“]+/u, "").replace(/[》」』"”]+$/u, "").trim();
      if (!value) continue;
      value = `《${value}》`;
      speaker = "";
    } else {
      value = value.replace(/^(?:旁白|叙述)\s*[：:]\s*/u, "").trim();
      speaker = "";
      if (/^(?:【)?(?:系统提示|终端提示|PRTS|行动成功|行动失败|判定)/u.test(value)) continue;
    }
    beats.push({ type, text: value, ...(type === "speech" ? { speaker } : {}) });
    if (beats.length >= 40) break;
  }
  if (!beats.length) throw new Error("解析后的成片没有可读段落");
  let title = cleanLine(parsed.title || "").replace(/^[#【\s]+|[】\s]+$/gu, "").slice(0, 30);
  if (!title) title = `第${index + 1}幕`;
  let summary = cleanLine(parsed.summary || "").slice(0, 140);
  if (!summary) summary = fallbackSummary(beats);
  return { title, beats, summary };
}

export function beatsToReaderText(beats = []) {
  return (Array.isArray(beats) ? beats : []).map((beat) => {
    if (!beat || !beat.text) return "";
    if (beat.type === "speech") return `${beat.speaker || "角色"}：${beat.text}`;
    return beat.text;
  }).filter(Boolean).join("\n\n");
}

export function fallbackSummary(beats = []) {
  const narration = (Array.isArray(beats) ? beats : []).filter((beat) => beat?.type === "narration").map((beat) => String(beat.text || "").trim()).filter(Boolean);
  const joined = narration.join(" ").replace(/\s+/g, " ");
  return [...(joined || "本幕场景已展开。")].slice(0, 110).join("");
}

export function performExpansionIssues(beats = []) {
  const raw = beatsToReaderText(beats);
  const stats = narrationStyleIssues(raw, { endingMode: "none", narrativeProfile: "scene" });
  return { ...stats, raw };
}

const RETRY_HINTS = {
  "too-short": "篇幅不足：写到 9–15 个逻辑段、约 900–1500 字（至少 7 段/700 字）；把场景、动作、感官、少量对白展开，不要只复述脚本。",
  "too-few-paragraphs": "逻辑段太少：至少 9–15 段；每个 narration beat 是一段（2–5 句）；对白/心理/引用各自成 beat，不要把多个逻辑单元合并成一大段。",
  "too-many-paragraphs": "逻辑段太多：合并同一逻辑单元，目标 9–15 段（复杂场景不超过 20 段）。",
  "too-long": "篇幅过长：压缩到不超 2600 字左右，保留关键事件与台词，删掉重复描写。",
  "second-person": "叙述层出现了“你”：叙述一律改用第三人称（角色名/她/他）；只有对白里可以出现“你”。",
  "first-person": "叙述/心理里出现了“我”：叙述与（）心理都用第三人称（角色名/她/他）或省略主语，不要用“我”。",
  "report-tone": "出现报告体：删掉判定/行动成功/失败/结算/耗时/本次行动等词，把结果写进现场变化。",
  "cliche-pile": "套话过多：删掉“仿佛在诉说着/空气中弥漫着/嘴角勾起/眼神复杂/不由得/缓缓地/轻轻地/深深地”等，换成具体动作与物件。",
  "mechanical-transitions": "不要用“首先/其次/然后/最后/另一方面/与此同时”串场；按场景自然推进。",
  "thought-purposeful": "心理不要写成计划/决定/下一步；只写一闪而过的感受、犹豫或身体反应。",
  "repeated-sentences": "删掉重复句与同义反复。",
  "finality-word-pile": "收束不要堆“终于/结束了/一切/永远”等总结词，落在一个具体动作/物件/对白/安静画面上。",
  "finale-marker": "不要写“全剧终/完结”等收束标记，除非玩家脚本明确要求。"
};

export function performRetryInstruction(stats = {}) {
  const issues = Array.isArray(stats?.issues) ? stats.issues : [];
  const severe = issues.filter((item) => RETRY_HINTS[item]);
  if (!severe.length) return "";
  return severe.map((item) => "- " + RETRY_HINTS[item]).join("\n");
}

export function formatPerformMarkdown(project = {}) {
  const title = String(project.title || "未命名演绎").trim() || "未命名演绎";
  const tone = String(project.tone || "").trim();
  const scenes = Array.isArray(project.scenes) ? project.scenes : [];
  const parts = [`# ${title}`];
  if (tone) parts.push(`> 基调：${tone}`);
  for (const scene of scenes) {
    if (!scene?.expanded?.beats?.length) continue;
    parts.push(`## ${scene.expanded.title || scene.title || "未命名幕"}`);
    const body = scene.expanded.beats.map((beat) => {
      if (beat.type === "speech") return `${beat.speaker || "角色"}：${beat.text}`;
      return beat.text;
    }).join("\n\n");
    parts.push(body);
  }
  return parts.join("\n\n").trim() + "\n";
}
