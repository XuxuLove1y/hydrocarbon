// 阅读器裁切/对白识别纯函数（从 game.js 抽出，便于单测与旧存档重放）。
// 目标：旧存档里未拆分的「角色：台词」旁白、以及 AI 把说话人写进 speech.text 的情况，都能还原成
// 桌面式 speech beat（badge + 彩色衬线台词 + 左侧色条）；旁白保持独立 beat，不与台词混在一起。

const READER_VERB = "(?:在[^，。！？\\n]{0,24})?(?:笑着说道|笑着说|冷笑道|低声道|轻声道|沉声道|苦笑道|叹道|说道|说|答道|答|问道|问|道|喊道|喊|回答|补充|低声说|开口|笑道|嘟囔)";
const READER_SYSTEM_RE = /(?:系统提示|系统通知|终端提示|【系统|【终端|^\[PRTS|^>\s*(?:PRTS|SCENE|LOCATION|TIME[\/]STATUS)|^```terminal|^\[(?:STATUS|MED)\|)/i;
const SPEAKER_VERB_TAIL = /(?:在[^，。！？\n]{0,24})?(?:笑着说道|笑着说|冷笑道|低声道|轻声道|沉声道|苦笑道|叹道|说道|说|答道|答|问道|问|道|喊道|喊|回答|补充|低声说|开口|笑道|嘟囔)$/u;
const PRONOUN_SPEAKERS = new Set(["她", "他", "它", "我", "你", "她们", "他们", "我们", "你们", "众人", "有人", "对方"]);
// 非角色语言：屏幕/脸屏/终端/标牌/字幕/广播等“物件发出的字”，不是某个角色说出的台词。
// 典型误判：黑色脸屏上亮起一个「ㄴ」→ 被拆成 speech 并归给旁边的栩栩。
const DISPLAY_SUBJECT_RE = /(?:屏幕|脸屏|显示屏|字幕|面板|标牌|牌子|终端|广播|投影|全息|纸上|纸面|卡片|便签|纸条|告示|公告|墙)[^：:「」『』“”]{0,18}(?:显示|亮起|亮出|写着|写有|印着|印有|弹出|出现|播报|响起|提示|滚动|浮现)/;
const SPEECH_CUE_RE = /(?:笑着说|冷笑道|低声道|轻声道|沉声道|苦笑道|叹道|说道|说|答道|答|问道|问|(?<![知街频通味轨跑渠报车水])道|喊道|喊|回答|补充|低声说|开口|笑道|嘟囔|嘀咕|回应|念道|读道|通知|播报)/;
const DISPLAY_SPEAKER_RE = /^(?:屏幕|脸屏|显示屏|终端|广播|系统|字幕|面板|标牌|提示音|电子音|机械音|扩音器|播报)/;

function quoteCore(value) {
  return String(value || "")
    .replace(/^[「『“"'《]+|[」』”"'》]+$/g, "")
    .replace(/[\s，。！？、…—\-~～,.!?:：;；'"“”‘’「」『』（）()\[\]【】《》<>·•]/g, "");
}

// 只有符号/颜文字/单个非语言字符（如「ㄴ」「……」「(≧▽≦)」「♪」）的“台词”不是语言；
// 保留 CJK/假名/谚文音节、两位以上拉丁词或数字（如「OK」「QAQ」「50%」）为可能的语言。
export function isNonLanguageQuote(value) {
  const raw = String(value || "").trim();
  if (!raw) return true;
  const inner = raw.replace(/^[「『“"]+/, "").replace(/[」』”"]+$/, "");
  const core = quoteCore(inner);
  if (!core) return true;
  if (/[\u3400-\u9fff\u3040-\u30ff\uac00-\ud7af]/.test(core)) return false;
  if (/[A-Za-z]{2,}/.test(core) || /\d/.test(core)) return false;
  return true;
}

// 物品/环境拟声词：如「咔哒」「咚」「哗啦」「吱呀」。它们不是角色台词；
// AI 裁切常把「物件发出『咔哒』」误归给旁边的角色，这里统一降级为旁白并在末尾贴回上一段旁白。
const SFX_WORDS = /^(?:咔哒|咔嚓|咔嗒|喀嚓|咯噔|咯吱|吱呀|吱嘎|嘎吱|嘎达|哐当|哐啷|哐|哗啦|哗哗|啪嗒|啪啦|噼啪|乒乓|叮当|叮咚|叮铃|滴答|嘀嗒|滴滴|沙沙|簌簌|嗡嗡|轰轰|轰隆|呼哧|呼啦|扑通|咕噜|咕咚|咕嘟|吧嗒|滴嘟|嘟嘟|呜呜|咚咚|砰砰|啪啪|铛铛|当当|哒哒|咔咔|滋啦|嘶嘶|唰|嗖|咻|嘭|嘣|噗|嘎|吱|啪|砰|咚|哗|嗡|轰|叮|铛|哒|咔|滋|嘶|滴|嗒|嘟|呜|呼|隆|响|乓|哐|嚓|喀|锵|铃|鸣)(?:的?一声|的?一声响|作响)?$/u;
export function isSoundEffectQuote(value) {
  const raw = String(value || "").trim();
  if (!raw) return false;
  const inner = raw.replace(/^[「『“"]+|[」』”"]+$/g, "").replace(/[\s，。！？、…—\-~～,.!?:：;；'"“”‘’「」『』（）()\[\]【】《》<>·•]/g, "").trim();
  if (!inner || inner.length > 10) return false;
  return SFX_WORDS.test(inner);
}

export function normalizeReaderText(value) {
  let text = String(value || "");
  // 旧稿「台词」某某答 → 某某答：「台词」；保留直角引号，便于按「角色：台词」拆出说话人。
  text = text.replace(new RegExp(`[「『]([^」』]+)[」』]([^「」『』\\n]{1,32}?)(${READER_VERB})[，。]?\\s*[「『]([^」』]+)[」』]`, "g"), (_match, first, speaker, verbText, second) => `${speaker}${verbText}：「${first}${second}」`);
  text = text.replace(new RegExp(`[「『]([^」』]+)[」』]([^「」『』\\n]{1,32}?)(${READER_VERB})[，。]?`, "g"), (_match, quote, speaker, verbText) => `${speaker}${verbText}：「${quote}」`);
  text = text.replace(new RegExp(`([^\\s：:，。！？\\n]{1,18}${READER_VERB})\\s*[：:]\\s*[「『]([^」』]+)[」』]`, "g"), (_match, speaker, quote) => `${speaker}：「${quote}」`);
  return text;
}

function cleanSpeakerName(raw) {
  let value = String(raw || "").trim().replace(/^[「『“"]+|[」』”"]+$/g, "").replace(/[：:，,\s]+$/g, "").trim();
  value = value.replace(SPEAKER_VERB_TAIL, "").replace(/[：:，,\s]+$/g, "").trim();
  return value;
}

function knownNames(names) {
  return [...new Set((Array.isArray(names) ? names : []).map((item) => String(item || "").trim()).filter(Boolean))].sort((a, b) => b.length - a.length);
}

// 从「安洁莉娜笑着说」「安洁莉娜把糖抛过来，笑着说」等前缀里解析说话人；已知角色名优先。
export function resolveSpeaker(raw, names = [], fallback = "角色") {
  const text = String(raw || "").trim();
  if (!text) return fallback;
  const list = knownNames(names);
  const cleaned = cleanSpeakerName(text);
  const direct = list.find((name) => cleaned === name || cleaned.includes(name) || name.includes(cleaned));
  if (direct) return direct;
  const rawHit = list.find((name) => text.includes(name));
  if (rawHit) return rawHit;
  if (cleaned && cleaned.length <= 10 && !PRONOUN_SPEAKERS.has(cleaned) && !/[，。！？、；：:,.!?\\s]/.test(cleaned)) return cleaned;
  const prefix = text.match(/^([\u4e00-\u9fa5A-Za-z0-9_·]{2,10})/);
  if (prefix && prefix[1] !== cleaned) return prefix[1];
  return fallback;
}

// 引语后面跟着的常见人物/关系称呼（未知 NPC 也能识别）：「洗完了吗？」男友靠在门边…
// 不能把这类“说话人写在引语后”的台词默认归给玩家/fallback；那样会把 NPC 的话显示成玩家说的。
const AFTER_QUOTE_ROLE_RE = /^(室友|男友|女朋友|男友|女朋友|男朋友|女友|丈夫|妻子|老公|老婆|父亲|母亲|爸爸|妈妈|哥哥|姐姐|弟弟|妹妹|儿子|女儿|同学|朋友|同事|医生|护士|老师|学生|老板|老板娘|店员|店主|摊主|掌柜|侍者|服务员|司机|队长|守卫|士兵|警官|向导|前台|房东|邻居|客人|顾客|陌生人|路人|男人|女人|少年|少女|青年|老人|孩子|男生|女生|大叔|阿姨)/;
export function extractSpeaker(block, fallback = "角色", names = []) {
  const text = String(block || "");
  const after = text.match(/[」”]\s*([\u4e00-\u9fa5A-Za-z0-9_·]{1,8})(?:笑着说|冷笑道|低声道|轻声道|沉声道|苦笑道|叹道|说道|说|问|答|道|笑|叹|喊|低声|轻声|开口|回应|嘀咕|嘟囔|补充|打断)/);
  if (after) return resolveSpeaker(after[1], names, after[1]);
  // 引语后没有“说/道”也行：「」室友靠在门边，语气里带着困意。——按已知名字或人物称呼归属。
  const afterQuote = text.match(/[」”]\s*([^\s，。！？、；：,.!?]{1,8})/);
  if (afterQuote) {
    const tail = afterQuote[1];
    const known = knownNames(names).find((name) => tail.startsWith(name));
    if (known) return known;
    const role = tail.match(AFTER_QUOTE_ROLE_RE);
    if (role) return role[1];
  }
  const before = text.match(/^([\u4e00-\u9fa5A-Za-z0-9_·]{1,8})(?:笑着说|冷笑道|低声道|轻声道|沉声道|苦笑道|叹道|说道|说|问|答|道|笑|叹|喊|低声|轻声|开口|回应|嘀咕|嘟囔|补充|打断)[：:，,]/);
  if (before) return resolveSpeaker(before[1], names, before[1]);
  const colon = text.match(/^([^\s：:「」『』“”"]{1,20})[：:]\s*[「『“"]/);
  if (colon) return resolveSpeaker(colon[1], names, fallback);
  return fallback;
}

function quoteSegments(line) {
  // 找到第一段「…」/『…』/“…”台词；返回前缀、台词与后缀。
  const startMatch = line.match(/[「『“"]/);
  if (!startMatch || startMatch.index == null) return null;
  const start = startMatch.index;
  const opener = line[start];
  const closer = opener === "「" ? "」" : opener === "『" ? "」" : "”";
  let end = line.lastIndexOf(closer);
  if (end <= start) end = line.lastIndexOf("」");
  if (end <= start) return null;
  return { prefix: line.slice(0, start), quote: line.slice(start, end + 1), suffix: line.slice(end + 1) };
}

function pushNarration(beats, text) {
  const value = String(text || "").trim();
  if (value) beats.push({ type: "narration", text: value });
}

// 心理描写：只保留当下补充与含蓄暗示；删掉明确计划/未来指向的分句，再限长（默认 36 字）。
const THOUGHT_EXPLICIT_RE = /(下一步|接下来|待会|待会儿|之后|以后|明天|今晚|回头|稍后|必须|一定要|得先|得去|要去|去找|去问|去查|去确认|打算|计划|决定|准备|务必|先去找|先确认|再决定)/;
export function clipThoughtText(value, max = 36) {
  const raw = String(value || "").trim();
  if (!raw) return "";
  const wrapped = /^[（(]/.test(raw) && /[）)]$/.test(raw);
  let inner = (wrapped ? raw.slice(1, -1) : raw).trim();
  const clauses = inner.split(/(?<=[，。；！？,;!?])/).map((item) => item.trim()).filter(Boolean);
  if (clauses.length > 1) {
    const kept = clauses.filter((clause) => !THOUGHT_EXPLICIT_RE.test(clause));
    inner = (kept.length ? kept : clauses.slice(0, 1)).join("").trim();
  }
  inner = inner.replace(/[，、；：,;:\s]+$/g, "");
  if (inner.length > max) inner = inner.slice(0, max).replace(/[，、；：,;:\s]+$/g, "") + "…";
  return wrapped ? `（${inner}）` : inner;
}

// 与桌面端对齐：逐行拆页；「角色：台词」→ speech；旁白中的「名字+动作：『台词』」拆成 旁白 + speech。
export function parseReaderLines(value, fallbackSpeaker = "角色", names = []) {
  const beats = [];
  const text = normalizeReaderText(value);
  const list = knownNames(names);
  String(text || "").replace(/\r/g, "").split(/\n+/).map((line) => line.trim()).filter(Boolean).forEach((line) => {
    if (READER_SYSTEM_RE.test(line)) {
      const title = /PRTS/i.test(line) ? "PRTS 广播" : /终端/.test(line) ? "终端提示" : /系统通知/.test(line) ? "系统通知" : "系统提示";
      beats.push({ type: "system", title, text: line });
      return;
    }
    if (/^[（(].*[）)]$/.test(line)) { beats.push({ type: "thought", text: clipThoughtText(line) }); return; }
    if (/^《.*》/.test(line)) { beats.push({ type: "quote", text: line }); return; }

    const seg = quoteSegments(line);
    if (!seg) { pushNarration(beats, line); return; }
    const { prefix, quote, suffix } = seg;
    const prefixTrim = prefix.trim();
    const suffixTrim = suffix.trim();

    // 整行以台词开头：「台词」某某说。→ speech（说话人从前后文提取）
    if (!prefixTrim) {
      const explicitSpeaker = extractSpeaker(line, "", list);
      // 非语言符号（「ㄴ」/「……」）或“屏幕上显示「…」”这类非角色文字：留在旁白里，绝不套用 fallbackSpeaker。
      if (isSoundEffectQuote(quote) || (isNonLanguageQuote(quote) && !explicitSpeaker) || (!explicitSpeaker && DISPLAY_SUBJECT_RE.test(suffixTrim))) {
        pushNarration(beats, line);
        return;
      }
      const speaker = extractSpeaker(line, fallbackSpeaker, list);
      const tail = suffixTrim.replace(new RegExp(`^[\\s，,。.]*[\\u4e00-\\u9fa5A-Za-z0-9_·]{0,8}?(?:笑着说|冷笑道|低声道|轻声道|沉声道|苦笑道|叹道|说道|说|问|答|道|笑|叹|喊|低声|轻声|开口|回应|嘀咕|嘟囔|补充|打断)?[。.!！?？]*$`), "").trim();
      beats.push({ type: "speech", speaker, text: quote });
      if (tail) pushNarration(beats, tail);
      return;
    }

    // 屏幕/终端/脸屏/标牌/字幕等“物件显示的文字”：不是角色台词，整行留在旁白（除非前缀里确有说话动词）。
    const displayContext = DISPLAY_SUBJECT_RE.test(prefixTrim);
    const speechCue = SPEECH_CUE_RE.test(prefixTrim);
    if (displayContext && !speechCue) {
      pushNarration(beats, line);
      return;
    }
    // 台词前有「名字/动作：」或已知角色名：拆出旁白前缀 + speech
    const colonPrefix = prefixTrim.replace(/[：:]\s*$/g, "").trim();
    const endsColon = /[：:]\s*$/.test(prefixTrim);
    const namesInPrefix = list.filter((name) => prefixTrim.includes(name));
    if (isSoundEffectQuote(quote)) { pushNarration(beats, line); return; }
    const speaker = namesInPrefix[0] || resolveSpeaker(colonPrefix, list, fallbackSpeaker);
    const isBareSpeaker = speaker && colonPrefix === speaker;
    const isSpeakerWithVerb = speaker && cleanSpeakerName(colonPrefix) === speaker && !/[，。！？、；：:,;]/.test(colonPrefix);
    if (endsColon || namesInPrefix.length) {
      if (!isBareSpeaker && !isSpeakerWithVerb) pushNarration(beats, colonPrefix + (endsColon ? "：" : ""));
      beats.push({ type: "speech", speaker, text: quote });
      if (suffixTrim) pushNarration(beats, suffixTrim);
      return;
    }
    // 无冒号但有已知角色名 + 引语：只有前缀里有“说/问/答/喊…”等明确说话动作，才拆成旁白 + speech；
    // 仅“名字出现在旁白里”（如“跳上栩栩的膝盖，脸屏亮起一个「ㄴ」”）不能把引语归给该角色。
    if (namesInPrefix.length) {
      if (!speechCue || displayContext || isNonLanguageQuote(quote) || isSoundEffectQuote(quote)) { pushNarration(beats, line); return; }
      pushNarration(beats, prefixTrim);
      beats.push({ type: "speech", speaker: namesInPrefix[0], text: quote });
      if (suffixTrim) pushNarration(beats, suffixTrim);
      return;
    }
    pushNarration(beats, line);
  });
  return beats;
}

// 本地兜底裁切：引擎 /api/reader/segment 不可用（或模型返回非 JSON）时，按行与文本形态拆页。
export function localBeats(text, fallbackSpeaker = "角色", names = []) {
  const beats = parseReaderLines(text, fallbackSpeaker, names);
  if (!beats.length) beats.push({ type: "narration", text: "（等待你的行动。）" });
  return beats;
}

export function speechQuoteText(value) {
  const raw = String(value || "").trim();
  const inner = raw.replace(/^[「『“"]([\s\S]*)[」』”"]$/, "$1");
  return `「${inner}」`;
}

const READER_EMOTIONS = new Set(["calm", "smile", "angry", "sad", "shy", "surprised", "thinking"]);
const READER_MOTIONS = new Set(["none", "lean_in", "step_back", "shake", "bounce", "tilt", "sink"]);

export function normalizeBeats(value, fallbackSpeaker = "角色", names = []) {
  const rows = [];
  for (const item of Array.isArray(value) ? value : []) {
    const type = String(item?.type || "narration").toLowerCase();
    const text = String(item?.text || "").trim();
    if (!text) continue;
    const sceneJump = item?.sceneChanged === true || item?.scene_change === true || item?.changed === true;
    // 非显式场景遮罩标记：服务端每拍都会带 sceneFx（AI 未标记时为 null）；旧存档/fixture 没有该字段 → 保持 undefined 走关键词兼容。
    const hasFx = Object.prototype.hasOwnProperty.call(item || {}, "sceneFx");
    const fx = hasFx ? (item.sceneFx && typeof item.sceneFx === "object" ? item.sceneFx : null) : undefined;
    const fxField = hasFx ? { sceneFx: fx } : {};
    if (type === "system") { rows.push({ type: "system", title: String(item?.title || "系统提示"), text, ...(sceneJump ? { sceneChanged: true } : {}), ...fxField }); continue; }
    if (type === "thought") { rows.push({ type: "thought", text: clipThoughtText(text), ...(sceneJump ? { sceneChanged: true } : {}), ...fxField }); continue; }
    if (type === "quote") { rows.push({ type: "quote", text, ...(sceneJump ? { sceneChanged: true } : {}), ...fxField }); continue; }
    if (type === "speech") {
      let speaker = resolveSpeaker(item?.speaker || "", names, "");
      let quote = text;
      // AI 有时把说话人写进台词正文：speaker="安洁莉娜", text="安洁莉娜：「…」" → 去掉重复前缀。
      const inline = quote.match(/^([^：:「」『』“”"]{1,24})[：:]\s*([「『“"].*)$/);
      if (inline) {
        const inlineSpeaker = resolveSpeaker(inline[1], names, speaker || fallbackSpeaker);
        if (inlineSpeaker) speaker = inlineSpeaker;
        quote = inline[2];
      }
      // 非语言符号/物件播报不是角色台词：降级为旁白，不套 speaker（避免“来自非角色的文字被归给旁边的角色”）。
      const speakerText = String(speaker || "").trim();
      if (isSoundEffectQuote(quote)) {
        rows.push({ type: "narration", text: quote, ...(sceneJump ? { sceneChanged: true } : {}), ...fxField });
        continue;
      }
      if (isNonLanguageQuote(quote) || DISPLAY_SPEAKER_RE.test(speakerText)) {
        const displayText = DISPLAY_SPEAKER_RE.test(speakerText) && speakerText ? `${speakerText}：${quote}` : quote;
        rows.push({ type: "narration", text: displayText, ...(sceneJump ? { sceneChanged: true } : {}) });
        continue;
      }
      const row = { type: "speech", speaker: speaker || fallbackSpeaker, text: speechQuoteText(quote) };
      // 表演字段（可选）：只允许白名单值；AI 未给时由 stage-performance.js 按台词兜底。
      const emotion = String(item?.emotion || "").trim().toLowerCase();
      const motion = String(item?.motion || "").trim().toLowerCase();
      if (READER_EMOTIONS.has(emotion)) row.emotion = emotion;
      if (READER_MOTIONS.has(motion)) row.motion = motion;
      if (sceneJump) row.sceneChanged = true;
      if (hasFx) row.sceneFx = fx;
      rows.push(row);
      continue;
    }
    // 旁白或未知类型：逐行拆出对白；旧存档中「角色：台词」的旁白会在这里还原为 speech。
    const lines = parseReaderLines(text, fallbackSpeaker, names);
    if (lines.length) {
      // 场记头按 beat 的 sceneChanged 触发：规范化时不能把这个标记丢掉。
      if (sceneJump) lines[0].sceneChanged = true;
      if (hasFx) lines[0].sceneFx = fx;
      rows.push(...lines);
    } else rows.push({ type: "narration", text, ...(sceneJump ? { sceneChanged: true } : {}), ...fxField });
  }
  // 被误拆出来的纯符号/颜文字旁白（如「ㄴ」）贴回上一段旁白，恢复成“脸屏上亮起一个「ㄴ」”的完整句子。
  const merged = [];
  for (const row of rows) {
    if (row.type === "narration" && (isNonLanguageQuote(row.text) || isSoundEffectQuote(row.text)) && String(row.text).length <= 24 && merged.length && merged[merged.length - 1].type === "narration") {
      const prev = merged[merged.length - 1];
      prev.text = `${prev.text}${row.text}`;
      if (row.sceneChanged) prev.sceneChanged = true;
      if (Object.prototype.hasOwnProperty.call(row, "sceneFx")) prev.sceneFx = row.sceneFx;
      continue;
    }
    merged.push(row);
  }
  return merged.length ? merged : null;
}

// 读档/回看/旧存档：先对缓存的 beats 做一次规范化（旧旁白里的「角色：台词」→ speech），失败再退回整段文本裁切。
export function beatsForTurn(turn, fallbackSpeaker = "角色", names = []) {
  const normalized = normalizeBeats(turn?.beats, fallbackSpeaker, names);
  if (normalized?.length) return normalized;
  return localBeats(turn?.narration || turn?.text || "", fallbackSpeaker, names);
}

