import { normalizeWorldbookBook, normalizeWorldbookEntry } from "./schema.js";

const LOGIC_MAP = { 0: "and_any", 1: "not_all", 2: "not_any", 3: "and_all" };
const POSITION_MAP = { 0: "before_char", 1: "after_char", 2: "before_an", 3: "after_an", 4: "at_depth" };

function mapPosition(value) {
  if (value == null || value === "") return "before_char";
  return POSITION_MAP[Number(value)] || String(value);
}

function mapLogic(entry, secondaryKeys) {
  if (!secondaryKeys.length) return "primary";
  if (entry.selective === false) return "primary";
  const raw = Number(entry.selectiveLogic);
  if (Number.isFinite(raw) && LOGIC_MAP[raw]) return LOGIC_MAP[raw];
  return "and_any";
}

function mapMode(entry, keys) {
  if (entry.constant === true) return "always";
  if (entry.vectorized === true) return "vector";
  if (keys.length) return "keyword";
  return "manual";
}

export function sourceEntryToWorldbookEntry(entry, index = 0, { bookScope = "global" } = {}) {
  if (!entry || typeof entry !== "object") return null;
  const keys = (Array.isArray(entry.key) ? entry.key : Array.isArray(entry.keys) ? entry.keys : []).map(String).filter(Boolean);
  const secondaryKeys = (Array.isArray(entry.keysecondary) ? entry.keysecondary : Array.isArray(entry.secondaryKeys) ? entry.secondaryKeys : []).map(String).filter(Boolean);
  const content = String(entry.content || "").trim();
  if (!content) return null;
  const probabilityRaw = entry.probability;
  let probability = probabilityRaw == null ? 1 : Number(probabilityRaw);
  if (!Number.isFinite(probability)) probability = 1;
  if (probability > 1) probability /= 100;
  return normalizeWorldbookEntry({
    id: String(entry.uid ?? entry.id ?? index),
    title: String(entry.comment || entry.title || keys[0] || "未命名条目").trim(),
    content,
    enabled: entry.disable !== true,
    activation: {
      mode: mapMode(entry, keys),
      scope: entry.scope || bookScope,
      keys,
      secondaryKeys,
      logic: mapLogic(entry, secondaryKeys),
      scanDepth: entry.scanDepth != null ? Number(entry.scanDepth) : null,
      caseSensitive: entry.caseSensitive === true,
      matchWholeWords: entry.matchWholeWords === true,
      probability,
      useProbability: entry.useProbability !== false,
      recursion: {
        prevent: entry.preventRecursion === true,
        exclude: entry.excludeRecursion === true,
        delayUntil: Number(entry.delayUntilRecursion) || 0
      },
      group: {
        name: String(entry.group || "").trim(),
        weight: Number(entry.groupWeight) || 100,
        override: entry.groupOverride === true
      },
      timing: {
        sticky: Number(entry.sticky) || 0,
        cooldown: Number(entry.cooldown) || 0,
        delay: Number(entry.delay) || 0
      },
      insertion: {
        position: mapPosition(entry.position),
        depth: Number(entry.depth) || 0,
        role: String(entry.role || "system"),
        order: Number(entry.order) || 0
      },
      budget: { ignore: entry.ignoreBudget === true }
    },
    source: { provider: "st-worldbook", entryId: String(entry.uid ?? entry.id ?? index) },
    raw: entry
  }, { bookScope });
}

export function parseStWorldbookBook(data, { id = "", name = "", settings = {} } = {}) {
  const source = Array.isArray(data) ? data : data && typeof data === "object" ? Object.values(data.entries || data) : [];
  const bookSettings = {
    ...(data && typeof data.settings === "object" ? data.settings : {}),
    ...settings
  };
  const entries = source.map((entry, index) => sourceEntryToWorldbookEntry(entry, index, { bookScope: "global" })).filter(Boolean);
  return normalizeWorldbookBook({
    id: id || "st-worldbook-" + Math.random().toString(36).slice(2, 8),
    name: name || "ST Worldbook",
    settings: {
      scanDepth: bookSettings.scanDepth ?? bookSettings.world_info_depth ?? data?.scanDepth ?? 2,
      recursionDepth: bookSettings.recursionDepth ?? data?.recursionDepth ?? 2,
      tokenBudget: bookSettings.tokenBudget ?? data?.tokenBudget ?? 2000
    },
    entries,
    source: { provider: "st-worldbook" }
  });
}
