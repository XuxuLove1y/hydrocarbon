// Visual-mode asset catalog. All art is optional; missing art must fall back to CSS.
import { locationsShareScene } from "/packages/framework/src/location.js";
import { normalizeVisualStyle, resolveVisualAssetStyle } from "./visual-style.js";
import { itemMatchScore, resolveItemIcon } from "./item-icon-match.js";
import { sceneMatchText, sceneScore, sceneSemanticScore, sceneConcretePriority, chooseSceneAsset } from "./scene-choice.js";

const EMPTY = { characters: [], packs: [] };
let cached = null;

function text(value) {
  return String(value ?? "").trim();
}

function haystack(value) {
  return text(value).toLowerCase();
}

function assetImage(asset) {
  return text(asset?.url || asset?.file || asset?.src);
}

export async function loadVisualCatalog({ force = false } = {}) {
  if (cached && !force) return cached;
  try {
    const [charactersResponse, packsResponse, itemIconsResponse] = await Promise.all([
      fetch("/api/character-assets"),
      fetch("/api/visual-assets"),
      fetch("/apps/web/assets/item-icons/manifest.json")
    ]);
    const characters = charactersResponse.ok ? await charactersResponse.json() : {};
    const packs = packsResponse.ok ? await packsResponse.json() : {};
    const itemIcons = itemIconsResponse.ok ? await itemIconsResponse.json() : {};
    cached = {
      characters: Array.isArray(characters.assets) ? characters.assets : [],
      packs: Array.isArray(packs.packs) ? packs.packs : [],
      itemIcons: Array.isArray(itemIcons.items) ? itemIcons.items : []
    };
  } catch (_) {
    cached = { ...EMPTY };
  }
  return cached;
}

function actorVisualText(actor, world) {
  const injuries = (Array.isArray(world?.injuries) ? world.injuries : [])
    .filter((injury) => injury.actorId === actor?.id)
    .map((injury) => [injury.name, injury.kind, injury.bodyPart, injury.status, injury.notes].filter(Boolean).join(" "));
  const flags = Object.entries(actor?.flags || {}).filter(([, value]) => value !== false && value != null).map(([key, value]) => `${key} ${value}`);
  return [
    ...Object.values(actor?.descriptors || {}),
    ...(Array.isArray(actor?.conditions) ? actor.conditions : []),
    ...(Array.isArray(actor?.tags) ? actor.tags : []),
    ...flags,
    ...injuries
  ].join(" ").toLowerCase();
}

function variantScore(variant, actorText) {
  const fields = [variant.label, variant.expression, variant.pose, variant.outfit, variant.state, variant.situation, variant.time, variant.weather]
    .map(text).filter(Boolean);
  let score = 0;
  for (const field of fields) {
    if (field.length >= 2 && actorText.includes(field.toLowerCase())) score += 3;
  }
  return score;
}

export function resolveActorVisual(catalog, actor, world = null, { bundleId = "" } = {}) {
  if (!actor) return null;
  const list = Array.isArray(catalog?.characters) ? catalog.characters : [];
  const actorKeys = [actor.id, actor.name, ...(Array.isArray(actor.aliases) ? actor.aliases : [])].map(text).filter(Boolean).map((value) => value.toLowerCase());
  // 角色 id / 名字 / 别名 与素材 id / 名字 / 别名 双向精确匹配（不再只看 actor.name）。
  const candidates = list.filter((item) => {
    const keys = [item?.id, item?.name, ...(Array.isArray(item?.aliases) ? item.aliases : [])].map(text).filter(Boolean).map((value) => value.toLowerCase());
    return keys.some((key) => actorKeys.includes(key));
  });
  // 当前书库素材优先；当前书库没有该角色素材时再回退全量（base/其他包里的玩家素材仍可用）。
  const scope = text(bundleId);
  const scoped = scope ? candidates.filter((item) => !text(item?.bundleId) || text(item?.bundleId) === scope) : candidates;
  // 立绘位只认 visual.base：头像（visual.avatar）不能拿来硬充全身/腰上立绘；没有 base 就交给剪影兜底。
  const exact = scoped.find((item) => assetImage(item?.visual?.base)) || candidates.find((item) => assetImage(item?.visual?.base)) || null;
  if (!exact) return null;
  const visual = exact.visual || {};
  const baseImage = assetImage(visual.base);
  if (!baseImage) return null;
  const actorText = actorVisualText(actor, world);
  const variants = (Array.isArray(visual.variants) ? visual.variants : [])
    .filter((variant) => text(variant?.target) !== "avatar" && assetImage(variant))
    .map((variant) => ({ variant, score: variantScore(variant, actorText) }))
    .filter((entry) => entry.score > 0)
    .sort((a, b) => b.score - a.score);
  const chosen = variants[0]?.variant || null;
  return {
    image: chosen ? assetImage(chosen) : baseImage,
    name: text(actor.name || exact.name),
    assetId: exact.id,
    kind: "character",
    variant: chosen ? text(chosen.label || chosen.id) : "",
    transparent: visual.base?.transparent === true,
    stage: exact.visual?.stage || null
  };
}

