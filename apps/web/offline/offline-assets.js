// 独立手机版素材库：人物包 / 场景包 / 物品包的上传、自动匹配、头像裁剪、保存与读取。
// 图片以 data URL 存在 IndexedDB（kv: assets.packs），不依赖任何后端；运行时视觉目录直接读取本机素材。
import { kvGet, kvSet } from "./offline-store.js";
import { contentBoxFromAlpha, findFaceBoxFromRGBA, computeAvatarCrop } from "./avatar-crop.js";
import { unzipBrowser } from "./offline-zip.js";
import { autoMatchAssets, groupAssetVariations, normalizeVariations } from "/packages/assets/src/visual-asset.js";
import { normalizeCharacterAsset } from "/packages/assets/src/character-asset.js";
import { loadSnapshots } from "./offline-content.js";

const KEY_PACKS = "assets.packs";
const CATEGORY_LABEL = { environment: "场景包", character: "人物包", item: "物品包" };
const CATEGORY_ORDER = ["environment", "character", "item"];
const MAX_IMAGE_BYTES = 8 * 1024 * 1024;

// 空白测试版也内置“默认素材包”（场景/默认立绘/默认物品），来自构建快照；
// 它们不是书库数据，不随书库删除，也不允许在素材页删除，用于开箱即有兜底场景与立绘/物品图。
async function loadBasePacks() {
  try {
    const snap = await loadSnapshots();
    const assetPacks = (snap?.assetPacks?.packs || []).filter((pack) => pack && pack.isBase);
    const visualPacks = (snap?.visualAssets?.packs || []).filter((pack) => pack && (pack.isDefault || pack.isBase || pack.id === "scene-package"));
    return { assetPacks, visualPacks };
  } catch (_) { return { assetPacks: [], visualPacks: [] }; }
}

function decorateBasePack(pack) {
  // 列表接口不带图片/大对象；只保留元数据 + 人物名（素材页展示用）。
  return {
    id: pack.id,
    name: pack.name,
    description: pack.description || "",
    category: pack.category,
    isBase: true,
    legacy: Boolean(pack.legacy),
    libraryId: pack.libraryId || "base",
    bundleId: pack.bundleId || "base",
    categoryLabel: CATEGORY_LABEL[pack.category] || pack.category,
    assetCount: Array.isArray(pack.assets) ? pack.assets.length : 0,
    characterCount: Array.isArray(pack.characters) ? pack.characters.length : 0,
    characters: (pack.characters || []).map((item) => ({ id: item.id, name: item.name }))
  };
}

function rewriteCharacterAsset(pack, asset) {
  const visual = asset.visual || {};
  const baseFile = visual.base?.file;
  const avatarFile = visual.avatar?.file;
  const variants = (visual.variants || []).map((variant) => ({
    ...variant,
    file: isInlineImage(variant.file) ? lazyImageUrl(pack.id, asset.id, { variant: variant.id }) : variant.file
  }));
  return {
    ...asset,
    visual: {
      ...visual,
      base: { ...(visual.base || {}), file: isInlineImage(baseFile) ? lazyImageUrl(pack.id, asset.id, { target: "base" }) : baseFile },
      avatar: { ...(visual.avatar || {}), file: isInlineImage(avatarFile) ? lazyImageUrl(pack.id, asset.id, { target: "avatar" }) : avatarFile },
      variants
    },
    packId: pack.id,
    libraryId: pack.libraryId || "base",
    bundleId: asset.bundleId || pack.bundleId || "base"
  };
}

function rewriteVisualPack(pack) {
  return {
    ...pack,
    storage: "offline-pack",
    isBase: false,
    assets: (pack.assets || []).map((asset) => ({
      ...asset,
      url: isInlineImage(asset.url) ? lazyImageUrl(pack.id, asset.id) : asset.url,
      file: isInlineImage(asset.file) ? lazyImageUrl(pack.id, asset.id) : asset.file,
      variants: (asset.variants || []).map((variant) => ({
        ...variant,
        file: isInlineImage(variant.file) ? lazyImageUrl(pack.id, asset.id, { variant: variant.id }) : variant.file,
        url: isInlineImage(variant.url) ? lazyImageUrl(pack.id, asset.id, { variant: variant.id }) : variant.url
      }))
    }))
  };
}

