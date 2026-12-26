export const ACTION_PRESETS = [
  { name: "观察", interpreter: "observe", group: "观察", icon: "观察", hint: "看、检查、阅读、搜索、聆听、辨认", weight: 2.0, stat: "insight", minMinutes: 1, maxMinutes: 2 },
  { name: "社交", interpreter: "social", group: "社交", icon: "交谈", hint: "交谈、询问、请求、说服、安慰、威胁", weight: 2.0, stat: "presence", maxMinutes: 120 },
  { name: "移动", interpreter: "move", group: "移动", icon: "前往", hint: "前往、靠近、离开、上楼、翻越、潜行、躲藏、跟踪", weight: 2.0, stat: "agility", maxMinutes: 1440 },
  { name: "交互", interpreter: "interact", group: "交互", icon: "使用", hint: "操作设备与物件：使用、打开、拿起、放下、装备、递给、修理", weight: 2.0, stat: "insight", maxMinutes: 120 },
  { name: "动作", interpreter: "physical", group: "环境交互", icon: "动作.png", hint: "身体动作、冲突、自护、精神、紧急处置等", weight: 2.0, stat: "resolve", maxMinutes: 720 }
];

export const ACTION_LABELS = ACTION_PRESETS.map((item) => item.name);
export const SPECIALIZED_LABEL_WEIGHT = 2.0;
export const INTERPRETER_FALLBACK_CONFIDENCE = 0.8;

export function actionLabelWeights(interpreter = "general", selectedLabel = "") {
  const selected = ACTION_LABELS.includes(selectedLabel) ? selectedLabel : "";
  return Object.fromEntries(ACTION_LABELS.map((label) => [
    label,
    interpreter === "general" ? 1.0 : (label === selected ? SPECIALIZED_LABEL_WEIGHT : 1.0)
  ]));
}

export function actionInterpreterFallbackReason(plan, preset) {
  const interpretation = plan?.interpretation || {};
  if (!plan?.action || plan.action.source === "fallback") return "primary-interpretation-invalid";
  if (interpretation.fallbackRequired === true) return interpretation.fallbackReason || "specialized-requested-general";
  if (Number.isFinite(interpretation.confidence) && interpretation.confidence < INTERPRETER_FALLBACK_CONFIDENCE) return "low-confidence";
  if (interpretation.resolvedLabel && preset?.name && interpretation.resolvedLabel !== preset.name) return "label-mismatch";
  return "";
}

const PRESET_ALIASES = {
  "潜行": "移动",
  "冲突": "动作",
  "环境交互": "交互",
  "自我照护": "动作",
  "精神": "动作",
  "紧急处置": "动作",
  "交互（设备）": "交互",
  "行动": "动作"
};



export function actionPreset(name) {
  const key = String(name || "").trim();
  const normalized = PRESET_ALIASES[key] || key;
  return ACTION_PRESETS.find((item) => item.name === normalized) || null;
}


export function applyActionPresetCheck(action, preset, actor) {
  if (!action || !preset || !action.check || action.check.type === "none") return action;
  const max = action.check.type === "d12" ? 12 : 20;
  const statValue = Number(actor?.stats?.[preset.stat] ?? 5);
  const delta = Number.isFinite(statValue) ? statValue - 5 : 0;
  const target = Math.max(1, Math.min(max, Number(action.check.target ?? 12) + delta));
  return {
    ...action,
    preset: preset.name,
    presetStat: preset.stat,
    presetStatDelta: delta,
    check: { ...action.check, target }
  };
}


export function clampActionTime(minutes, preset) {
  const max = Number(preset?.maxMinutes) || 0;
  const min = Number(preset?.minMinutes) || 0;
  const value = Math.max(0, Number(minutes) || 0);
  if (max > 0) return Math.min(max, Math.max(min, value));
  return Math.max(min, value);
}

const OBSERVATION_LABEL_PATTERN = /观察|查看|看看|打量|环视|环顾|巡视|扫视|搜索|寻找|辨认|检查|检视|审视|翻阅|翻看|阅读|聆听|倾听|端详|注视|盯着|瞥/;

export function isObservationLikeAction(def) {
  return Boolean(def && OBSERVATION_LABEL_PATTERN.test(String(def.label || "").trim()));
}

export function clampObservationTimes(plan, preset) {
  if (!plan || typeof plan !== "object") return plan;
  const selectedObservation = preset?.name === "观察" || preset?.interpreter === "observe";
  const clamp = (def) => {
    if (!def || typeof def !== "object") return;
    const current = Number(def.time) || 1;
    def.time = Math.max(1, Math.min(2, current));
  };
  const steps = Array.isArray(plan.steps) ? plan.steps : [];
  const hasMovementStep = steps.some((step) => (Array.isArray(step?.effects) ? step.effects : []).some((effect) => effect?.op === "location"));
  if (plan.action && !hasMovementStep && (selectedObservation || isObservationLikeAction(plan.action))) clamp(plan.action);
  for (const step of steps) {
    const hasLocation = (Array.isArray(step?.effects) ? step.effects : []).some((effect) => effect?.op === "location");
    if (isObservationLikeAction(step) || (selectedObservation && !hasLocation)) clamp(step);
  }
  return plan;
}
