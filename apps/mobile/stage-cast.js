// 立绘选角纯函数：按「当前这一页/逻辑段」决定右侧角色与说话人高亮。
// 通用规则：当前页说话人如果没有对应角色（功能型 NPC / 未入册角色），使用通用 NPC 立绘槽位，不复用上一位真实角色的专属立绘。
// 桌面体验：当前台词是谁，就高亮谁；右侧（角色2）跟随当前逻辑段对应的角色切换，而不是整回合固定一人。
// 规则：本页说话人（NPC）优先 → 本页文本提到的角色 → 延续上一页搭档/场景角色。
const SPEAKER_VERB_TAIL = /(?:在[^，。！？\n]{0,24})?(?:笑着说道|笑着说|冷笑道|低声道|轻声道|沉声道|苦笑道|叹道|说道|说|答道|答|问道|问|道|喊道|喊|回答|补充|低声说|开口|笑道|嘟囔)$/u;

export { portraitBodyType } from "./portrait-fit.js";

export function normalizeSpeakerName(raw) {
  let value = String(raw || "").trim().replace(/^[「『“"]+|[」』”"]+$/g, "").replace(/[：:，,\s]+$/g, "").trim();
  value = value.replace(SPEAKER_VERB_TAIL, "").replace(/[：:，,\s]+$/g, "").trim();
  return value;
}

function actorNames(actor) {
  const values = [actor?.name, ...(Array.isArray(actor?.aliases) ? actor.aliases : []), ...(Array.isArray(actor?.aka) ? actor.aka : [])];
  return [...new Set(values.map((item) => String(item || "").trim()).filter(Boolean))];
}

// 当前这一页文本是否真的出现了该角色（点名/别名）；未出现就不该占立绘位。
export function actorMentioned(actor, text) {
  const haystack = String(text || "");
  return actorNames(actor).some((name) => name && haystack.includes(name));
}

export function speakerMatches(actor, speaker) {
  const sp = normalizeSpeakerName(speaker);
  if (!sp) return false;
  return actorNames(actor).some((name) => sp === name || sp.includes(name) || name.includes(sp));
}

function mentionIndex(text, actor) {
  const haystack = String(text || "");
  let best = -1;
  for (const name of actorNames(actor)) {
    const at = haystack.indexOf(name);
    if (at >= 0 && (best < 0 || at < best)) best = at;
  }
  return best;
}


// 通用 NPC（如“驿站值守员”“摊主”）不在角色表里、没有 profile；从上下文旁白里找“男人/女人/少年/少女…”等
// 性别/年龄名词，避免只按名字稳定哈希把男角色画成长发女剪影。
// 规则：优先明确的性别名词；旁白若在讲别的已知角色，不拿来推断（避免把玩家/他人的性别套过来）；
// 只有旁白明确提到该说话人（如“值守员抬起头，他…”）时才允许用“他/她”代词兜底；
// 扫描该说话人每次发言前后最近的旁白（前 8 条优先，其次后 4 条）；同书库/同场景内同一通用 NPC 复用同一结果。
const GENERIC_GENDER_PATTERNS = [
  { re: /男童|小男孩/g, gender: "male" },
  { re: /少年|男孩|小伙子/g, gender: "male" },
  { re: /中年(?:男|男子|男人)?/g, gender: "male", age: "middle" },
  { re: /老汉|老者|老翁|老头|老爷爷|大爷/g, gender: "male", age: "elder" },
  { re: /青年男(?:子|人)?|年轻男人|小伙子|男友|男朋友|男伴|男票|未婚夫|丈夫|老公|男生/g, gender: "male", age: "young" },
  { re: /男人|男子|男性|先生/g, gender: "male" },
  { re: /女童|小女孩/g, gender: "female" },
  { re: /少女|女孩|姑娘/g, gender: "female" },
  { re: /中年(?:女|女子|女人)?/g, gender: "female", age: "middle" },
  { re: /老太太|老婆婆|老奶奶|大妈|阿姨/g, gender: "female", age: "elder" },
  { re: /青年女(?:子|人)?|年轻女人|女友|女朋友|女伴|女票|未婚妻|妻子|老婆|女生/g, gender: "female", age: "young" },
  { re: /女人|女子|女性|女士|老板娘/g, gender: "female" }
];

