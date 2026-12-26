function hashUnit(seed, ...parts) {
  let h = 2166136261;
  for (const char of String(seed ?? "") + "|" + parts.join("|")) {
    h ^= char.codePointAt(0);
    h = Math.imul(h, 16777619);
  }
  return ((h >>> 0) % 1000000) / 1000000;
}

function normalizeMessages(messages) {
  if (!Array.isArray(messages)) return [];
  return messages.map((message) => {
    if (typeof message === "string") return message;
    if (message == null) return "";
    return String(message.content ?? message.text ?? message.message ?? JSON.stringify(message));
  }).filter(Boolean);
}

function scanWindow(book, entry, messages) {
  const depthRaw = entry.activation.scanDepth ?? book.settings?.scanDepth ?? 2;
  const depth = Number(depthRaw);
  if (!Number.isFinite(depth) || depth <= 0) return messages;
  return messages.slice(-depth);
}

function containsKey(haystack, key, caseSensitive, wholeWords = false) {
  const needle = String(key || "");
  if (!needle) return false;
  const source = caseSensitive ? haystack : haystack.toLowerCase();
  const target = caseSensitive ? needle : needle.toLowerCase();
  if (!wholeWords || !/^[a-z0-9 _'-]+$/i.test(target)) return source.includes(target);
  const escaped = target.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp("(?<![a-z0-9_])" + escaped + "(?![a-z0-9_])", "i").test(source);
}

function matchKeywords(entry, haystack, book) {
  const activation = entry.activation || {};
  const caseSensitive = activation.caseSensitive === true || book.settings?.caseSensitive === true;
  const wholeWords = activation.matchWholeWords === true || book.settings?.matchWholeWords === true;
  const primary = activation.keys || [];
  const secondary = activation.secondaryKeys || [];
  if (!primary.length) return { matched: false, reason: "no_primary_keys" };
  const hitPrimary = primary.some((key) => containsKey(haystack, key, caseSensitive, wholeWords));
  if (!hitPrimary) return { matched: false, reason: "no_primary_key" };
  const logic = activation.logic || "primary";
  const secondaryHits = secondary.map((key) => containsKey(haystack, key, caseSensitive, wholeWords));
  let matched = true;
  if (logic === "and_any") matched = secondaryHits.some(Boolean);
  else if (logic === "and_all") matched = secondary.length > 0 && secondaryHits.every(Boolean);
  else if (logic === "not_any") matched = !secondaryHits.some(Boolean);
  else if (logic === "not_all") matched = !(secondary.length > 0 && secondaryHits.every(Boolean));
  return { matched, reason: matched ? logic : "secondary_logic" };
}

function scopeEligible(entry, context) {
  const activation = entry.activation || {};
  if (activation.scope === "scene") {
    if (!activation.sceneId || activation.sceneId !== context.sceneId) return { ok: false, reason: "scene_scope" };
  }
  if (activation.scope === "character") {
    const present = new Set(context.presentCharacterIds || []);
    if (!activation.characterId || !present.has(activation.characterId)) return { ok: false, reason: "character_scope" };
  }
  return { ok: true };
}

function applyGroups(candidates, { seed, turn, trace }) {
  const selected = [];
  const groups = new Map();
  for (const item of candidates) {
    const group = item.entry.activation.group?.name || "";
    if (!group) { selected.push(item); continue; }
    if (!groups.has(group)) groups.set(group, []);
    groups.get(group).push(item);
  }
  for (const [group, items] of groups) {
    if (items.some((item) => item.entry.activation.group.override)) {
      const chosen = items.find((item) => item.entry.activation.group.override);
      selected.push(chosen);
      for (const item of items) if (item !== chosen) trace.push({ entryId: item.entry.id, active: false, reason: "group_override" });
      continue;
    }
    const total = items.reduce((sum, item) => sum + Math.max(0, Number(item.entry.activation.group.weight) || 0), 0);
    let roll = hashUnit(seed, "group", group, turn) * (total || 1);
    let chosen = items[0];
    for (const item of items) {
      roll -= Math.max(0, Number(item.entry.activation.group.weight) || 0);
      if (roll <= 0) { chosen = item; break; }
    }
    selected.push(chosen);
    for (const item of items) if (item !== chosen) trace.push({ entryId: item.entry.id, active: false, reason: "group_weight" });
  }
  return selected;
}

export function evaluateWorldbook(book, context = {}) {
  const messages = normalizeMessages(context.messages || []);
  const seed = context.seed ?? "default";
  const turn = Number(context.turn) || 0;
  const entryStates = context.entryStates && typeof context.entryStates === "object" ? context.entryStates : {};
  const nextEntryStates = { ...entryStates };
  const trace = [];
  const candidates = [];
  const entries = Array.isArray(book?.entries) ? book.entries : [];

  for (const entry of entries) {
    const activation = entry.activation || {};
    const state = entryStates[entry.id] || {};
    if (!entry.enabled) { trace.push({ entryId: entry.id, active: false, reason: "disabled" }); continue; }
    if (activation.mode === "manual") { trace.push({ entryId: entry.id, active: false, reason: "manual" }); continue; }
    if (activation.mode === "vector") { trace.push({ entryId: entry.id, active: false, reason: "vector_not_configured" }); continue; }
    if ((state.cooldownUntil ?? -Infinity) > turn) { trace.push({ entryId: entry.id, active: false, reason: "cooldown" }); continue; }
    if ((state.delayUntil ?? -Infinity) > turn || (Number(activation.timing?.delay) > 0 && turn < Number(activation.timing.delay))) { trace.push({ entryId: entry.id, active: false, reason: "delay" }); continue; }
    const scope = scopeEligible(entry, context);
    if (!scope.ok) { trace.push({ entryId: entry.id, active: false, reason: scope.reason }); continue; }

    let active = false;
    let reason = "";
    if (activation.mode === "always") { active = true; reason = "always"; }
    else if (state.stickyUntil != null && state.stickyUntil >= turn) { active = true; reason = "sticky"; }
    else {
      const haystack = scanWindow(book, entry, messages).join("\n");
      const keyword = matchKeywords(entry, haystack, book || {});
      active = keyword.matched;
      reason = keyword.reason;
    }
    if (!active) { trace.push({ entryId: entry.id, active: false, reason }); continue; }
    if (activation.useProbability !== false && activation.probability < 1) {
      const roll = hashUnit(seed, "probability", entry.id, turn);
      if (roll >= activation.probability) { trace.push({ entryId: entry.id, active: false, reason: "probability" }); continue; }
    }
    candidates.push({ entry, reason });
  }

  let selected = applyGroups(candidates, { seed, turn, trace });
  const active = new Map(selected.map((item) => [item.entry.id, item]));

  const recursionDepth = Number(book?.settings?.recursionDepth ?? 2);
  const recursionSource = new Map();
  for (let depth = 1; depth <= recursionDepth; depth += 1) {
    const next = [];
    for (const item of [...active.values()]) {
      if (item.entry.activation?.recursion?.prevent) continue;
      if (recursionSource.has(item.entry.id)) continue;
      for (const entry of entries) {
        if (active.has(entry.id) || !entry.enabled || entry.activation?.mode === "manual" || entry.activation?.mode === "vector") continue;
        if (entry.activation?.recursion?.exclude) continue;
        if (Number(entry.activation?.recursion?.delayUntil || 0) > depth) continue;
        if (!scopeEligible(entry, context).ok) continue;
        const activation = entry.activation || {};
        const primary = activation.keys || [];
        if (!primary.length) continue;
        const hit = primary.some((key) => containsKey(String(item.entry.content || ""), key, activation.caseSensitive === true, activation.matchWholeWords === true));
        if (!hit) continue;
        next.push({ entry, reason: "recursion:" + depth });
        recursionSource.set(entry.id, depth);
      }
    }
    for (const item of next) {
      if (!active.has(item.entry.id)) active.set(item.entry.id, item);
    }
    if (!next.length) break;
  }

  selected = [...active.values()].sort((a, b) => (a.entry.activation.insertion.order ?? 100) - (b.entry.activation.insertion.order ?? 100));
  let budget = Number(book?.settings?.tokenBudget || 2000);
  const activeEntries = [];
  for (const item of selected) {
    const length = Math.ceil(String(item.entry.content || "").length / 2);
    if (!item.entry.activation.budget.ignore && length > budget) {
      trace.push({ entryId: item.entry.id, active: false, reason: "token_budget" });
      continue;
    }
    if (!item.entry.activation.budget.ignore) budget -= length;
    activeEntries.push(item.entry);
    trace.push({ entryId: item.entry.id, active: true, reason: item.reason });
    nextEntryStates[item.entry.id] = {
      ...(entryStates[item.entry.id] || {}),
      lastActiveTurn: turn,
      stickyUntil: item.entry.activation.timing.sticky > 0 ? turn + item.entry.activation.timing.sticky : null,
      cooldownUntil: item.entry.activation.timing.cooldown > 0 ? turn + item.entry.activation.timing.cooldown + 1 : null
    };
  }
  for (const entry of entries) {
    if (!nextEntryStates[entry.id]) nextEntryStates[entry.id] = entryStates[entry.id] || {};
  }
  return { activeEntries, nextEntryStates, trace };
}