// SW / offline API 按需读取单张图片（返回 data URL）。
export async function readAssetDataUrl(packId, assetId, { target = "", variant = "" } = {}) {
  const packs = await readPacks();
  const pack = packs.find((item) => item.id === packId);
  if (!pack) return "";
  if (pack.category === "character") {
    const asset = (pack.characters || []).find((item) => item.id === assetId);
    if (!asset) return "";
    const visual = asset.visual || {};
    if (variant) return (visual.variants || []).find((item) => item.id === variant)?.file || "";
    if (target === "avatar") return visual.avatar?.file || "";
    if (target === "base") return visual.base?.file || "";
    return "";
  }
  const asset = (pack.assets || []).find((item) => item.id === assetId);
  if (!asset) return "";
  if (variant) { const item = (asset.variants || []).find((entry) => entry.id === variant); return item?.file || item?.url || ""; }
  return asset.url || asset.file || "";
}

function safeId(value, fallback = "item") {
  const id = String(value || "").toLowerCase().replace(/[^a-z0-9_-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 48);
  return id || fallback + "-" + Math.random().toString(36).slice(2, 8);
}

function text(value) { return String(value ?? "").trim(); }
function clone(value) {
  try { return JSON.parse(JSON.stringify(value)); } catch (_) { return value; }
}

function imageMime(name = "") {
  const lower = String(name).toLowerCase();
  if (lower.endsWith(".png")) return "image/png";
  if (lower.endsWith(".webp")) return "image/webp";
  return "image/jpeg";
}

function dataUrlFromEntry(entry) {
  const mime = imageMime(entry.name);
  const data = entry.data instanceof Uint8Array ? entry.data : new Uint8Array(entry.data || []);
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < data.length; i += chunk) binary += String.fromCharCode.apply(null, data.subarray(i, i + chunk));
  return "data:" + mime + ";base64," + btoa(binary);
}

function bytesFromDataUrl(dataUrl) {
  const match = String(dataUrl || "").match(/^data:([^;]+);base64,([A-Za-z0-9+/=\s]+)$/i);
  if (!match) throw new Error("invalid image data");
  const binary = atob(match[2].replace(/\s+/g, ""));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return { bytes, mime: match[1] };
}

function isImageDataUrl(value) {
  return /^data:image\/(png|jpe?g|webp);base64,/i.test(String(value || ""));
}

function validateImage(dataUrl, label = "image") {
  if (!isImageDataUrl(dataUrl)) throw new Error("invalid image for " + label);
  const { bytes } = bytesFromDataUrl(dataUrl);
  if (bytes.length > MAX_IMAGE_BYTES) throw new Error("image too large: " + label);
  return dataUrl;
}

// ---- 懒加载图片 & 导入压缩（iOS Safari 内存保护） ----
// 目录接口只返回 /api/offline-asset?... 地址；图片字节留在 IndexedDB，由 SW 按需读取，
// 避免标题/游戏初始化时把几十 MB base64 全量塞进 JSON 与 JS 内存（iPhone 会直接杀掉内容进程）。
const LAZY_IMAGE_PATH = "/api/offline-asset";
const MAX_PACK_IMAGES = 140;
const MAX_IMPORT_SOURCE_BYTES = 180 * 1024 * 1024;
const CHARACTER_MAX_DIM = 900;
const SCENE_MAX_DIM = 1600;
const ITEM_MAX_DIM = 256;

function lazyImageUrl(packId, assetId, options = {}) {
  const qs = new URLSearchParams();
  qs.set("pack", String(packId || ""));
  qs.set("asset", String(assetId || ""));
  if (options.target) qs.set("target", String(options.target));
  if (options.variant) qs.set("variant", String(options.variant));
  return LAZY_IMAGE_PATH + "?" + qs.toString();
}

function isInlineImage(value) {
  return typeof value === "string" && value.startsWith("data:image/");
}