// 说话人本身是关系/身份称呼（未入册的通用 NPC，如“男友”“摊主”“女店员”）：名字比旁白更直接。
const ROLE_NAME_GENDER = [
  { re: /(?:男友|男朋友|男伴|男票|未婚夫|丈夫|老公|父亲|爸爸|哥哥|弟弟|儿子)/, gender: "male", visualAge: "young" },
  { re: /(?:女友|女朋友|女伴|女票|未婚妻|妻子|老婆|母亲|妈妈|姐姐|妹妹|女儿)/, gender: "female", visualAge: "young" },
  { re: /(?:男童|小男孩|男孩|少年|小伙子|男生|男同学|学长)/, gender: "male", visualAge: "young" },
  { re: /(?:女童|小女孩|女孩|少女|姑娘|女生|女同学|学姐)/, gender: "female", visualAge: "young" },
  { re: /(?:大叔|大爷|老先生|老汉|老者|爷爷|父亲|爸爸)/, gender: "male", visualAge: "middle" },
  { re: /(?:阿姨|大妈|老太太|老婆婆|奶奶|母亲|妈妈)/, gender: "female", visualAge: "middle" },
  { re: /(?:先生|男士|男人|男子)/, gender: "male", visualAge: "young" },
  { re: /(?:女士|女人|女子)/, gender: "female", visualAge: "young" }
];
function genericTraitFromName(name) {
  const value = String(name || "").trim();
  if (!value) return {};
  for (const pattern of ROLE_NAME_GENDER) {
    if (pattern.re.test(value)) {
      const age = /(?:大叔|大爷|老先生|老汉|老者|爷爷|阿姨|大妈|老太太|老婆婆|奶奶)/.test(value) ? "middle" : pattern.visualAge;
      return { gender: pattern.gender, visualAge: age };
    }
  }
  return {};
}

function genericTraitFromNarration(beat, { avoidNames = [], speakerName = "" } = {}) {
  if (!beat || String(beat.type || "").toLowerCase() !== "narration") return null;
  const text = String(beat.text || "");
  if (!text) return null;
  const speakerTag = String(speakerName || "").trim();
  const mentionsSpeaker = Boolean(speakerTag) && text.includes(speakerTag);
  const mentionsOther = (Array.isArray(avoidNames) ? avoidNames : []).some((name) => name && text.includes(name));
  // 这段旁白在讲别的已知角色，且没有点名本说话人：不能把其中性别/代词算到本说话人头上。
  if (mentionsOther && !mentionsSpeaker) return null;
  let best = null;
  for (const pattern of GENERIC_GENDER_PATTERNS) {
    pattern.re.lastIndex = 0;
    const match = pattern.re.exec(text);
    if (!match) continue;
    if (!best || match.index < best.index) best = { index: match.index, gender: pattern.gender, age: pattern.age || "", match: match[0] };
  }
  if (!best) {
    // 仅代词（他/她）时，必须旁白明确点名了本说话人，且没有同时提到其他已知角色。
    if (!mentionsSpeaker || mentionsOther) return null;
    const cleaned = text.replace(/其他|他人|他乡|他们|她们|它们/g, "");
    const hasHe = /他/.test(cleaned);
    const hasShe = /她/.test(cleaned);
    if (hasHe !== hasShe) return { gender: hasHe ? "male" : "female" };
    return null;
  }
  // 在命中词附近再确认年龄（如“中年男人”“穿深色外套的年轻男人”）。
  const window = text.slice(Math.max(0, best.index - 8), best.index + best.match.length + 8);
  let age = best.age || "";
  if (!age) {
    if (/男童|小男孩|女童|小女孩/.test(best.match)) age = "child";
    else if (/少年|少女|男孩|女孩|姑娘/.test(best.match)) age = "teen";
    else if (/青年|年轻/.test(window)) age = "young";
    else if (/中年|大叔|阿姨/.test(window)) age = "middle";
    else if (/老年|老|老汉|老者|老太太|老婆婆|大爷|大妈/.test(window)) age = "elder";
  }
  return { gender: best.gender, ...(age ? { visualAge: age } : {}) };
}

