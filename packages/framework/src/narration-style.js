import { REPORT_TONE_RE, CLICHE_RE, MECHANICAL_STARTERS_RE } from "./narrative-craft.js";

const FINALE_MARKERS = /(?:全剧终|剧终|未完待续|下一章|本章结束|本章完|本节完|本段完|本回完|记录结束|记录终止|记录封闭|状态保持|等待指令)/gu;
const FINALITY_TERMS = /(?:永恒|万古|万物|天地|苍茫|虚无|寂灭|归于|尽头|宿命|终将|注定|终了|终局|全剧终|终[。！!…])/gu;
// 心理段写成“明确目的/计划/选项”的检测（如“得先…还是干脆…”）；触发重写，避免心理描写变成任务指令。
const PURPOSEFUL_THOUGHT = /(?:得先|必须先|先[^。！？\n]{0,18}(?:再|然后)|还是(?:干脆|先|直接)|下一步|目标(?:是|就是)|打算|决定(?:先|去|要)|应该(?:先|去)|最好(?:先|去)|必须(?:先|去|要))/u;

export function narrationStyleContract({ endingMode = "none", narrativeProfile = "standard" } = {}) {
  const endingInstruction = endingMode === "story"
    ? "本次由引擎标记为故事结局，可以用一次简短收束，并在最后最多出现一次“全剧终”；仍不得反复宣告终局或堆叠同义结局。"
    : endingMode === "chapter"
      ? "本次是章节收束，不是全书结局；不要使用“全剧终”，收束落在具体事件、角色状态或未完成的细节上。"
      : "本次只写一次行动结果，不是章节结局或故事结局。引擎没有给出结局模式时，禁止在正文或旁白中宣告全剧终、剧终、完结、未完待续、下一章、记录结束、记录终止、记录封闭、状态保持、等待指令或总结全篇。";
  if (narrativeProfile === "scene") {
    return [
      "【叙述风格与收束契约 · 场景流】",
      endingInstruction,
      "篇幅：按场景呼吸，通常 9–15 个逻辑段、约 900–1500 个中文字符；简单行动也不要压成 500 字短讯（不少于 7 段/700 字）；复杂场景最多到 20 段/2600 字左右。不要为凑段数把一句话拆成碎段，也不要同义反复。",
      "视角：第三人称限知（贴身第三人称）。玩家角色首次出现用角色名（ACTOR.name），之后用名字或她/他；叙述层不要用“你”或“我”指代玩家（别人对白里对玩家说“你”不受此限）。只写玩家能观察到、听到、想到的。",
      "心理：可以写 0–2 段（）心理，每段 1 句、不超过 40 字；写当下感受、犹豫、身体反应或未成形的念头，不写计划、决定、下一步；不是每页必写。",
      "收束：最后落在一个动作、一件东西、一句还没说完的话或一个安静的画面；不强制“钩子”，不要公式化地写“就在这时/接下来/然而”；不要替玩家决定下一步。",
      "语言：日常、干净、克制；具体细节优先于形容词。删掉“仿佛在诉说/空气中弥漫着/嘴角勾起/眼神复杂/一丝不易察觉/这一刻/命运的齿轮/五味杂陈/不由得/不由/缓缓地/轻轻地/深深地/仿佛整个世界”等套话。",
      "禁止“填表”：不要把 RESULT/OUTCOMES 的字段逐条复述，不要用“首先/其次/最后/行动成功/行动失败/判定/结算/耗时/结果如下”当骨架，不要把每一条要求逐项打勾；让结果变成现场的变化。",
      "每段不必都“推进新信息”：可以停顿、可以留白、可以只写一个动作；但整页必须让人感到时间在走、关系在变或事情在发生。"
    ].join("\n");
  }
  return [
    "【叙述风格与收束契约】",
    endingInstruction,
    "全文至少 15 个逻辑段（每个逻辑段单独成行，空行分隔），约 1200-2600 个中文字符；短行动也必须展开成完整场景。每段推进一个新的具体信息（动作、环境、反应、对话、心理或日程），不要用同义反复、排比、总结或宏大议论凑段数，也不要为凑段数把一句话拆成碎段。",
    "至少 1 个逻辑段必须是当前角色/在场角色的心理描写：单独成段，用（）包裹；写犹豫、担心、期待、回忆、克制、身体反应、氛围联想等当下内心，不要混入旁白或对白。心理描写要像“一闪而过的念头”，不要写成明确目的、计划、决定、行动选项或任务清单；禁止「得先…还是…」「应该先…」「下一步…」「目标是…」「必须…」这类把内心变成行动指南的句子——下一步做什么由玩家决定。",
    "文末必须留下具体钩子：他人的反应或未完成的动作、一个刚刚出现的细节、玩家当下的心理（（）段），或临近日程节点（如集合、外勤、打卡、会议、约定时间）。钩子只能制造下一步的张力，不能替玩家决定下一步，不要提问或列选项。",
    "自然、具体、克制：优先写动作、物件、声音、温度、触感、位置变化和角色当下的反应；让对白像角色会说的话，不要让每个角色都变成格言家或旁白代言人。",
    "语言软化不是甜腻或说教：去掉机械翻译腔、舞台腔、史诗腔和判词腔，但保留世界原有的冷暖。用具体细节、停顿、犹豫和未完成的语感承载情绪，不要把每句话都写成判决书。",
    "禁止生硬词句的连续堆叠：不要反复使用“没有……只有……”“不是……而是……”“一切……都……”“这就是……”“终将……”“注定……”等对偶、判词、格言或口号式收束；不要用“永恒、宿命、虚无、苍茫、万物、天地、寂灭、尽头、终”等宏大词制造虚假的史诗感。",
    "玩家原始文本是骨架：必须保留其中的动作、物品、时间和语气，并展开为具体过程、环境反馈和角色反应；不能只写摘要或复述玩家输入。",
    "每段必须推进新的具体信息；最后一句落在具体动作、感官、对白或行动的直接后果上，不要以“一切都……”“这就是……”“终”“完”收尾。",
    "不要连续重复同一意象、句式或结尾；不要用系统、规则、状态、记录、时间轴、等待指令等元叙述。"
  ].join("\n");
}


