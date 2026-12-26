// 单张立绘的程序化表演（不需要表情差分）：emotion / motion / emote 的纯规则。
// 来源：AI 在 speech beat 上可选输出 emotion + motion；没有输出时按台词关键词兜底；旁白/心理不表演。
export const EMOTIONS = Object.freeze(["calm", "smile", "angry", "sad", "shy", "surprised", "thinking"]);
export const MOTIONS = Object.freeze(["none", "lean_in", "step_back", "shake", "bounce", "tilt", "sink"]);

const EMOTION_ALIASES = Object.freeze({
  neutral: "calm", normal: "calm", happy: "smile", joy: "smile", glad: "smile", laugh: "smile",
  mad: "angry", furious: "angry", upset: "angry",
  sorrow: "sad", down: "sad", melancholy: "sad", tired: "sad",
  bashful: "shy", embarrassed: "shy", blush: "shy",
  shock: "surprised", surprise: "surprised", startled: "surprised", amazed: "surprised",
  think: "thinking", pensive: "thinking", thoughtful: "thinking", confused: "thinking"
});
const MOTION_ALIASES = Object.freeze({
  lean: "lean_in", forward: "lean_in", step_forward: "lean_in", approach: "lean_in",
  back: "step_back", backward: "step_back", retreat: "step_back", flinch: "step_back",
  tremble: "shake", shiver: "shake", angry: "shake", jump: "bounce", hop: "bounce",
  tilt_left: "tilt", tilt_right: "tilt", head_tilt: "tilt", droop: "sink", lower: "sink"
});

export function normalizeEmotion(value) {
  const raw = String(value || "").trim().toLowerCase().replace(/[\s-]+/g, "_");
  if (!raw) return "";
  if (EMOTIONS.includes(raw)) return raw;
  return EMOTION_ALIASES[raw] || "";
}
export function normalizeMotion(value) {
  const raw = String(value || "").trim().toLowerCase().replace(/[\s-]+/g, "_");
  if (!raw) return "";
  if (MOTIONS.includes(raw)) return raw;
  return MOTION_ALIASES[raw] || "";
}

// 无 AI 字段时的关键词兜底（保守：宁可不演，也不要每句乱动）。顺序：强情绪优先，避免“苦笑/冷笑”误判成开心。
const EMOTION_RULES = [
  ["angry", /(?:愤怒|生气|恼火|发怒|怒斥|厉声|冷声|喝道|冷笑|嗤笑|讥笑|咬牙|瞪了|瞪大|拍桌|握紧拳头|火气|恼羞)/],
  ["sad", /(?:难过|悲伤|低落|失落|沮丧|黯然|哽咽|叹气|苦笑|红了眼|垂下眼|疲惫|沉默了片刻|声音发哑)/],
  ["shy", /(?:脸红|害羞|羞得|耳根|别过脸|局促|扭捏|支吾|小声嘟囔|不好意思)/],
  ["surprised", /(?:惊讶|吃惊|愣住|一怔|愕然|意外|竟然|居然|怎么可能|怎么会|不会吧|难以置信|不敢相信|猛地|脱口而出|倒吸|吓了一跳|瞪圆)/],
  ["thinking", /(?:沉吟|沉思|若有所思|托着下巴|皱眉|琢磨|打量|犹豫|想了想|停顿片刻)/],
  ["smile", /(?:微笑|轻笑|笑了笑|笑了起来|弯起眼|眯起眼|嘴角|打趣|调侃|哈哈|乐了)/]
];
export function inferEmotionFromText(text) {
  const raw = String(text || "");
  if (!raw) return "";
  for (const [emotion, re] of EMOTION_RULES) if (re.test(raw)) return emotion;
  return "";
}

const DEFAULT_MOTION = Object.freeze({ calm: "lean_in", smile: "bounce", angry: "shake", sad: "sink", shy: "tilt", surprised: "step_back", thinking: "tilt" });
const EMOTE_BY_EMOTION = Object.freeze({ calm: "", smile: "sparkle", angry: "anger", sad: "sweat", shy: "heart", surprised: "exclaim", thinking: "question" });
export function emoteForEmotion(emotion) { return EMOTE_BY_EMOTION[emotion] || ""; }

export function resolveBeatPerformance(beat = {}) {
  const type = String(beat?.type || "narration").toLowerCase();
  if (type !== "speech" && type !== "quote") return { emotion: "", motion: "none", emote: "", active: false };
  const explicitEmotion = normalizeEmotion(beat?.emotion);
  const explicitMotion = normalizeMotion(beat?.motion);
  const emotion = explicitEmotion || inferEmotionFromText(beat?.text || "") || "calm";
  const motion = explicitMotion || DEFAULT_MOTION[emotion] || "none";
  return { emotion, motion, emote: emoteForEmotion(emotion), active: true, explicit: Boolean(explicitEmotion || explicitMotion) };
}