export function inferGenericNpcTraits({ speaker = "", beats = [], beat = null, historyBeats = [], avoidNames = [], speakerName = "" } = {}) {
  const name = normalizeSpeakerName(speaker);
  if (!name) return {};
  // 先看名字/身份本身：如“男友”“女友”“男店员”“女店主”，比旁白更明确，避免被默认哈希成女性青年剪影。
  const fromName = genericTraitFromName(name);
  if (fromName.gender) return fromName;
  // 当前回合 + 最近历史回合的 beats：同一通用 NPC 在后续回合再次说话时，仍能从之前“男人/女人/少年…”的描述沿用性别。
  const current = Array.isArray(beats) && beats.length ? beats.filter(Boolean) : (beat ? [beat] : []);
  const list = [...(Array.isArray(historyBeats) ? historyBeats.filter(Boolean) : []), ...current];
  const target = { name };
  const speechIndexes = [];
  list.forEach((item, index) => {
    const type = String(item?.type || "").toLowerCase();
    if ((type === "speech" || type === "quote") && speakerMatches(target, item?.speaker)) speechIndexes.push(index);
  });
  if (beat) {
    const at = list.indexOf(beat);
    if (at >= 0 && !speechIndexes.includes(at)) speechIndexes.push(at);
  }
  const options = { avoidNames, speakerName: speakerName || name };
  for (const at of speechIndexes) {
    for (let step = 1; step <= 8; step += 1) {
      const hit = genericTraitFromNarration(list[at - step], options);
      if (hit) return hit;
    }
    for (let step = 1; step <= 4; step += 1) {
      const hit = genericTraitFromNarration(list[at + step], options);
      if (hit) return hit;
    }
  }
  return {};
}