export function resolveStageActors(catalog, world, currentActor, { limit = 3, preferredId = "" } = {}) {
  if (!currentActor) return [];
  const actors = Array.isArray(world?.actors) ? world.actors : [];
  const current = actors.find((item) => item.id === currentActor.id) || currentActor;
  const currentLocation = current.location || "";
  const partners = actors.filter((item) => {
    if (!item || item.id === current.id) return false;
    if (["dead", "exited", "retired"].includes(item.lifecycleState)) return false;
    if (!currentLocation || !item.location) return false;
    return locationsShareScene(currentLocation, item.location);
  });
  const preferred = preferredId ? partners.find((item) => item.id === preferredId) : null;
  const ordered = preferred ? [preferred, ...partners.filter((item) => item.id !== preferred.id)] : partners;
  const selected = [...ordered.slice(0, Math.max(0, limit - 1)), current];
  return selected.map((item) => ({ actor: item, current: item.id === current.id }));
}

export function resolveItemVisual(catalog, itemName = "", description = "", { bundleId = "" } = {}) {
  const target = text(itemName);
  const packs = Array.isArray(catalog?.packs) ? catalog.packs : [];
  const scope = text(bundleId);
  let best = null;
  for (const pack of packs) {
    // 当前书库素材优先；当前书库没有匹配时仍可用 base/其他包素材（不能用作用域把玩家素材挡掉）。
    const scoped = !scope || !text(pack?.bundleId) || text(pack.bundleId) === scope;
    for (const asset of Array.isArray(pack.assets) ? pack.assets : []) {
      const role = text(asset.role).toLowerCase();
      const kind = text(asset.entityKind).toLowerCase();
      const isItemAsset = ["item", "weapon", "ability"].includes(kind) || ["icon", "item", "weapon", "ability"].includes(role);
      if (!isItemAsset) continue;
      const image = assetImage(asset);
      if (!image) continue;
      const score = itemMatchScore(asset, target);
      if (score <= 0) continue;
      const rank = (scoped ? 100 : 0) + score;
      if (!best || rank > best.rank) best = { image, rank, score, source: "custom", asset };
    }
  }
  if (best) return { image: best.image, source: best.source, name: target, assetId: best.asset?.id || "", description: text(best.asset?.description || best.asset?.note || "") };

  const icons = Array.isArray(catalog?.itemIcons) ? catalog.itemIcons : [];
  const match = resolveItemIcon(icons, target, description);
  if (match?.icon) {
    const icon = match.icon;
    const image = `/apps/web/assets/item-icons/${encodeURIComponent(icon.file)}`;
    if (!match.fallback) {
      return { image, source: "fallback", name: target, assetId: icon.file, description: text(icon.description) };
    }
    return { image, source: "fallback", fallback: true, needsArt: true, name: target, assetId: icon.file, description: text(icon.description) };
  }
  return {
    image: "/apps/web/assets/game-hud-v2/hud_slices/game_hud_cards_v2/world_item_fallback.svg",
    source: "fallback",
    fallback: true,
    needsArt: true,
    name: target,
    assetId: "generic",
    description: ""
  };
}

function sceneTimeContext(time, timeOfDay = "") {
  const explicit = text(timeOfDay).toLowerCase();
  if (explicit) return { keywords: [explicit], isNight: /夜|黑|晚/.test(explicit) };
  const value = Number(time);
  if (!Number.isFinite(value)) return { keywords: [], isNight: false };
  const minutes = ((value % 1440) + 1440) % 1440;
  const hour = minutes / 60;
  if (hour < 5 || hour >= 19) return { keywords: ["黑夜", "夜晚", "夜间"], isNight: true };
  if (hour < 7) return { keywords: ["清晨", "早晨"], isNight: false };
  if (hour < 17) return { keywords: ["白天", "日间"], isNight: false };
  return { keywords: ["黄昏", "傍晚"], isNight: false };
}