function imageSizeGuard(dataUrl, label = "素材包") {
  if (isInlineImage(dataUrl) && dataUrl.length > MAX_IMPORT_SOURCE_BYTES * 1.37) {
    throw new Error(`${label}过大（超过 ${Math.round(MAX_IMPORT_SOURCE_BYTES / 1048576)}MB）：请先压缩图片或分批导入`);
  }
}

let webpEncodeSupported = null;
function canEncodeWebp() {
  if (webpEncodeSupported !== null) return webpEncodeSupported;
  try {
    const canvas = document.createElement("canvas");
    canvas.width = 2; canvas.height = 2;
    webpEncodeSupported = canvas.toDataURL("image/webp", 0.8).startsWith("data:image/webp");
  } catch (_) { webpEncodeSupported = false; }
  return webpEncodeSupported;
}

function loadImageElement(src) {
  return new Promise((resolve, reject) => {
    try {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error("图片解码失败"));
      img.src = src;
    } catch (error) { reject(error); }
  });
}

function encodeCanvas(canvas, { alpha = true, quality = 0.82 } = {}) {
  if (canEncodeWebp()) {
    const webp = canvas.toDataURL("image/webp", quality);
    if (webp.startsWith("data:image/webp")) return webp;
  }
  return alpha ? canvas.toDataURL("image/png") : canvas.toDataURL("image/jpeg", quality);
}

async function compressImage(dataUrl, { maxDim = 1024, alpha = true, quality = 0.82 } = {}) {
  if (!isInlineImage(dataUrl)) return dataUrl;
  try {
    const img = await loadImageElement(dataUrl);
    const width = img.naturalWidth || img.width;
    const height = img.naturalHeight || img.height;
    if (!width || !height) return dataUrl;
    const needResize = Math.max(width, height) > maxDim;
    const largePayload = dataUrl.length > 1.1 * 1024 * 1024;
    // 支持 WebP 编码的浏览器（Chromium/Android）统一转 WebP 显著减小体积；
    // iOS Safari 的 canvas 不支持 WebP 编码（会回退 PNG），因此只在需要缩放/过大的图片上重编码。
    if (!needResize && !largePayload && !canEncodeWebp()) return dataUrl;
    const scale = Math.min(1, maxDim / Math.max(width, height));
    const targetW = Math.max(1, Math.round(width * scale));
    const targetH = Math.max(1, Math.round(height * scale));
    const canvas = document.createElement("canvas");
    canvas.width = targetW; canvas.height = targetH;
    const ctx = canvas.getContext("2d");
    if (!ctx) return dataUrl;
    ctx.imageSmoothingEnabled = true;
    if (ctx.imageSmoothingQuality) ctx.imageSmoothingQuality = "high";
    ctx.drawImage(img, 0, 0, targetW, targetH);
    const encoded = encodeCanvas(canvas, { alpha, quality });
    return encoded && encoded.length < dataUrl.length * 1.15 ? encoded : dataUrl;
  } catch (_) {
    return dataUrl;
  }
}

function unzipImages(zipDataUrl) {
  const match = String(zipDataUrl || "").match(/^data:application\/(?:x-)?zip(?:-compressed)?;base64,([A-Za-z0-9+/=\s]+)$/i);
  if (!match) throw new Error("invalid zip");
  return (async () => {
    const binary = atob(match[1].replace(/\s+/g, ""));
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
    const entries = await unzipBrowser(bytes);
    const images = new Map();
    const files = [];
    for (const entry of entries) {
      if (!/\.(png|jpe?g|webp)$/i.test(entry.name)) continue;
      const name = entry.name.split("/").pop();
      images.set(name, dataUrlFromEntry(entry));
      files.push({ name });
    }
    return { images, files };
  })();
}

async function readPacks() {
  const stored = await kvGet(KEY_PACKS, []);
  return Array.isArray(stored) ? stored : [];
}
async function writePacks(packs) {
  await kvSet(KEY_PACKS, packs);
  return packs;
}

