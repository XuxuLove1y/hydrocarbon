export function formatWorldTime(minutes, { hours = 24, calendar = null } = {}) {
  const total = Math.max(0, Math.floor(Number(minutes) || 0));
  const day = Math.floor(total / 1440) + 1;
  const parts = [];
  if (calendar && Array.isArray(calendar.weekdays) && calendar.weekdays.length) {
    const rawOffset = Number(calendar.weekdayOffset) || 0;
    const offset = ((rawOffset % calendar.weekdays.length) + calendar.weekdays.length) % calendar.weekdays.length;
    const weekday = calendar.weekdays[(day - 1 + offset) % calendar.weekdays.length];
    if (weekday) parts.push(String(weekday));
    if (calendar.startDate) {
      const base = new Date(String(calendar.startDate) + "T00:00:00Z");
      if (!Number.isNaN(base.getTime())) {
        const date = new Date(base.getTime() + (day - 1) * 86400000);
        parts.unshift(date.toISOString().slice(0, 10));
      }
    }
    const holiday = (calendar.holidays || []).find((item) => Number(item.day ?? item.dayNumber) === day);
    if (holiday?.name) parts.push(String(holiday.name));
  }
  return `第${day}天 ${parts.length ? parts.join(" ") + " " : ""}${formatClock(total, { hours })}`;
}

export function formatClock(minutes, { hours = 24 } = {}) {
  const total = Math.max(0, Math.floor(Number(minutes) || 0));
  const hour = Math.floor(total / 60) % hours;
  const minute = total % 60;
  return String(hour).padStart(2, "0") + ":" + String(minute).padStart(2, "0");
}

export function scheduleEvent(state, event) {
  if (!event || !event.id) throw new Error("event id is required");
  const at = Math.max(state.time, Number(event.at) || state.time);
  state.events.push({ id: event.id, at, payload: event.payload || {} });
  return state.events[state.events.length - 1];
}

export function advanceTime(state, minutes, { onEvent } = {}) {
  const amount = Math.max(0, Number(minutes) || 0);
  state.time += amount;
  const due = state.events
    .filter((event) => event.at <= state.time)
    .sort((a, b) => a.at - b.at || String(a.id).localeCompare(String(b.id)));
  const dueIds = new Set(due);
  state.events = state.events.filter((event) => !dueIds.has(event));
  if (typeof onEvent === "function") due.forEach((event) => onEvent(event, state));
  return due;
}
