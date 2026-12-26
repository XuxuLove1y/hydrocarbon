export const UNKNOWN = "unknown";

export const KINDS = [
  "character",
  "world",
  "location",
  "faction",
  "item",
  "weapon",
  "ability",
  "event",
  "relation",
  "lore"
];

export const REQUIRED_FIELDS = {
  character: ["name", "description"],
  world: ["name", "setting"],
  location: ["name", "description"],
  faction: ["name", "description"],
  item: ["name", "description"],
  weapon: ["name", "description"],
  ability: ["name", "effect"],
  event: ["name", "description"],
  relation: ["from", "to", "type"],
  lore: ["name", "description"]
};

export const TEXT_FIELDS = {
  character: ["name", "role", "age", "visualAge", "gender", "pronouns", "species", "affiliation", "occupation", "summary", "description", "appearance", "personality", "background", "motivation", "goals", "fears", "desires", "secrets", "voice", "mannerisms", "values", "conflicts", "limitations", "likes", "dislikes", "location", "health", "sanity", "satiety"],
  world: ["name", "summary", "description", "setting", "rules", "geography", "history", "cultures", "politics", "economy", "technology", "magic", "religion", "languages", "themes", "tone", "conflicts"],
  location: ["name", "type", "description", "parent", "controlledBy", "region", "population", "climate", "government", "economy", "history", "dangers"],
  faction: ["name", "type", "description", "goals", "ideology", "resources", "territory", "history", "leader"],
  item: ["name", "category", "rarity", "description", "manufacturer", "condition", "history", "requirements"],
  weapon: ["name", "category", "description", "manufacturer", "condition", "ammo"],
  ability: ["name", "type", "source", "description", "effect", "range", "duration", "limitations", "requirements"],
  event: ["name", "description", "triggers", "conditions", "deadline", "location", "causes", "stakes", "outcomes"],
  relation: ["from", "to", "type", "description", "visibility", "history"],
  lore: ["name", "category", "description"]
};

export const NARRATIVE_FIELDS = {
  character: ["firstMessage", "exampleDialogue", "systemPrompt", "postHistoryInstructions", "creatorNotes", "scenario"]
};

export const ARRAY_FIELDS = {
  character: ["aliases", "triggers", "tags", "abilities", "equipment", "relations", "knowledge", "inventory", "possessions", "conditions"],
  world: ["factions", "locations", "timeline", "species", "events"],
  location: ["tags", "exits", "features", "resources", "factions"],
  faction: ["aliases", "tags", "relations", "members", "allies", "enemies"],
  item: ["tags", "effects"],
  weapon: ["tags", "properties", "attachments"],
  ability: ["tags"],
  event: ["participants"],
  relation: ["tags"],
  lore: ["tags"]
};

const NUMERIC_FIELDS = new Set(["damage", "range", "cost", "cooldown", "weight", "price", "strength", "trust", "obligation"]);

export function emptyTemplate(kind) {
  const base = {
    id: "",
    kind,
    name: "",
    source: {},
    warnings: [],
    ruleTexts: []
  };
  for (const key of TEXT_FIELDS[kind] || []) {
    if (key !== "name") base[key] = "";
  }
  for (const key of ARRAY_FIELDS[kind] || []) base[key] = [];
  if (kind === "character") {
    base.state = {};
    base.portraitAssetId = null;
    base.narrative = {};
  }
  if (kind === "item" || kind === "weapon") base.iconAssetId = null;
  if (kind === "weapon") {
    base.damage = null;
    base.range = null;
    base.ammo = "";
  }
  if (kind === "ability") {
    base.cost = null;
    base.cooldown = null;
  }
  if (kind === "event") {
    base.conditions = "";
    base.location = "";
  }
  return base;
}

export function slugId(value, prefix = "entity") {
  const base = String(value || "").toLowerCase().replace(/[^a-z0-9_-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 48);
  return base || prefix + "-" + Math.random().toString(36).slice(2, 8);
}

export function createDraft(kind, fields = {}, source = {}, extra = {}) {
  if (!KINDS.includes(kind)) throw new Error("unknown kind: " + kind);
  const draft = { ...emptyTemplate(kind), ...fields, kind };
  draft.id = fields.id || slugId(fields.name, kind);
  draft.name = String(fields.name || "").trim();
  draft.source = source;
  draft.warnings = Array.isArray(extra.warnings) ? extra.warnings : [];
  draft.confidence = Number.isFinite(extra.confidence) ? extra.confidence : 0.5;
  draft.missing = missingFields(draft);
  return draft;
}

export function isBlank(value) {
  if (value == null) return true;
  if (typeof value === "string") return !value.trim();
  if (Array.isArray(value)) return value.length === 0;
  if (typeof value === "object") return Object.keys(value).length === 0;
  return false;
}

export function missingFields(draft) {
  return (REQUIRED_FIELDS[draft.kind] || []).filter((key) => isBlank(draft[key]));
}

export function validateDraft(draft) {
  const errors = [];
  if (!draft || !KINDS.includes(draft.kind)) errors.push("invalid kind");
  if (!draft?.id) errors.push("id is required");
  if (!draft?.name) errors.push("name is required");
  for (const key of missingFields(draft || {})) errors.push("missing field: " + key);
  const textFields = new Set(TEXT_FIELDS[draft?.kind] || []);
  for (const key of Object.keys(draft || {})) {
    if (NUMERIC_FIELDS.has(key) && !textFields.has(key) && draft[key] != null && typeof draft[key] !== "number") {
      errors.push("numeric field must be a number or null: " + key);
    }
  }
  return { ok: errors.length === 0, errors };
}

export function completeness(draft) {
  const fields = [...(TEXT_FIELDS[draft.kind] || []), ...(ARRAY_FIELDS[draft.kind] || [])];
  if (!fields.length) return 0;
  const filled = fields.filter((key) => !isBlank(draft[key])).length;
  return Math.round((filled / fields.length) * 100);
}
