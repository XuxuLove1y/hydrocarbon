// 开局/面板统一时间：把 scenario.timePoint、opening 文本、世界书时间参考统一解析成 第N天 星期X HH:MM。
// 目标：玩家在标题页看到的“开局时间”与游戏内状态面板/HUD 的初始时间完全一致。
const WEEKDAYS = ["星期一", "星期二", "星期三", "星期四", "星期五", "星期六", "星期日"];

function text(value) {
  return String(value ?? "").trim();
}

function cnNumber(raw) {
  const map = { 零: 0, 〇: 0, 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10 };
  const value = text(raw);
  if (!value) return NaN;
  if (/^\d+$/.test(value)) return Number(value);
  if (/^[零〇]/.test(value)) return value.length > 1 ? cnNumber(value.slice(1)) : 0;
  if (value === "十") return 10;
  if (value.length === 1) return map[value];
  if (value.startsWith("十")) return 10 + (map[value[1]] ?? 0);
  if (value.endsWith("十")) return (map[value[0]] ?? 0) * 10;
  if (value.includes("十")) {
    const [left, right] = value.split("十");
    return (map[left] ?? 0) * 10 + (map[right] ?? 0);
  }
  return NaN;
}

function weekdayIndex(label) {
  const raw = text(label);
  const match = raw.match(/星期([一二三四五六日天])/);
  if (!match) return -1;
  return match[1] === "天" ? 6 : "一二三四五六日".indexOf(match[1]);
}

function normalizeHour(hour, period) {
  let h = Number(hour);
  if (!Number.isFinite(h)) return NaN;
  if (/下午|傍晚|晚上|夜里|夜晚/.test(period) && h < 12) h += 12;
  else if (/中午/.test(period) && h < 11) h += 12;
  else if (/凌晨/.test(period) && h === 12) h = 0;
  return h;
}

// 从一段文本里找时间（支持 HH:MM 与中文“十点零四分”“下午三点半”等）。
export function parseClockFromText(value) {
  const raw = String(value ?? "");
  let hour = NaN;
  let minute = NaN;
  let period = "";
  const periodMatch = raw.match(/(凌晨|清晨|早上|上午|中午|下午|傍晚|晚上|夜里|夜晚)/);
  if (periodMatch) period = periodMatch[1];
  const ascii = raw.match(/(?:^|[^\d])([01]?\d|2[0-3])[:：]([0-5]\d)/);
  if (ascii) {
    hour = Number(ascii[1]);
    minute = Number(ascii[2]);
  } else {
    const cn = raw.match(/(凌晨|清晨|早上|上午|中午|下午|傍晚|晚上|夜里|夜晚)?\s*([零〇一二两三四五六七八九十\d]{1,3})\s*[点時时](?:\s*(半|一刻|三刻|([零〇一二两三四五六七八九十\d]{1,3})\s*分?))?/);
    if (cn) {
      period = period || cn[1] || "";
      hour = normalizeHour(cnNumber(cn[2]), period);
      if (cn[3] === "半") minute = 30;
      else if (cn[3] === "一刻") minute = 15;
      else if (cn[3] === "三刻") minute = 45;
      else if (cn[4]) minute = cnNumber(cn[4]);
      else minute = 0;
    }
  }
  if (!Number.isFinite(hour) || !Number.isFinite(minute) || hour < 0 || hour > 23 || minute < 0 || minute > 59) return null;
  // 没写时段但出现“下午/晚上”等词，仍按 24 小时制理解；若 1-11 点且附近有“下午/晚上”则已调整。
  return { hour, minute };
}

