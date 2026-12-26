import { buildRulePack, extractStatCandidates, mergeStatDefinitions, normalizeStatDefinition } from "./stats.js";

function relationEdges(draft) {
  const list = Array.isArray(draft.relations) ? draft.relations : [];
  return list.map((item, index) => ({
    id: "relation-" + index,
    from: draft.id || draft.name,
    to: String(item || "").trim(),
    type: "unspecified",
    label: String(item || "").trim(),
    strength: 0,
    trust: 0,
    affection: 0,
    obligation: 0,
    visibility: "public",
    history: []
  })).filter((edge) => edge.to);
}

function inventoryItems(draft) {
  const names = [...(draft.inventory || []), ...(draft.equipment || []), ...(draft.possessions || [])];
  const map = new Map();
  for (const raw of names) {
    const name = String(raw || "").trim();
    if (!name) continue;
    map.set(name, (map.get(name) || 0) + 1);
  }
  return [...map.entries()].map(([name, count], index) => ({ id: "item-" + index, name, count, source: "imported" }));
}

export function sourceTextOf(draft) {
  return [
    draft.description,
    draft.setting,
    draft.effect,
    draft.summary,
    draft.appearance,
    draft.background,
    draft.narrative?.scenario,
    draft.narrative?.firstMessage
  ].filter(Boolean).join("\n\n").slice(0, 20000);
}

export function createCore(draft) {
  return {
    identity: {
      id: draft.id,
      kind: draft.kind,
      name: draft.name,
      aliases: draft.aliases || [],
      triggers: draft.triggers || [],
      role: draft.role || "",
      age: draft.age ?? null,
      visualAge: draft.visualAge ?? null,
      gender: draft.gender ?? null,
      pronouns: draft.pronouns ?? null,
      tags: draft.tags || [],
      description: draft.description || draft.setting || draft.effect || "",
      source: draft.source || {},
      assets: {
        portrait: draft.portraitAssetId || null,
        icon: draft.iconAssetId || null
      }
    },
    health: {
      model: "none",
      current: null,
      max: null,
      parts: {},
      conditions: []
    },
    money: {
      primary: "",
      amounts: {}
    },
    mood: {
      mood: "",
      valence: 0,
      arousal: 0,
      stability: 50
    },
    relationships: relationEdges(draft),
    locationId: null,
    factionIds: [],
    inventory: inventoryItems(draft),
    assets: {
      portrait: draft.portraitAssetId || null,
      icon: draft.iconAssetId || null
    }
  };
}

export function createAddon(draft, { genre = "unknown", existingStats = [], values = {} } = {}) {
  const candidates = extractStatCandidates(sourceTextOf(draft));
  const stats = mergeStatDefinitions(
    existingStats.map(normalizeStatDefinition),
    candidates
  );
  const pack = buildRulePack(stats, {
    id: "addon." + (draft.id || "card"),
    genre,
    source: draft.source || {}
  });
  const mergedValues = {};
  for (const stat of pack.stats) {
    mergedValues[stat.id] = values[stat.id] !== undefined ? values[stat.id] : stat.default;
  }
  return { pack, values: mergedValues };
}

export function convertDraft(draft, options = {}) {
  const core = createCore(draft);
  const addon = createAddon(draft, options);
  return {
    id: draft.id,
    kind: draft.kind,
    core,
    addon,
    source: draft.source || {},
    warnings: draft.warnings || [],
    missing: draft.missing || []
  };
}

export function validateConvertedCard(card) {
  const errors = [];
  if (!card || !card.id) errors.push("card id is required");
  if (!card?.core?.identity?.name) errors.push("core identity name is required");
  if (!card?.addon?.pack) errors.push("addon pack is required");
  if ((card?.addon?.pack?.stats || []).length > 20) errors.push("too many addon stats");
  return { ok: errors.length === 0, errors };
}