// 浏览器端头像裁剪：透明包围盒 + 上部肤色人脸启发式 → 头肩方形；无脸时按内容上部裁切。
async function autoCropAvatar(baseDataUrl) {
  if (!isImageDataUrl(baseDataUrl)) return "";
  return new Promise((resolve) => {
    try {
      const img = new Image();
      img.onload = () => {
        try {
          const width = img.naturalWidth || img.width;
          const height = img.naturalHeight || img.height;
          if (!width || !height) { resolve(""); return; }
          // 小采样图用于内容包围盒 / 肤色检测（避免整图逐像素扫描）。
          const sampleW = Math.min(192, width);
          const sampleH = Math.max(1, Math.round(height * (sampleW / width)));
          const probe = document.createElement("canvas");
          probe.width = sampleW; probe.height = sampleH;
          const pctx = probe.getContext("2d", { willReadFrequently: true });
          let crop = null;
          if (pctx) {
            pctx.drawImage(img, 0, 0, sampleW, sampleH);
            const pixels = pctx.getImageData(0, 0, sampleW, sampleH).data;
            const sampleContent = contentBoxFromAlpha(pixels, sampleW, sampleH, 16);
            const sampleFull = sampleContent.width >= sampleW - 1 && sampleContent.height >= sampleH - 1;
            const content = { left: sampleContent.left, top: sampleContent.top, width: sampleContent.width, height: sampleContent.height };
            const faceSample = findFaceBoxFromRGBA(pixels, sampleW, sampleH, content);
            const scaleX = width / sampleW;
            const scaleY = height / sampleH;
            const face = faceSample ? { x: faceSample.x * scaleX, y: faceSample.y * scaleY, width: faceSample.width * scaleX, height: faceSample.height * scaleY } : null;
            const contentPx = sampleFull ? { left: 0, top: 0, width, height } : { left: sampleContent.left * scaleX, top: sampleContent.top * scaleY, width: sampleContent.width * scaleX, height: sampleContent.height * scaleY };
            crop = computeAvatarCrop({ width, height, content: contentPx, face });
          }
          if (!crop) crop = computeAvatarCrop({ width, height, content: null, face: null });
          const canvas = document.createElement("canvas");
          canvas.width = 256; canvas.height = 256;
          const ctx = canvas.getContext("2d");
          if (!ctx) { resolve(""); return; }
          ctx.drawImage(img, crop.sx, crop.sy, crop.side, crop.side, 0, 0, 256, 256);
          resolve(encodeCanvas(canvas, { alpha: true, quality: 0.84 }));
        } catch (_) { resolve(""); }
      };
      img.onerror = () => resolve("");
      img.src = baseDataUrl;
    } catch (_) { resolve(""); }
  });
}

export async function previewVisualAssets(body = {}) {
  const entities = Array.isArray(body.entities) ? body.entities : [];
  const imageByFile = new Map();
  let files = Array.isArray(body.files) ? body.files : [];
  for (const file of files) if (file?.dataUrl && file?.name) imageByFile.set(file.name, file.dataUrl);
  if (body.zip) {
    const { images, files: zipFiles } = await unzipImages(body.zip);
    for (const [name, dataUrl] of images) imageByFile.set(name, dataUrl);
    files = zipFiles;
  }
  if (files.length > MAX_PACK_IMAGES) throw new Error(`一次最多导入 ${MAX_PACK_IMAGES} 张图片，当前 ${files.length} 张；请分批导入`);
  const categoryHint = body.category || "environment";
  const compressOptions = categoryHint === "item"
    ? { maxDim: ITEM_MAX_DIM, alpha: true, quality: 0.84 }
    : { maxDim: SCENE_MAX_DIM, alpha: false, quality: 0.82 };
  for (const [name, dataUrl] of [...imageByFile]) {
    imageSizeGuard(dataUrl, "素材包");
    imageByFile.set(name, await compressImage(dataUrl, compressOptions));
  }
  const matched = autoMatchAssets(files, { entities, packName: body.packName || "", description: body.description || "", category: body.category || "" });
  const assets = groupAssetVariations(matched);
  const images = {};
  for (const asset of assets) {
    if (imageByFile.has(asset.file)) images[asset.id] = imageByFile.get(asset.file);
    for (const variant of asset.variants || []) {
      if (imageByFile.has(variant.file)) images["variant:" + asset.id + ":" + variant.id] = imageByFile.get(variant.file);
    }
  }
  return { ok: true, assets, entities, images };
}

