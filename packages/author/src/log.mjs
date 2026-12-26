function stripFence(text) {
  return String(text || "")
    .trim()
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/, "")
    .trim();
}

export function buildLogPrompt(contract, prose) {
  const events = contract.status_events || [];
  const system = [
    "你是章节记录整理器。",
    "只根据给定正文提取已经发生的状态变化，不新增状态。",
    "如果正文有明确的风雪暴露、手部发僵/发白、握力下降等描写，可以判定为 STATUS_EVENTS 中对应的状态；不要凭空推测。",
    "只输出 JSON，不输出解释。"
  ].join("\n");

  const user = [
    "<STATUS_EVENTS>",
    JSON.stringify(events, null, 2),
    "</STATUS_EVENTS>",
    "",
    "<PROSE>",
    prose,
    "</PROSE>",
    "",
    "输出格式：",
    '{"statuses":[{"title":"必须来自 STATUS_EVENTS","time":"发生时间","cause":"正文中导致该状态的前因，1-2句","effect":"正文中表现出的后果，1-2句"}]}',
    "如果正文没有出现状态事件，输出 {\"statuses\":[]}。"
  ].join("\n");

  return { system, user };
}

export function parseStatusLog(raw, contract) {
  const allowed = new Set((contract.status_events || []).map((event) => event.title));
  let data;
  try {
    data = JSON.parse(stripFence(raw));
  } catch (_) {
    return { ok: false, reason: "JSON 解析失败", statuses: [] };
  }

  const list = Array.isArray(data.statuses) ? data.statuses : [];
  const statuses = [];

  for (const item of list) {
    if (!item || !allowed.has(item.title)) continue;
    const cause = String(item.cause || "").trim();
    const effect = String(item.effect || "").trim();
    if (!cause || !effect) continue;
    statuses.push({
      title: item.title,
      time: String(item.time || "").trim(),
      cause,
      effect
    });
  }

  return { ok: true, statuses };
}

export function applyStatusLog(log, statuses) {
  const base = Array.isArray(log) ? log.slice() : [];
  if (!statuses || !statuses.length) return base;

  const withoutStatus = base.filter((entry) => entry.type !== "status");
  const generated = statuses.map((item) => ({
    time: item.time,
    type: "status",
    title: item.title,
    cause: item.cause,
    effect: item.effect
  }));

  return withoutStatus.concat(generated).sort((a, b) => String(a.time).localeCompare(String(b.time)));
}

