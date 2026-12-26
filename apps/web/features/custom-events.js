import { formatWorldTime } from "../../../packages/framework/src/time.js";

const NOW_KEYWORDS = /^(?:当前时间|现在|目前|此刻|当前)$/;
const DAY_OFFSETS = { 今天: 0, 今日: 0, 明天: 1, 明日: 1, 后天: 2, 昨天: -1, 昨日: -1 };
const DEFAULT_SLOTS = ["08:00", "12:00", "18:00", "20:00"];
const DEFAULT_HOUR = 8 * 60;

function normalizeTimeInput(value) {
  return String(value ?? "")
    .replace(/[\uFF10-\uFF19]/g, (char) => String.fromCharCode(char.charCodeAt(0) - 0xFEE0))
    .replace(/：/g, ":")
    .replace(/\u3000/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function parseCalendarStartDate(calendar) {
  const raw = String(calendar?.startDate || "").trim();
  if (!raw) return null;
  const match = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/.exec(raw);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const time = Date.UTC(year, month - 1, day);
  const date = new Date(time);
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return null;
  return { raw, time };
}

function parseClockParts(hourText, minuteText) {
  const hour = Number(hourText);
  const minute = Number(minuteText);
  if (!Number.isInteger(hour) || !Number.isInteger(minute)) return null;
  if (hour < 0 || hour > 23 || minute < 0 || minute > 59) return null;
  return hour * 60 + minute;
}

function invalid(raw, detail = "") {
  return {
    ok: false,
    at: null,
    error: detail || `无法识别时间「${String(raw || "").trim()}」；可输入「当前时间」「第N天 HH:MM」「HH:MM」，世界书历法有起始日期时也可输入「YYYY-MM-DD HH:MM」。`
  };
}

/**
 * Parse a player-entered custom-event time into absolute world minutes.
 * Empty input means "not specified" and resolves to null.
 */
export function parseCustomEventTime(raw, { now = 0, calendar = null } = {}) {
  const input = normalizeTimeInput(raw);
  const current = Math.max(0, Math.floor(Number(now) || 0));
  if (!input) return { ok: true, at: null, empty: true };
  if (NOW_KEYWORDS.test(input)) return { ok: true, at: current, empty: false };

  // 第N天 [星期X] [HH:MM] —— weekday is accepted for display and ignored for calculation.
  const dayMatch = /^第\s*(\d+)\s*天\s*(.*)$/.exec(input);
  if (dayMatch) {
    const day = Number(dayMatch[1]);
    if (!Number.isInteger(day) || day < 1) return invalid(raw, `天数需为大于 0 的整数：「${input}」`);
    let rest = dayMatch[2].trim();
    const weekdays = Array.isArray(calendar?.weekdays) ? calendar.weekdays.map((item) => String(item || "").trim()).filter(Boolean) : [];
    for (const weekday of [...weekdays].sort((a, b) => b.length - a.length)) {
      rest = rest.split(weekday).join(" ");
    }
    rest = rest.replace(/(?:星期|周)[一二三四五六日天]/g, " ").replace(/\s+/g, " ").trim();
    let minutes = DEFAULT_HOUR;
    if (rest) {
      const clock = /^(\d{1,2}):(\d{2})$/.exec(rest);
      if (!clock) return invalid(raw, `无法识别「${input}」中的时间；请使用「第N天 HH:MM」（星期可省略）。`);
      minutes = parseClockParts(clock[1], clock[2]);
      if (minutes == null) return invalid(raw, `时间超出范围：「${input}」；小时需为 00-23，分钟需为 00-59。`);
    }
    return { ok: true, at: (day - 1) * 1440 + minutes, empty: false };
  }

  // YYYY-MM-DD [HH:MM] —— only when the worldbook calendar exposes a start date.
  const dateMatch = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:[ T](\d{1,2}):(\d{2}))?$/.exec(input);
  if (dateMatch) {
    const base = parseCalendarStartDate(calendar);
    if (!base) return invalid(raw, `当前世界书历法没有可用的起始日期，无法按日期输入；请改用「第N天 HH:MM」。`);
    const year = Number(dateMatch[1]);
    const month = Number(dateMatch[2]);
    const day = Number(dateMatch[3]);
    const target = Date.UTC(year, month - 1, day);
    const targetDate = new Date(target);
    if (targetDate.getUTCFullYear() !== year || targetDate.getUTCMonth() !== month - 1 || targetDate.getUTCDate() !== day) {
      return invalid(raw, `日期不存在：「${input}」。`);
    }
    const dayOffset = Math.round((target - base.time) / 86400000);
    if (dayOffset < 0) return invalid(raw, `日期早于世界书历法起始日（${base.raw}）：「${input}」。`);
    const minutes = dateMatch[4] == null ? DEFAULT_HOUR : parseClockParts(dateMatch[4], dateMatch[5]);
    if (minutes == null) return invalid(raw, `时间超出范围：「${input}」；小时需为 00-23，分钟需为 00-59。`);
    return { ok: true, at: dayOffset * 1440 + minutes, empty: false };
  }

  // [今天/明天/后天/昨天] HH:MM —— day prefix is optional; defaults to the current world day.
  const clockMatch = /^(?:(今天|今日|明天|明日|后天|昨天|昨日)\s*)?(\d{1,2}):(\d{2})$/.exec(input);
  if (clockMatch) {
    const minutes = parseClockParts(clockMatch[2], clockMatch[3]);
    if (minutes == null) return invalid(raw, `时间超出范围：「${input}」；小时需为 00-23，分钟需为 00-59。`);
    const dayOffset = DAY_OFFSETS[clockMatch[1]] ?? 0;
    const currentDayIndex = Math.floor(current / 1440);
    const at = (currentDayIndex + dayOffset) * 1440 + minutes;
    if (at < 0) return invalid(raw, `时间早于世界时间起点：「${input}」。`);
    return { ok: true, at, empty: false };
  }

  return invalid(raw);
}

/**
 * Resolve start/end inputs into the temporal semantics used by the prompt and timeline.
 * Modes: objective (both empty), consensus (start empty, end set),
 * open-ended (start set, end empty), bounded (both set).
 */
export function resolveCustomEventTiming({ startInput = "", endInput = "", now = 0, calendar = null, scope = "global" } = {}) {
  const current = Math.max(0, Math.floor(Number(now) || 0));
  const start = parseCustomEventTime(startInput, { now: current, calendar });
  if (!start.ok) return { ok: false, field: "start", error: start.error };
  const end = parseCustomEventTime(endInput, { now: current, calendar });
  if (!end.ok) return { ok: false, field: "end", error: end.error };

  const startAt = start.at;
  const endAt = end.at;
  if (startAt == null && endAt != null && endAt <= current) {
    return {
      ok: false,
      field: "end",
      error: "截止时间需晚于当前时间；若要记录已结束的事件，请填写起始时间。"
    };
  }
  if (startAt != null && endAt != null && endAt <= startAt) {
    return { ok: false, field: "end", error: "截止时间需晚于起始时间。" };
  }

  const mode = startAt == null
    ? (endAt == null ? "objective" : "consensus")
    : (endAt == null ? "open-ended" : "bounded");
  const objective = mode === "objective";
  const at = startAt ?? current;
  const future = at > current;
  const allowPast = at < current;
  const expired = endAt != null && endAt <= current;
  const status = future ? "scheduled" : "occurred";
  const startLabel = startAt == null ? "" : formatWorldTime(startAt, { calendar });
  const endLabel = endAt == null ? "" : formatWorldTime(endAt, { calendar });

  let summary;
  if (mode === "objective") {
    summary = "客观事实 —— 事件及规则对所有角色生效（起止都留空，将忽略下方范围选择）。";
  } else if (mode === "consensus") {
    summary = `基本共识 —— ${scope === "selected" ? "对选定角色" : "对所有角色"}生效，截止于 ${endLabel}。`;
  } else if (mode === "open-ended") {
    summary = future ? `预告事件 —— 将于 ${startLabel} 开始，长期有效。` : `已生效事件 —— 自 ${startLabel} 起长期有效。`;
  } else if (expired) {
    summary = `历史事件 —— ${startLabel} 至 ${endLabel}，已结束，仅作历史背景。`;
  } else if (future) {
    summary = `预告事件 —— ${startLabel} 至 ${endLabel}。`;
  } else {
    summary = `限时事件 —— ${startLabel} 至 ${endLabel}。`;
  }

  return {
    ok: true,
    mode,
    objective,
    at,
    startAt,
    endAt,
    status,
    future,
    allowPast,
    expired,
    startLabel,
    endLabel,
    summary
  };
}

/**
 * Resolve who receives the event. Objective events are facts for everyone;
 * otherwise scope=global includes all actors and scope=selected keeps recipients.
 * New events carry actual actor ids in visibility (plus "global" for global scope)
 * so the existing perception/knowledge filtering can materialize them.
 */
export function resolveCustomEventScope({ scope = "global", recipients = [], allActorIds = [], objective = false } = {}) {
  const all = [...new Set((allActorIds || []).map((id) => String(id || "").trim()).filter(Boolean))];
  if (objective) {
    return { scope: "global", recipients: all, visibility: [...new Set(["global", ...all])] };
  }
  if (scope === "selected") {
    const chosen = [...new Set((recipients || []).map((id) => String(id || "").trim()).filter(Boolean))];
    return { scope: "selected", recipients: chosen, visibility: chosen };
  }
  return { scope: "global", recipients: all, visibility: [...new Set(["global", ...all])] };
}

/** Datalist suggestions: current time plus world-calendar slots, never in the past. */
export function buildCustomEventTimeSuggestions({ now = 0, calendar = null, days = 4 } = {}) {
  const current = Math.max(0, Math.floor(Number(now) || 0));
  const calendarStart = parseCalendarStartDate(calendar);
  const suggestions = [{ value: "当前时间", label: `当前时间 · ${formatWorldTime(current, { calendar })}` }];
  const seen = new Set(suggestions.map((item) => item.value));
  const firstDay = Math.floor(current / 1440) + 1;
  for (let day = firstDay; day < firstDay + Math.max(1, days); day += 1) {
    for (const slot of DEFAULT_SLOTS) {
      const [hour, minute] = slot.split(":").map(Number);
      const at = (day - 1) * 1440 + hour * 60 + minute;
      if (at < current) continue;
      const value = calendarStart
        ? `${new Date(calendarStart.time + (day - 1) * 86400000).toISOString().slice(0, 10)} ${slot}`
        : `第${day}天 ${slot}`;
      if (seen.has(value)) continue;
      seen.add(value);
      suggestions.push({ value, label: formatWorldTime(at, { calendar }) });
    }
  }
  return suggestions;
}

/** Human-readable temporal clause used by log lines and fact text. */
export function customEventTimingText(timing) {
  if (!timing?.ok) return "";
  if (timing.mode === "objective") return "客观事实（对所有角色生效）";
  if (timing.mode === "consensus") return `基本共识（现在起至 ${timing.endLabel}）`;
  if (timing.mode === "open-ended") return timing.future ? `预告（${timing.startLabel} 起长期有效）` : `自 ${timing.startLabel} 起长期有效`;
  if (timing.expired) return `历史事件（${timing.startLabel} 至 ${timing.endLabel}，已结束）`;
  return timing.future ? `预告（${timing.startLabel} 至 ${timing.endLabel}）` : `限时（${timing.startLabel} 至 ${timing.endLabel}）`;
}

export function formatCustomEventTypeLabel(eventType) {
  return String(eventType ?? "").trim() || "自定义事件";
}

export function buildCustomEventPayload({ eventType = "", title = "", description = "", audience = "", impact = "", timing, scopePlan, declaredBy = "", declaredByName = "" } = {}) {
  const typeLabel = formatCustomEventTypeLabel(eventType);
  const timingText = customEventTimingText(timing);
  const label = `${title}：${description}${audience ? `（参与范围：${audience}）` : ""}${impact ? `（影响：${impact}）` : ""}${timingText ? `；${timingText}` : ""}`;
  return {
    label,
    title,
    description,
    audience,
    impact,
    eventType: typeLabel,
    eventTypeText: typeLabel,
    scope: scopePlan?.scope || "global",
    recipients: Array.isArray(scopePlan?.recipients) ? scopePlan.recipients : [],
    objective: timing?.objective === true,
    temporalMode: timing?.mode || "objective",
    startAt: timing?.startAt ?? null,
    endAt: timing?.endAt ?? null,
    startLabel: timing?.startLabel || "",
    endLabel: timing?.endLabel || "",
    timingSummary: timing?.summary || "",
    declaredBy,
    declaredByName,
    source: "player-major-event"
  };
}

export function formatCustomEventFactText({ title = "", description = "", audience = "", timing = null } = {}) {
  const parts = [`自定义事件「${title}」：${description}`];
  if (audience) parts.push(`参与范围：${audience}`);
  const timingText = customEventTimingText(timing);
  if (timingText) parts.push(`时间：${timingText}`);
  return parts.join("；");
}

export function formatCustomEventLogLine({ eventType = "", title = "", description = "", audience = "", impact = "", timing = null, scope = "global", recipientNames = "" } = {}) {
  const typeLabel = String(eventType ?? "").trim();
  const suffix = typeLabel && typeLabel !== "自定义事件" ? `·${typeLabel}` : "";
  const parts = [`${title}：${description}`];
  if (audience) parts.push(`参与范围：${audience}`);
  if (impact) parts.push(`影响：${impact}`);
  const timingText = customEventTimingText(timing);
  parts.push(`时间：${timingText || "当前"}`);
  parts.push(`范围：${scope === "global" ? "全局" : (recipientNames || "指定角色")}`);
  return `【自定义事件${suffix}】${parts.join("；")}。`;
}
