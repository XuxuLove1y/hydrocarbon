export const WORLDBOOK_SCHEMA_VERSION = "vmodel.worldbook/1";

export const ACTIVATION_MODES = ["always", "keyword", "vector", "manual"];
export const SCOPES = ["global", "character", "scene"];
export const LOGICS = ["primary", "and_any", "and_all", "not_any", "not_all"];
export const POSITIONS = ["before_char", "after_char", "at_depth", "system", "user", "assistant"];

const numberOr = (value, fallback = 0) => {
  const num = Number(value);
  return Number.isFinite(num) ? num : fallback;
};

const strings = (value) => Array.isArray(value) ? value.map((item) => String(item || "").trim()).filter(Boolean) : [];

export function normalizeWorldbookEntry(input = {}, { bookScope = "global" } = {}) {
  const activation = input.activation && typeof input.activation === "object" ? input.activation : {};
  const keys = strings(activation.keys || input.key || input.keys);
  const secondaryKeys = strings(activation.secondaryKeys || input.keysecondary || input.secondaryKeys);
  let mode = String(activation.mode || input.mode || "").trim();
  if (!ACTIVATION_MODES.includes(mode)) mode = keys.length ? "keyword" : "manual";
  let scope = String(activation.scope || input.scope || bookScope || "global").trim();
  if (!SCOPES.includes(scope)) scope = "global";
  let logic = String(activation.logic || input.selectiveLogic || "primary").trim();
  if (!LOGICS.includes(logic)) logic = secondaryKeys.length ? "and_any" : "primary";
  if (!secondaryKeys.length) logic = "primary";
  const probabilityRaw = activation.probability ?? input.probability;
  let probability = probabilityRaw == null ? 1 : Number(probabilityRaw);
  if (!Number.isFinite(probability)) probability = 1;
  if (probability > 1) probability /= 100;
  probability = Math.max(0, Math.min(1, probability));
  const insertion = activation.insertion && typeof activation.insertion === "object" ? activation.insertion : {};
  const recursion = activation.recursion && typeof activation.recursion === "object" ? activation.recursion : {};
  const group = activation.group && typeof activation.group === "object" ? activation.group : {};
  const timing = activation.timing && typeof activation.timing === "object" ? activation.timing : {};
  const budget = activation.budget && typeof activation.budget === "object" ? activation.budget : {};
  const knowledge = input.knowledge && typeof input.knowledge === "object" ? input.knowledge : {};
  return {
    id: String(input.id || input.uid || "entry-" + Math.random().toString(36).slice(2, 8)),
    title: String(input.title || input.comment || keys[0] || "未命名条目").trim(),
    content: String(input.content || "").trim(),
    enabled: input.enabled !== false && input.disable !== true,
    activation: {
      mode,
      scope,
      characterId: String(activation.characterId || input.characterId || "").trim(),
      sceneId: String(activation.sceneId || input.sceneId || "").trim(),
      keys,
      secondaryKeys,
      logic,
      scanDepth: activation.scanDepth != null ? numberOr(activation.scanDepth, 0) : (input.scanDepth != null ? numberOr(input.scanDepth, 0) : null),
      caseSensitive: activation.caseSensitive === true || input.caseSensitive === true,
      matchWholeWords: activation.matchWholeWords === true || input.matchWholeWords === true,
      probability,
      useProbability: activation.useProbability !== false && input.useProbability !== false,
      recursion: {
        prevent: recursion.prevent === true || input.preventRecursion === true,
        exclude: recursion.exclude === true || input.excludeRecursion === true,
        delayUntil: numberOr(recursion.delayUntil ?? input.delayUntilRecursion, 0)
      },
      group: {
        name: String(group.name || input.group || "").trim(),
        weight: numberOr(group.weight ?? input.groupWeight, 100),
        override: group.override === true || input.groupOverride === true
      },
      timing: {
        sticky: numberOr(timing.sticky ?? input.sticky, 0),
        cooldown: numberOr(timing.cooldown ?? input.cooldown, 0),
        delay: numberOr(timing.delay ?? input.delay, 0)
      },
      insertion: {
        position: String(insertion.position || input.position || "before_char").trim(),
        depth: numberOr(insertion.depth ?? input.depth, 0),
        role: String(insertion.role || input.role || "system").trim(),
        order: numberOr(insertion.order ?? input.order, 100)
      },
      budget: {
        ignore: budget.ignore === true || input.ignoreBudget === true
      }
    },
    knowledge: {
      mode: ["context", "public", "private"].includes(knowledge.mode) ? knowledge.mode : "context",
      factIds: strings(knowledge.factIds)
    },
    source: input.source && typeof input.source === "object" ? input.source : {},
    raw: input.raw && typeof input.raw === "object" ? input.raw : null
  };
}

export function normalizeWorldbookBook(input = {}, { id, name } = {}) {
  const settings = input.settings && typeof input.settings === "object" ? input.settings : {};
  const entries = Array.isArray(input.entries) ? input.entries : [];
  return {
    schemaVersion: WORLDBOOK_SCHEMA_VERSION,
    id: String(id || input.id || "worldbook-" + Math.random().toString(36).slice(2, 8)),
    name: String(name || input.name || "Worldbook").trim(),
    description: String(input.description || "").trim(),
    scope: SCOPES.includes(input.scope) ? input.scope : "global",
    settings: {
      scanDepth: numberOr(settings.scanDepth ?? input.scanDepth, 2),
      recursionDepth: numberOr(settings.recursionDepth ?? input.recursionDepth, 2),
      tokenBudget: numberOr(settings.tokenBudget ?? input.tokenBudget, 2000),
      caseSensitive: settings.caseSensitive === true,
      matchWholeWords: settings.matchWholeWords === true
    },
    entries: entries.map((entry) => normalizeWorldbookEntry(entry, { bookScope: input.scope || "global" })),
    source: input.source && typeof input.source === "object" ? input.source : {},
    createdAt: input.createdAt || "",
    updatedAt: input.updatedAt || ""
  };
}

export function validateWorldbookBook(book) {
  const errors = [];
  if (!book || book.schemaVersion !== WORLDBOOK_SCHEMA_VERSION) errors.push("invalid schemaVersion");
  if (!book?.id) errors.push("id is required");
  if (!book?.name) errors.push("name is required");
  if (!Array.isArray(book?.entries)) errors.push("entries must be an array");
  for (const entry of book?.entries || []) {
    if (!entry.id) errors.push("entry id is required");
    if (!entry.title) errors.push("entry title is required");
    if (!ACTIVATION_MODES.includes(entry.activation?.mode)) errors.push("invalid activation mode: " + entry.id);
    if (!LOGICS.includes(entry.activation?.logic)) errors.push("invalid activation logic: " + entry.id);
  }
  return { ok: errors.length === 0, errors };
}
