const TEXT_FIELDS = ["summary", "appearance", "personality", "speech", "background", "notes"];

function safeId(value) {
  const id = String(value || "character").toLowerCase().replace(/[^a-z0-9_-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 64);
  return id || "character-" + Math.random().toString(36).slice(2, 8);
}

function strings(value) {
  return Array.isArray(value) ? value.map((item) => String(item || "").trim()).filter(Boolean) : [];
}

function textObject(value) {
  const source = value && typeof value === "object" ? value : {};
  return Object.fromEntries(TEXT_FIELDS.map((field) => [field, String(source[field] || "").trim()]));
}

function variantList(value, kind) {
  if (!Array.isArray(value)) return [];
  return value.map((item, index) => ({
    id: safeId(item?.id || kind + "-" + (index + 1)),
    label: String(item?.label || kind + " " + (index + 1)).trim(),
    file: String(item?.file || "").trim(),
    ...(kind === "expression" ? { facial: String(item?.facial || "").trim(), prompt: String(item?.prompt || "").trim() } : {}),
    ...(kind === "pose" ? { action: String(item?.action || "").trim(), prompt: String(item?.prompt || "").trim() } : {}),
    ...(kind === "variant" ? {
      target: String(item?.target || "portrait").trim() || "portrait",
      expression: String(item?.expression || "").trim(),
      pose: String(item?.pose || "").trim(),
      outfit: String(item?.outfit || "").trim(),
      state: String(item?.state || "").trim(),
      situation: String(item?.situation || "").trim(),
      time: String(item?.time || "").trim(),
      weather: String(item?.weather || "").trim(),
      order: Number.isFinite(Number(item?.order)) ? Number(item.order) : index,
      parentId: String(item?.parentId || "").trim()
    } : {})
  }));
}

export function characterAssetTemplate() {
  return {
    schemaVersion: 1,
    id: "character-example",
    bundleId: "",
    name: "示例角色",
    aliases: [],
    role: "",
    tags: [],
    description: {
      summary: "一句话描述。",
      appearance: "文字外貌。没有立绘也能玩。",
      personality: "",
      speech: "",
      background: "",
      notes: ""
    },
    visual: {
      enabled: false,
      style: "",
      palette: [],
      canvas: { width: 1024, height: 1536, anchorX: 0.5, anchorY: 1, scale: 1 },
      base: { file: "", transparent: true },
      avatar: { file: "", text: "", transparent: true },
      expressions: [],
      poses: [],
      variants: []
    },
    source: { provider: "manual", sourceId: "", sourceHash: "", importedAt: "" }
  };
}

export function normalizeCharacterAsset(input = {}) {
  const visual = input.visual && typeof input.visual === "object" ? input.visual : {};
  const canvas = visual.canvas && typeof visual.canvas === "object" ? visual.canvas : {};
  const stage = visual.stage && typeof visual.stage === "object" ? visual.stage : null;
  const stageFace = stage?.face && typeof stage.face === "object" ? {
    x: Number.isFinite(Number(stage.face.x)) ? Math.max(0, Math.min(1, Number(stage.face.x))) : 0,
    y: Number.isFinite(Number(stage.face.y)) ? Math.max(0, Math.min(1, Number(stage.face.y))) : 0,
    width: Number.isFinite(Number(stage.face.width)) ? Math.max(0, Math.min(1, Number(stage.face.width))) : 0,
    height: Number.isFinite(Number(stage.face.height)) ? Math.max(0, Math.min(1, Number(stage.face.height))) : 0,
    score: Number.isFinite(Number(stage.face.score)) ? Number(stage.face.score) : 0
  } : null;
  const stageBody = stage?.body && typeof stage.body === "object" ? {
    x: Number.isFinite(Number(stage.body.x)) ? Math.max(0, Math.min(1, Number(stage.body.x))) : 0,
    y: Number.isFinite(Number(stage.body.y)) ? Math.max(0, Math.min(1, Number(stage.body.y))) : 0,
    width: Number.isFinite(Number(stage.body.width)) ? Math.max(0, Math.min(1, Number(stage.body.width))) : 0,
    height: Number.isFinite(Number(stage.body.height)) ? Math.max(0, Math.min(1, Number(stage.body.height))) : 0
  } : null;
  const normalizedStage = stage ? {
    detected: stage.detected !== false && Boolean(stageFace?.height),
    ...(stageFace ? { face: stageFace } : {}),
    ...(stageBody ? { body: stageBody } : {}),
    ...(Number.isFinite(Number(stage.waistRatio)) ? { waistRatio: Math.max(0, Math.min(1, Number(stage.waistRatio))) } : {}),
    ...(stage.source && typeof stage.source === "object" ? {
      source: {
        width: Math.max(0, Number(stage.source.width) || 0),
        height: Math.max(0, Number(stage.source.height) || 0)
      }
    } : {}),
    detector: String(stage.detector || "").trim(),
    analyzedAt: String(stage.analyzedAt || "").trim()
  } : null;
  return {
    schemaVersion: 1,
    id: safeId(input.id || input.name),
    bundleId: String(input.bundleId || "").trim(),
    name: String(input.name || "未命名角色").trim(),
    aliases: strings(input.aliases),
    role: String(input.role || "").trim(),
    tags: strings(input.tags),
    description: textObject(input.description),
    visual: {
      enabled: visual.enabled === true,
      style: String(visual.style || "").trim(),
      palette: strings(visual.palette),
      canvas: {
        width: Math.max(0, Number(canvas.width) || 0),
        height: Math.max(0, Number(canvas.height) || 0),
        anchorX: Math.max(0, Math.min(1, Number(canvas.anchorX) || 0.5)),
        anchorY: Math.max(0, Math.min(1, Number(canvas.anchorY) || 1)),
        scale: Math.max(0.01, Number(canvas.scale) || 1)
      },
      base: {
        file: String(visual.base?.file || "").trim(),
        transparent: visual.base?.transparent !== false
      },
      avatar: {
        file: String(visual.avatar?.file || "").trim(),
        text: String(visual.avatar?.text || "").trim(),
        transparent: visual.avatar?.transparent !== false,
        ...(visual.avatar?.auto === true ? { auto: true, autoMode: String(visual.avatar.autoMode || "").trim() } : {})
      },
      expressions: variantList(visual.expressions, "expression"),
      poses: variantList(visual.poses, "pose"),
      variants: variantList(visual.variants, "variant"),
      ...(normalizedStage ? { stage: normalizedStage } : {})
    },
    source: {
      provider: String(input.source?.provider || "manual").trim(),
      sourceId: String(input.source?.sourceId || "").trim(),
      sourceHash: String(input.source?.sourceHash || "").trim(),
      importedAt: String(input.source?.importedAt || "").trim()
    },
    createdAt: String(input.createdAt || ""),
    updatedAt: String(input.updatedAt || "")
  };
}

export function validateCharacterAsset(asset) {
  const errors = [];
  if (!asset?.name) errors.push("name is required");
  if (!asset?.description?.summary) errors.push("description.summary is required");
  if (asset?.visual?.enabled) {
    if (!asset.visual.base?.file) errors.push("visual.base.file is required when visual.enabled=true");
  }
  for (const key of ["expressions", "poses", "variants"]) {
    const ids = new Set();
    for (const item of asset?.visual?.[key] || []) {
      if (!item.id) errors.push(key + " item missing id");
      if (ids.has(item.id)) errors.push(key + " duplicate id: " + item.id);
      ids.add(item.id);
    }
  }
  return errors;
}

// 兜底剪影头像：6 个变体 + 1 个通用；按角色 id/name 哈希稳定分配，避免同屏千篇一律。
export const AVATAR_SILHOUETTE_VARIANTS = 6;
export const AVATAR_SILHOUETTE_BASE = "/apps/web/assets/avatars/";
export const AVATAR_SILHOUETTE_FILES = Object.freeze({
  generic: AVATAR_SILHOUETTE_BASE + "silhouette-generic.svg",
  variants: Object.freeze([1, 2, 3, 4, 5, 6].map((n) => AVATAR_SILHOUETTE_BASE + "silhouette-0" + n + ".svg"))
});

export function avatarSeedHash(value) {
  const input = String(value ?? "").trim();
  let hash = 2166136261;
  for (let index = 0; index < input.length; index += 1) {
    hash ^= input.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

export function silhouetteAvatarFor(seed, alt = "") {
  const key = String(seed ?? "").trim();
  const label = String(alt ?? "").trim();
  if (!key) return { type: "silhouette", file: AVATAR_SILHOUETTE_FILES.generic, variant: 0, alt: label };
  const variant = 1 + (avatarSeedHash(key) % AVATAR_SILHOUETTE_VARIANTS);
  return { type: "silhouette", file: AVATAR_SILHOUETTE_FILES.variants[variant - 1], variant, alt: label || key };
}

export function characterAvatar(asset) {
  const file = asset?.visual?.avatar?.file || "";
  if (file) return { type: "image", file, alt: asset?.name || "" };
  // 以角色名为主种子：normalize 时临时 id 会变，名字稳定；无名时退回 id/通用剪影。
  return silhouetteAvatarFor(asset?.name || asset?.id || "", asset?.name || "");
}