function sceneVariantScore(candidate, context) {
  const fields = [candidate?.label, candidate?.time, candidate?.weather, candidate?.situation].map(text).filter(Boolean).join(" ").toLowerCase();
  let score = 0;
  for (const keyword of context.period.keywords || []) {
    if (keyword && fields.includes(keyword)) score += 6;
  }
  for (const keyword of context.weather || []) {
    if (keyword && fields.includes(keyword)) score += 4;
  }
  return score;
}

function sceneAssetCandidate(asset, context) {
  const role = text(asset.role).toLowerCase();
  const variationTarget = text(asset.variation?.target).toLowerCase();
  const candidates = [];
  const baseImage = assetImage(asset);
  if (baseImage) {
    candidates.push({
      image: baseImage, variantId: "", label: asset.label, time: asset.time || asset.variation?.time || "",
      weather: asset.variation?.weather || asset.weather || "", situation: asset.variation?.situation || asset.situation || ""
    });
  }
  for (const variant of Array.isArray(asset.variants) ? asset.variants : []) {
    const target = text(variant?.target).toLowerCase();
    const relevant = ["background", "scene", "map"].includes(role)
      || variationTarget === "scene"
      || target === "scene";
    if (!relevant) continue;
    if (target && target !== "scene" && !["background", "scene", "map"].includes(role)) continue;
    const image = assetImage(variant);
    if (!image) continue;
    candidates.push({
      image, variantId: text(variant.id), label: variant.label, time: variant.time || "",
      weather: variant.weather || "", situation: variant.situation || ""
    });
  }
  if (!candidates.length) return null;
  const ranked = candidates.map((candidate) => ({ candidate, score: sceneVariantScore(candidate, context) })).sort((a, b) => b.score - a.score);
  return ranked[0]?.candidate || candidates[0];
}

export function resolveSceneVisual(catalog, { sceneName = "", location = "", title = "", description = "", time = null, timeOfDay = "", style = "", sceneStyle = "" } = {}) {
  const allPacks = Array.isArray(catalog?.packs) ? catalog.packs : [];
  // 具体场景优先：默认包与自定义包一起参与匹配；自定义/具体素材优先，默认包不再独占。
  const packs = allPacks;
  const requestedStyle = normalizeVisualStyle(style || sceneStyle);
  const assets = [];
  for (const pack of packs) {
    for (const asset of Array.isArray(pack.assets) ? pack.assets : []) {
      const role = text(asset.role).toLowerCase();
      const variationTarget = text(asset.variation?.target).toLowerCase();
      const hasSceneVariant = (Array.isArray(asset.variants) ? asset.variants : []).some((variant) => text(variant?.target).toLowerCase() === "scene");
      if (!["background", "scene", "map", "image"].includes(role) && variationTarget !== "scene" && !hasSceneVariant) continue;
      const image = assetImage(asset);
      if (!image) continue;
      if (asset.enabled === false && asset.fallback !== true) continue;
      const assetStyle = resolveVisualAssetStyle(asset, pack);
      if (requestedStyle && assetStyle && assetStyle !== requestedStyle) continue;
      assets.push({ ...asset, image, visualStyle: assetStyle, packId: text(pack.id), packDefault: pack.isDefault === true });
    }
  }
  if (!assets.length) return null;
  const context = { sceneName, location, title, description, period: sceneTimeContext(time, timeOfDay), weather: ["雨", "雪", "雾", "风", "阴", "晴"].filter((item) => `${sceneName} ${location} ${title}`.includes(item)) };
  const ranked = assets.map((asset) => {
    const candidate = sceneAssetCandidate(asset, context);
    const lexical = sceneScore(asset, context);
    const semantic = sceneSemanticScore(asset, context);
    const matchScore = lexical + semantic;
    const variant = candidate ? 1 : 0;
    const custom = asset.packDefault === false ? 2 : 0;
    return {
      asset, candidate,
      matchScore,
      matchTotal: matchScore + variant + (matchScore > 0 ? custom : 0),
      concretePriority: sceneConcretePriority(asset, context),
      fallback: asset.fallback === true
    };
  }).filter((item) => item.candidate);
  const best = chooseSceneAsset(ranked);
  if (!best) return null;
  const chosen = best.asset;
  return {
    image: best.candidate.image,
    assetId: chosen.id,
    variantId: best.candidate.variantId,
    score: best.matchTotal ?? best.matchScore ?? 0,
    style: chosen.visualStyle || "",
    packId: chosen.packId || "",
    fallback: best.fallback === true,
    concreteFallback: best.concreteFallback === true,
    matched: (best.matchScore || 0) > 0
  };
}

export function fallbackVisualLabel(actor, location) {
  const name = text(actor?.name || "角色");
  const initial = [...name][0] || "?";
  return { initial, name, location: text(location) };
}
