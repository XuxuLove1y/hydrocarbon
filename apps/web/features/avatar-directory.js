// 角色头像查找：把“角色名/角色 id”映射到 显式头像 → 自动裁剪头像 → 通用剪影头像（Seedream 通用立绘截取）。
// 供终端联系人、开局/设置角色选择器、人物图鉴、素材列表等身份槽位共用；同一角色全站同一张图。
import { characterAvatar, silhouetteAvatarFor } from "../../../packages/assets/src/character-asset.js";
import { stageFallbackAvatar } from "./stage-fallback.js";
import { isGenericNpcName } from "../../../packages/framework/src/character-identity.js";

const text = (value) => String(value ?? "").trim();

function characterAssets(catalog) {
  const list = [];
  const seen = new Set();
  const push = (asset) => {
    if (!asset || typeof asset !== "object") return;
    const key = asset.id || asset.entityName || asset.name;
    if (key && seen.has(key)) return;
    if (key) seen.add(key);
    list.push(asset);
  };
  for (const asset of Array.isArray(catalog?.characters) ? catalog.characters : []) push(asset);
  for (const pack of Array.isArray(catalog?.packs) ? catalog.packs : []) {
    const packIsCharacter = text(pack?.category) === "character";
    for (const asset of Array.isArray(pack?.assets) ? pack.assets : []) {
      if (packIsCharacter || asset?.visual?.avatar?.file || ["character", "actor"].includes(text(asset?.entityKind)) || ["character", "portrait", "avatar"].includes(text(asset?.role))) push(asset);
    }
  }
  return list;
}

function identityMatches(asset, id, name, aliases = []) {
  const aliasList = (Array.isArray(aliases) ? aliases : []).map(text).filter(Boolean);
  const ids = [asset?.id, asset?.entityName, asset?.source?.sourceId, ...(Array.isArray(asset?.aliases) ? asset.aliases : [])].map(text).filter(Boolean);
  const names = [asset?.name, asset?.entityName, asset?.label, ...(Array.isArray(asset?.aliases) ? asset.aliases : [])].map(text).filter(Boolean);
  return { ids, names, id, name, aliases: aliasList };
}

function scopedCharacterAssets(catalog, bundleId = "") {
  const all = characterAssets(catalog);
  const scope = text(bundleId);
  if (!scope) return all;
  // 优先当前书库的素材；没有书库素材时才回退全局素材，避免不同书库同名角色串图。
  const scoped = all.filter((asset) => !text(asset?.bundleId) || text(asset.bundleId) === scope);
  return scoped.length ? scoped : all;
}

function findCharacterAsset(assets, id, name, aliases = []) {
  const wanted = [id, name, ...(Array.isArray(aliases) ? aliases : [])].map(text).filter(Boolean);
  const wantedLower = wanted.map((value) => value.toLowerCase());
  let match = null;
  if (id) {
    const idLower = text(id).toLowerCase();
    match = assets.find((asset) => {
      const m = identityMatches(asset, id, name, aliases);
      return m.ids.some((value) => value.toLowerCase() === idLower);
    }) || null;
  }
  if (!match && wanted.length) {
    match = assets.find((asset) => {
      const m = identityMatches(asset, id, name, aliases);
      return m.names.some((value) => wantedLower.includes(value.toLowerCase()));
    }) || null;
  }
  return match;
}

// 书库作用域优先，但不是“一刀切”：当前书库找不到时再回退全量素材，
// 否则玩家放在 base/其他包里的角色素材会被当前书库任意一条素材挡掉（和“玩家素材最高优先级”冲突）。
function findCharacterAssetScoped(catalog, bundleId, id, name, aliases = []) {
  const all = characterAssets(catalog);
  const scoped = scopedCharacterAssets(catalog, bundleId);
  const hit = findCharacterAsset(scoped, id, name, aliases);
  if (hit) return hit;
  return scoped.length === all.length ? null : findCharacterAsset(all, id, name, aliases);
}

// 通用剪影头像：把 Seedream 通用立绘的头部/肩部截取当头像用；按年龄/性别槽位选择，
// 资料不足时沿用立绘同一套稳定兜底；旧纸面剪影仅作为 fallbackFile 记录/极端降级，不再作为游戏内首选。
export function genericAvatarFor(identity = {}) {
  const id = text(identity.id || identity.characterId);
  const name = text(identity.name);
  const stage = stageFallbackAvatar(identity);
  const legacy = silhouetteAvatarFor(name || id, name);
  return {
    type: "silhouette",
    generic: true,
    file: stage.file,
    fallbackFile: legacy.file,
    variant: stage.variant,
    slot: stage.slot,
    age: stage.age,
    gender: stage.gender,
    label: stage.label,
    alt: name || legacy.alt || ""
  };
}