export async function previewCharacterAssets(body = {}) {
  const entities = Array.isArray(body.entities) ? body.entities : [];
  const imagesByFile = new Map();
  let files = [];
  for (const file of Array.isArray(body.files) ? body.files : []) {
    if (!file?.name || typeof file?.dataUrl !== "string" || !file.dataUrl.startsWith("data:image/")) continue;
    imagesByFile.set(file.name, file.dataUrl);
    files.push({ name: file.name, description: file.description || "" });
  }
  if (body.zip) {
    const zipped = await unzipImages(body.zip);
    for (const [name, dataUrl] of zipped.images) imagesByFile.set(name, dataUrl);
    files = files.length ? [...files, ...zipped.files.filter((file) => !imagesByFile.has(file.name) || !files.some((own) => own.name === file.name))] : zipped.files;
  }
  if (!files.length) throw new Error("人物包没有可用图片（请上传人物图片或 ZIP 压缩包：PNG/JPEG/WebP）");
  if (files.length > MAX_PACK_IMAGES) throw new Error(`一次最多导入 ${MAX_PACK_IMAGES} 张人物图片，当前 ${files.length} 张；请分批导入`);
  imageSizeGuard(body.zip || "", "人物包");
  // 导入时先压缩/缩放（iOS 上 PNG；Chromium/Android 上 WebP），显著降低后续 IndexedDB / 内存压力。
  for (const [name, dataUrl] of [...imagesByFile]) {
    imagesByFile.set(name, await compressImage(dataUrl, { maxDim: CHARACTER_MAX_DIM, alpha: true, quality: 0.82 }));
  }
  const matched = autoMatchAssets(files, { entities, packName: body.packName || "", description: body.description || "", category: "character" });
  const groups = new Map();
  const unresolved = [];
  for (const asset of matched) {
    if (!asset.entityId) { unresolved.push({ file: asset.file, label: asset.label, dataUrl: imagesByFile.get(asset.file) || "" }); continue; }
    if (!groups.has(asset.entityId)) groups.set(asset.entityId, []);
    groups.get(asset.entityId).push(asset);
  }
  const assets = [];
  const images = {};
  for (const group of groups.values()) {
    const entity = entities.find((item) => item.id === group[0].entityId);
    const avatarFiles = group.filter((item) => item.variation?.target === "avatar");
    const portraitFiles = group.filter((item) => item.variation?.target !== "avatar");
    const flat = (item) => Object.values(item.variation || {}).filter(Boolean).length;
    const base = [...portraitFiles].sort((a, b) => flat(a) - flat(b))[0] || null;
    const avatar = [...avatarFiles].sort((a, b) => flat(a) - flat(b))[0] || null;
    const id = safeId(entity?.id || entity?.name || group[0].entityName, "character");
    const variants = [];
    for (const item of [...portraitFiles, ...avatarFiles]) {
      if (item === base || item === avatar) continue;
      const variation = item.variation || {};
      variants.push({
        id: safeId("variant-" + (variants.length + 1) + "-" + item.label, "variant"),
        label: item.label || item.file,
        file: "",
        target: variation.target || "portrait",
        expression: variation.expression || "",
        state: variation.state || "",
        outfit: variation.outfit || "",
        situation: variation.situation || "",
        order: variants.length,
        parentId: ""
      });
      images[id] = images[id] || {};
      images[id]["variant:" + variants[variants.length - 1].id] = imagesByFile.get(item.file) || "";
    }
    const asset = normalizeCharacterAsset({
      id,
      name: entity?.name || group[0].entityName,
      description: { summary: entity?.summary || String(entity?.description || entity?.appearance || entity?.name || "").slice(0, 200) },
      visual: { enabled: true, base: { file: "", transparent: true }, avatar: { file: "", transparent: true }, variants },
      source: { provider: "zip" }
    });
    images[id] = images[id] || {};
    if (base) images[id].base = imagesByFile.get(base.file) || "";
    if (avatar) images[id].avatar = imagesByFile.get(avatar.file) || "";
    assets.push(asset);
  }
  // 自动裁剪头像（无显式头像时；失败则保留剪影兜底）。
  let autoAvatars = 0;
  for (const asset of assets) {
    if (images[asset.id]?.avatar || !images[asset.id]?.base) continue;
    const cropped = await autoCropAvatar(images[asset.id].base);
    if (!cropped) continue;
    images[asset.id].avatar = cropped;
    asset.visual.avatar = { ...(asset.visual.avatar || {}), auto: true, autoMode: "browser-head" };
    autoAvatars += 1;
  }
  return { ok: true, assets, images, unresolved, matched: matched.length, autoAvatars };
}