export function sanitizeNarrationText(text, { endingMode = "none" } = {}) {
  let result = String(text || "").trim();
  if (!result) return "";
  if (endingMode !== "story") {
    for (let pass = 0; pass < 3; pass++) {
      const before = result;
      result = result.replace(/(?:全剧终|剧终|本章完|本节完|本段完|本回完|未完待续|记录结束|记录终止|记录封闭|状态保持|等待指令)[。.!！…\s]*$/u, "").trim();
      if (before === result) break;
    }
  }
  // 逻辑段：与阅读器一致按行/空行切分（AI 应每段单独成行）；统一归一为单空行。
  const paragraphs = result.split(/\n+/).map((item) => item.trim()).filter(Boolean);
  while (paragraphs.length > 1 && /^(?:全剧终|剧终|本章完|本节完|本段完|本回完|未完待续|记录结束|记录终止|记录封闭|状态保持|等待指令)[。.!！…\s]*$/u.test(paragraphs[paragraphs.length - 1])) {
    paragraphs.pop();
  }
  while (paragraphs.length > 2 && paragraphs[paragraphs.length - 1] === paragraphs[paragraphs.length - 2]) {
    paragraphs.pop();
  }
  return paragraphs.join("\n\n").trim();
}

export function narrationStyleIssues(text, { endingMode = "none", narrativeProfile = "standard" } = {}) {
  const raw = String(text || "").trim();
  const issues = [];
  const sceneMode = narrativeProfile === "scene";
  const metaMarkers = raw.match(FINALE_MARKERS) || [];
  if (endingMode !== "story" && metaMarkers.length) issues.push("finale-marker");
  if (endingMode === "story" && (raw.match(/全剧终/gu) || []).length > 1) issues.push("repeated-finale-marker");
  const paragraphs = raw.split(/\n+/).map((item) => item.trim()).filter(Boolean);
  const thoughtParagraphs = paragraphs.filter((item) => /^[（(].*[）)]$/u.test(item));
  const hasThought = thoughtParagraphs.length > 0;
  const purposefulThought = thoughtParagraphs.some((item) => PURPOSEFUL_THOUGHT.test(item.replace(/[（()）]/gu, "")));
  if (purposefulThought) issues.push("thought-purposeful");
  const lastParagraph = paragraphs[paragraphs.length - 1] || "";
  const hasHook = /[（(]|[？?]|还没|尚未|正要|刚想|似乎|忽然|突然|盯着|看着|看向|望向|伸手|开口|停顿|犹豫|沉默|皱眉|回头|转身|站起|递|拿|反应|等着|等待|临近|快到|马上|日程|集合|外勤|打卡|会议/.test(lastParagraph);
  const chars = [...raw].length;
  // 第三人称检查：剥掉对白后，叙述/心理里不应出现“你/我”指代玩家。
  const narrationOnly = raw.replace(/[「『“"][^」』”"]*[」』”"]/gu, "");
  const secondPersonCount = (narrationOnly.match(/你/g) || []).length;
  const firstPersonCount = (narrationOnly.match(/我/g) || []).length;
  const reportTone = REPORT_TONE_RE.test(raw);
  const clicheMatches = raw.match(CLICHE_RE) || [];
  const clicheCount = clicheMatches.length;
  const mechanicalStarters = paragraphs.filter((item) => MECHANICAL_STARTERS_RE.test(item)).length;
  if (sceneMode) {
    if (paragraphs.length < 7) issues.push("too-few-paragraphs");
    if (paragraphs.length > 26) issues.push("too-many-paragraphs");
    if (!hasThought) issues.push("no-thought"); // 仅记录，不作为场景流必须项/严重项
    if (chars < 650) issues.push("too-short");
    if (chars > 4200) issues.push("too-long");
    if (reportTone) issues.push("report-tone");
    if (secondPersonCount > 0) issues.push("second-person");
    if (firstPersonCount > 0) issues.push("first-person");
    if (clicheCount >= 3) issues.push("cliche-pile");
    if (mechanicalStarters >= 2) issues.push("mechanical-transitions");
    if (paragraphs.length && !hasHook) issues.push("no-hook"); // 仅记录，不强制
  } else {
    if (paragraphs.length < 15) issues.push("too-few-paragraphs");
    if (paragraphs.length > 40) issues.push("too-many-paragraphs");
    if (!hasThought) issues.push("missing-thought");
    if (paragraphs.length && !hasHook) issues.push("missing-hook");
    if (chars < 1100) issues.push("too-short");
  }
  if (chars > 4200) issues.push("too-long");
  const sentences = raw.split(/[。！？!?…\n]+/u).map((item) => item.trim()).filter((item) => item.length >= 4);
  const counts = new Map();
  for (const sentence of sentences) counts.set(sentence, (counts.get(sentence) || 0) + 1);
  const repeated = [...counts.entries()].filter(([, count]) => count >= 2);
  const maxRepeat = repeated.reduce((max, [, count]) => Math.max(max, count), 0);
  if (maxRepeat >= 3 || repeated.length >= 2) issues.push("repeated-sentences");
  const finalityCount = (raw.match(FINALITY_TERMS) || []).length;
  if (finalityCount >= 12 && finalityCount / Math.max(1, chars) > 0.012) issues.push("finality-word-pile");
  const severe = sceneMode
    ? issues.some((item) => ["finale-marker", "repeated-finale-marker", "repeated-sentences", "finality-word-pile", "report-tone", "cliche-pile", "mechanical-transitions", "second-person", "first-person", "too-short", "too-few-paragraphs", "thought-purposeful"].includes(item)) || chars > 5000 || paragraphs.length > 32
    : issues.some((item) => ["finale-marker", "repeated-finale-marker", "repeated-sentences", "finality-word-pile", "too-short", "too-few-paragraphs", "missing-thought", "missing-hook", "thought-purposeful"].includes(item)) || chars > 5000 || paragraphs.length > 45;
  return { issues, severe, chars, paragraphs: paragraphs.length, hasThought, hasHook, purposefulThought, maxRepeat, finalityCount, metaMarkers, reportTone, clicheCount, mechanicalStarters, secondPersonCount, firstPersonCount, profile: sceneMode ? "scene" : "standard" };
}


export function normalizeNarrationScene(raw, { location = "" } = {}) {
  const source = raw && typeof raw === "object" ? raw : {};
  const name = String(source.name || source.title || "").trim().slice(0, 80);
  const description = String(source.description || source.copy || "").trim().slice(0, 520);
  const objective = String(source.objective || "").trim().slice(0, 240);
  const sceneLocation = String(source.location || location || "").trim();
  if (!name && !description) return null;
  const changed = source.changed === true || source.sceneChanged === true || source.transition === true;
  const rawChangedAfter = Number(source.changedAfter ?? source.changedAfterSegments);
  const changedAfter = changed && Number.isInteger(rawChangedAfter) && rawChangedAfter >= 0 ? rawChangedAfter : null;
  return { name: name || sceneLocation, description, objective, location: sceneLocation, changed, changedAfter };
}