export function parseScenarioTime({ timePoint = null, text: sourceText = "", calendar = null } = {}) {
  const tp = timePoint && typeof timePoint === "object" ? timePoint : {};
  const tpLabel = text(tp.label || tp.timeLabel || tp.time || (typeof timePoint === "string" ? timePoint : ""));
  const candidates = [tpLabel, text(sourceText), text(calendar?.startDate || "")].filter(Boolean);
  let day = 1;
  let weekday = -1;
  let clock = null;
  let explicit = false;
  let weekdayExplicit = false;
  for (const candidate of candidates) {
    if (!clock) {
      const found = parseClockFromText(candidate);
      if (found) { clock = found; explicit = true; }
    }
    if (!explicit || day === 1) {
      const dayMatch = candidate.match(/第\s*(\d{1,3})\s*天/);
      if (dayMatch) { day = Math.max(1, Number(dayMatch[1]) || 1); explicit = true; }
    }
    if (weekday < 0) {
      const idx = weekdayIndex(candidate);
      if (idx >= 0) { weekday = idx; explicit = true; weekdayExplicit = true; }
    }
  }
  if (!clock) {
    // 没有任何明确时刻：使用普通早晨 08:00（与默认 HUD 一致）。
    clock = { hour: 8, minute: 0 };
  }
  const minute = day * 1440 - 1440 + clock.hour * 60 + clock.minute;
  // formatWorldTime 用 (day - 1 + weekdayOffset) % 7 计算星期；把“第N天 星期X”换算成 offset，保证 HUD 显示同一天。
  const weekdayOffset = weekday >= 0 ? ((weekday - (day - 1)) % 7 + 7) % 7 : 0;
  return {
    day,
    hour: clock.hour,
    minute: clock.minute,
    time: minute,
    weekday: weekday >= 0 ? weekday : 0,
    weekdayOffset,
    weekdayExplicit,
    explicit
  };
}

export function formatScenarioTimeLabel({ day = 1, hour = 8, minute = 0, weekday = 0 } = {}) {
  const weekdayLabel = WEEKDAYS[((Number(weekday) || 0) % 7 + 7) % 7];
  return `第${Math.max(1, Number(day) || 1)}天 ${weekdayLabel} ${String(Number(hour) || 0).padStart(2, "0")}:${String(Number(minute) || 0).padStart(2, "0")}`;
}

// 标题页“开局时间”/场景 timePoint：优先场景 timePoint，其次 opening；都没有时用 08:00 默认。
// 世界书若只给了时代/年份（无具体时刻），不会覆盖 opening 的明确时刻；若 opening 也没有，则用世界书里可解析的时刻，否则 08:00。
export function resolveScenarioTimePoint({ opening = "", timePoint = null, currentTime = null } = {}) {
  const fromOpening = parseScenarioTime({ timePoint: null, text: opening });
  const fromPoint = parseScenarioTime({ timePoint });
  const fromWorld = parseScenarioTime({ timePoint: currentTime });
  let chosen = null;
  if (fromPoint.explicit) chosen = fromPoint;
  else if (fromOpening.explicit) chosen = fromOpening;
  else if (fromWorld.explicit) chosen = fromWorld;
  else chosen = fromOpening;
  return {
    label: formatScenarioTimeLabel(chosen),
    day: chosen.day,
    hour: chosen.hour,
    minute: chosen.minute,
    weekday: chosen.weekday,
    weekdayOffset: chosen.weekdayOffset,
    weekdayExplicit: chosen.weekdayExplicit,
    time: chosen.time,
    source: fromPoint.explicit ? "scenario" : (fromOpening.explicit ? "opening" : (fromWorld.explicit ? "worldbook" : "default"))
  };
}

// 默认日程：当场景没有由 AI 给出日程时的兜底（供终端“下一节点”和文末钩子使用）。
export function defaultScenarioSchedule() {
  return [
    { time: "08:30", title: "晨间集合", note: "确认今日任务与人员分工", obligation: true },
    { time: "09:00", title: "开始工作", note: "进入各自岗位处理事务", obligation: false },
    { time: "12:00", title: "午休", note: "用餐与短暂休息", obligation: false },
    { time: "18:00", title: "下班", note: "整理记录并结束当天工作", obligation: false }
  ];
}

export function nextScheduleFor(minuteValue, schedule = defaultScenarioSchedule()) {
  const list = (Array.isArray(schedule) ? schedule : []).map((entry) => {
    const minute = Number(entry?.minute ?? (String(entry?.time || "").split(":").reduce((total, part) => total * 60 + Number(part), 0)));
    return Number.isFinite(minute) ? { ...entry, minute, time: String(entry.time || "") } : null;
  }).filter(Boolean).sort((a, b) => a.minute - b.minute);
  if (!list.length) return null;
  const current = ((Number(minuteValue) || 0) % 1440 + 1440) % 1440;
  return list.find((entry) => entry.minute > current) || list[0];
}

export { WEEKDAYS };