// 素材卡/人物包用：有显式头像文件用文件，否则回退到通用剪影头像。
export function resolveAssetAvatar(asset = {}) {
  const file = text(asset?.visual?.avatar?.file);
  if (file) return { type: "image", file, alt: text(asset?.name) || "" };
  const fallback = characterAvatar(asset);
  if (fallback.type === "image" && text(fallback.file)) return { ...fallback, alt: text(asset?.name) || "" };
  return { ...genericAvatarFor(asset), alt: text(asset?.name) || "" };
}

export function resolveAvatarFromCatalog(catalog, identity = {}, { bundleId = "" } = {}) {
  const id = text(identity.id || identity.characterId);
  const name = text(identity.name);
  const aliases = Array.isArray(identity.aliases) ? identity.aliases : [];
  // 玩家提供的角色素材最高优先级（功能型 NPC 也适用）：精确匹配到素材就用它；没有素材才退回通用剪影。
  // 注意：仍按 id/名字/别名精确匹配，不会因为“同近名角色图”误配给普通路人。
  const match = findCharacterAssetScoped(catalog, bundleId, id, name, aliases);
  if (match) {
    const avatar = characterAvatar(match);
    if (avatar.type === "image" && text(avatar.file)) {
      return { ...avatar, alt: text(identity.name) || avatar.alt || text(match.name) || text(match.entityName) };
    }
    // 素材没有显式头像：用通用剪影（合并素材与身份资料，便于按年龄/性别选槽位）。
    return { ...genericAvatarFor({ ...match, ...identity, id: match.id || id, name: name || match.name || match.entityName }), alt: name || text(match.name) || text(match.entityName) };
  }
  return genericAvatarFor({ ...identity, id: id || identity.characterId, name });
}

// 人物图鉴用：同时返回头像与完整立绘（character asset 的 visual.base）。
// 没有上传立绘时 portrait.type = "none"，由界面给出明确占位与提示，绝不拿头像硬充立绘。
export function resolveCharacterProfile(catalog, identity = {}, { bundleId = "" } = {}) {
  const id = text(identity.id || identity.characterId);
  const name = text(identity.name);
  const aliases = Array.isArray(identity.aliases) ? identity.aliases : [];
  const genericName = isGenericNpcName(name);
  // 玩家提供的角色素材最高优先级（功能型 NPC 也适用）；无匹配素材时才回退通用头像/无立绘。
  const match = findCharacterAssetScoped(catalog, bundleId, id, name, aliases);
  if (!match) {
    const generic = genericAvatarFor({ ...identity, id, name });
    return {
      avatar: { ...generic, alt: name || id },
      portrait: { type: "none", file: "", alt: name || id },
      hasFullBody: false,
      genericNpc: genericName,
      genericAvatar: true
    };
  }
  const alt = text(identity.name) || text(match.name) || text(match.entityName) || name || id;
  const explicit = characterAvatar(match);
  const avatar = explicit?.type === "image" && text(explicit.file)
    ? { ...explicit, alt }
    : { ...genericAvatarFor({ ...match, ...identity, id: match.id || id, name: name || match.name || match.entityName }), alt };
  const baseFile = text(match?.visual?.base?.file);
  return {
    avatar,
    portrait: baseFile ? { type: "image", file: baseFile, alt } : { type: "none", file: "", alt },
    hasFullBody: Boolean(baseFile),
    genericNpc: Boolean(genericName),
    genericAvatar: avatar.type !== "image",
    assetId: text(match?.id),
    stage: match?.visual?.stage || null
  };
}

export function avatarImageMarkup(catalog, identity = {}, { className = "avatar", alt = "", decorative = false, bundleId = "" } = {}) {
  const avatar = resolveAvatarFromCatalog(catalog, identity, { bundleId });
  const classes = [className, "avatar-img", avatar.type === "silhouette" ? "is-silhouette" : ""].filter(Boolean).join(" ");
  const altText = decorative ? "" : alt || avatar.alt || text(identity.name) || "";
  const generic = avatar.type === "silhouette" ? ` data-generic-avatar="1" data-avatar-slot="${escapeAttr(avatar.slot || "")}"` : "";
  return `<img class="${classes}" src="${escapeAttr(avatar.file)}" alt="${escapeAttr(altText)}" loading="lazy" decoding="async"${generic}>`;
}

function escapeAttr(value) {
  return String(value ?? "").replace(/[&<>"]/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[char]));
}