export async function saveAssetPack(body = {}) {
  const pack = body.pack && typeof body.pack === "object" ? clone(body.pack) : {};
  const category = CATEGORY_ORDER.includes(body.category || pack.category) ? (body.category || pack.category) : "";
  if (!category) throw new Error("category is required");
  const id = safeId(pack.id || pack.name, "asset-pack");
  const images = body.images && typeof body.images === "object" ? body.images : {};
  const now = new Date().toISOString();
  const saved = {
    schemaVersion: 1,
    id,
    name: text(pack.name) || "素材包",
    description: text(pack.description),
    category,
    libraryId: text(pack.libraryId || body.libraryId) || "base",
    bundleId: text(pack.bundleId || body.bundleId) || "base",
    source: { provider: "manual", archiveName: text(body.archiveName), importedAt: now },
    createdAt: now,
    updatedAt: now
  };
  if (category === "character") {
    const characters = Array.isArray(pack.characters) ? pack.characters : [];
    if (!characters.length) throw new Error("characters are required");
    saved.characters = [];
    for (const character of characters) {
      const asset = normalizeCharacterAsset(character);
      const imgs = images[character.id] || {};
      const visual = asset.visual || {};
      const base = imgs.base || "";
      const avatar = imgs.avatar || "";
      if (base) validateImage(base, "base:" + asset.name);
      if (avatar) validateImage(avatar, "avatar:" + asset.name);
      const variants = Array.isArray(visual.variants) ? visual.variants : [];
      for (const variant of variants) {
        const variantImage = imgs["variant:" + variant.id] || "";
        if (variantImage) { validateImage(variantImage, "variant:" + asset.name); variant.file = variantImage; }
        else variant.file = "";
      }
      asset.bundleId = saved.bundleId;
      asset.packId = id;
      asset.visual = {
        ...visual,
        enabled: true,
        base: { ...(visual.base || {}), file: base || visual.base?.file || "", transparent: visual.base?.transparent !== false },
        avatar: { ...(visual.avatar || {}), file: avatar || visual.avatar?.file || "", transparent: visual.avatar?.transparent !== false },
        variants
      };
      saved.characters.push(asset);
    }
  } else {
    const assets = Array.isArray(pack.assets) ? pack.assets : [];
    if (!assets.length) throw new Error("assets are required");
    saved.assets = [];
    for (const raw of assets) {
      const asset = clone(raw);
      const dataUrl = images[asset.id] || "";
      if (dataUrl) { validateImage(dataUrl, "asset:" + (asset.id || asset.file)); asset.url = dataUrl; }
      else if (asset.url && !isImageDataUrl(asset.url)) asset.url = "";
      asset.variants = normalizeVariations(asset.variants, asset.role);
      for (const variant of asset.variants) {
        const variantImage = images["variant:" + asset.id + ":" + variant.id] || "";
        if (variantImage) { validateImage(variantImage, "variant:" + asset.id); variant.file = variantImage; }
      }
      saved.assets.push(asset);
    }
  }
  const packs = await readPacks();
  const next = packs.filter((item) => item.id !== id);
  next.push(saved);
  await writePacks(next);
  // 不回传完整图片数据；素材页只需元信息，避免保存后再次把大 base64 拉回 JS 内存。
  return {
    ok: true,
    pack: {
      id: saved.id, name: saved.name, description: saved.description, category: saved.category,
      libraryId: saved.libraryId, bundleId: saved.bundleId, source: saved.source,
      createdAt: saved.createdAt, updatedAt: saved.updatedAt,
      assetCount: (saved.assets || []).length, characterCount: (saved.characters || []).length
    }
  };
}