export function resolveStageCast({ actor, beat, beats = [], historyBeats = [], scene = {}, candidates = [], lastPartnerId = "" } = {}) {
  const player = actor || null;
  const npcs = (Array.isArray(candidates) ? candidates : []).filter((item) => item && item.id && (!player || item.id !== player.id) && item.lifecycleState !== "dead" && item.kind !== "system");
  const beatType = String(beat?.type || "narration").toLowerCase();
  const speakerRaw = beatType === "speech" ? String(beat?.speaker || "").trim() : "";
  const speaker = normalizeSpeakerName(speakerRaw);
  if (!npcs.length) {
    const soloSpeaker = speaker && player && speakerMatches(player, speaker) ? player : null;
    const soloMentioned = beatType === "narration" && actorMentioned(player, beat?.text || "");
    const soloVisible = Boolean(soloSpeaker) || soloMentioned;
    return { partner: null, speakerActor: soloSpeaker, activeId: soloSpeaker?.id || "", speaker, cue: "single", playerVisible: soloVisible };
  }
  const speakerIsPlayer = Boolean(speaker && player && speakerMatches(player, speaker));
  const speakerNpc = speaker && !speakerIsPlayer ? (npcs.find((item) => speakerMatches(item, speaker)) || null) : null;
  // 说话人不是玩家、也不在任何已入册角色里：用通用 NPC 立绘承接本页说话人（不要套用别的角色的专属立绘）。
  if (beatType === "speech" && speaker && !speakerIsPlayer && !speakerNpc) {
    // 未知 NPC 说话人：先按名字稳定兜底，同时从上下文旁白推断性别/年龄（记录里写“男人”就别画成长发女剪影）。
    const avoidNames = [player, ...npcs].flatMap((member) => actorNames(member)).filter(Boolean);
    const contextTraits = inferGenericNpcTraits({ speaker, beats, beat, historyBeats, avoidNames, speakerName: speaker });
    const generic = { id: "npc:" + speaker, name: speaker, genericNpc: true, kind: "npc", ...contextTraits };
    return { partner: generic, speakerActor: generic, activeId: generic.id, speaker, cue: "generic-speaker", playerVisible: false };
  }
  const beatText = String(beat?.text || "");
  // 心理/引用/系统提示里被想到或提到的角色并没有“实际出现”，不占立绘；只有旁白描写与对白说话人/被点名者才上台。
  const mentionable = beatType === "narration" || beatType === "speech";
  const mentions = (mentionable ? npcs : [])
    .map((item) => ({ item, index: mentionIndex(beatText, item) }))
    .filter((entry) => entry.index >= 0)
    .sort((a, b) => a.index - b.index);
  const firstMention = mentions[0]?.item || null;
  // 成熟视觉小说做法（Ren'Py / 主流 galgame）：舞台只留“这一页有戏份的人”。
  // 副角色只在「本页说话人是他」或「本页文本提到他」时在场；
  // 不再延续上一页搭档、不按场景名兜底、不默认塞一个角色——没有戏份就退场。
  let partner = null;
  let cue = "none";
  if (speakerNpc) { partner = speakerNpc; cue = "speaker"; }
  else if (firstMention) { partner = firstMention; cue = "mention"; }

  let speakerActor = null;
  if (speakerIsPlayer) speakerActor = player;
  else if (speakerNpc) speakerActor = speakerNpc;
  else if (speaker) speakerActor = partner && speakerMatches(partner, speaker) ? partner : null;
  // 所见即所得：玩家立绘只在玩家说话、或旁白本页明确点名/描写玩家时出现；
  // 纯环境旁白、只有 NPC 的页面不再默认挂一个玩家立绘。说话人只有 NPC 时也只看 NPC。
  let playerVisible = false;
  if (beatType === "speech") playerVisible = speakerIsPlayer;
  else if (beatType === "narration") playerVisible = actorMentioned(player, beatText);

  return { partner, speakerActor, activeId: speakerActor?.id || "", speaker, cue, playerVisible };
}

// 立绘入场/退场/换位规划（纯函数）：
// - 首次出现（previousCast 为空）：entering（淡入），不侧滑；
// - 场景中新增的非玩家角色：joining（从侧边滑入到原位置），不复用上一位角色；
// - 已有角色换边（单人居中 ↔ 双人左右）：shift（滑到新位置，不瞬移）；
// - 上一页存在、本页消失的角色：leaving（从原位置滑出/淡出，由 DOM 覆盖层播放后移除）。
export function planCastTransition(previousCast = [], nextCast = [], { playerId = "" } = {}) {
  const prev = (Array.isArray(previousCast) ? previousCast : []).filter(Boolean);
  const next = (Array.isArray(nextCast) ? nextCast : []).filter(Boolean);
  const prevById = new Map(prev.map((entry) => [entry.id, entry]));
  const nextIds = new Set(next.map((entry) => entry.id));
  const leaving = prev.filter((entry) => !nextIds.has(entry.id)).map((entry) => ({ ...entry, leaving: true }));
  const cast = next.map((entry) => {
    const before = prevById.get(entry.id);
    const entering = !before;
    const joining = !before && prev.length > 0 && entry.id !== playerId;
    let shift = "";
    if (before && before.side !== entry.side) {
      if (before.side === "center" && entry.side !== "center") shift = "from-center";
      else if (before.side !== "center" && entry.side === "center") shift = "to-center";
      else shift = before.side === "left" ? "from-left" : "from-right";
    }
    return { ...entry, entering, joining, shift };
  });
  // 轮转：有旧角色退场，同时又有新角色入场/换位时，先让旧角色滑出，再让新角色滑入（Ren'Py 的 moveout → movein 顺序）。
  const relay = leaving.length > 0 && cast.some((entry) => entry.joining || entry.shift);
  return { cast, leaving, relay };
}