export async function listAssetPacks({ libraryId = "", bundleId = "" } = {}) {
  const packs = await readPacks();
  const { assetPacks: basePacks } = await loadBasePacks();
  const custom = packs
    .filter((pack) => (!libraryId || pack.libraryId === libraryId) && (!bundleId || pack.bundleId === bundleId))
    .map((pack) => ({
      id: pack.id,
      name: pack.name,
      description: pack.description || "",
      category: pack.category,
      libraryId: pack.libraryId || "base",
      bundleId: pack.bundleId || "base",
      source: pack.source || null,
      createdAt: pack.createdAt || "",
      updatedAt: pack.updatedAt || "",
      legacy: false,
      isBase: false,
      categoryLabel: CATEGORY_LABEL[pack.category] || pack.category,
      assetCount: Array.isArray(pack.assets) ? pack.assets.length : 0,
      characterCount: Array.isArray(pack.characters) ? pack.characters.length : 0,
      characters: (pack.characters || []).map((item) => ({ id: item.id, name: item.name }))
    }))
    .sort((a, b) => String(b.createdAt || "").localeCompare(String(a.createdAt || "")));
  const rows = [...basePacks.map(decorateBasePack), ...custom];
  return { ok: true, packs: rows, categories: CATEGORY_ORDER, basePackId: "scene-package", schema: "/schemas/visual-asset-pack.schema.json" };
}

export async function deleteAssetPack(body = {}) {
  const packs = await readPacks();
  const id = text(body.id);
  if ((await loadBasePacks()).assetPacks.some((pack) => pack.id === id)) throw new Error("默认素材包不能删除");
  const next = packs.filter((pack) => !(pack.id === id));
  if (next.length === packs.length) throw new Error("素材包不存在");
  await writePacks(next);
  return { ok: true, id };
}

export async function listCharacterAssets({ bundleId = "" } = {}) {
  const packs = await readPacks();
  const { assetPacks: basePacks } = await loadBasePacks();
  const assets = [];
  for (const pack of basePacks) {
    if (pack.category !== "character") continue;
    for (const asset of pack.characters || []) {
      assets.push({ ...asset, packId: pack.id, libraryId: "base", bundleId: "base", isBase: true });
    }
  }
  for (const pack of packs) {
    if (pack.category !== "character") continue;
    if (bundleId && pack.bundleId !== bundleId) continue;
    for (const asset of pack.characters || []) {
      assets.push(rewriteCharacterAsset(pack, asset));
    }
  }
  assets.sort((a, b) => String(b.updatedAt || b.createdAt || "").localeCompare(String(a.updatedAt || a.createdAt || "")));
  return { ok: true, assets, schema: "/schemas/character-asset.schema.json" };
}

export async function listVisualPacks() {
  const packs = await readPacks();
  const { visualPacks: baseVisual } = await loadBasePacks();
  const custom = packs
    .filter((pack) => pack.category === "environment" || pack.category === "item")
    .map((pack) => rewriteVisualPack(pack))
    .sort((a, b) => String(b.createdAt || "").localeCompare(String(a.createdAt || "")));
  const hasCustomEnvironment = custom.some((pack) => pack.category === "environment");
  const base = baseVisual.map((pack) => ({
    ...pack,
    storage: "offline-base",
    isBase: true,
    // 玩家上传了场景包时，默认场景包不再占“唯一默认”，只作为未匹配/兜底；保证上传场景能生效。
    isDefault: hasCustomEnvironment ? false : Boolean(pack.isDefault),
    order: 0
  }));
  const rows = [...base, ...custom.map((pack, index) => ({ ...pack, order: base.length + index }))];
  return { ok: true, packs: rows, schema: "/schemas/visual-asset-pack.schema.json" };
}

// 媒体/素材页旧接口兼容（若旧页面直接 POST visual-assets / character-assets）。
export async function saveLegacyVisual(body = {}) {
  const pack = body.pack || {};
  return saveAssetPack({ ...body, category: pack.category || body.category || "environment", pack: { ...pack, assets: pack.assets || [] } });
}
