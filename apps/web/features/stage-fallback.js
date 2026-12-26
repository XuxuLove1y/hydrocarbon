// 无立绘角色的通用剪影立绘 + 通用头像：10 个年龄/性别槽位（幼年-老年 × 男/女），按角色资料选择；未知性别按同书库多数兜底，缺省按 id/名字稳定分配。
// 变体清单在 /apps/web/assets/stage-fallbacks/manifest.json；每个槽位同时提供立绘（file）与由同一张剪影截取的通用头像（avatar，头部/肩部，512×512 深色底）；
// 可用外部工具生成的人形剪影替换文件/清单（见 docs/trae-handoff-silhouettes.md），无需改代码。
import { normalizeAgeBand, normalizeGender, resolveFallbackTraits } from "../../../packages/framework/src/fallback-traits.js";

export { normalizeAgeBand, normalizeGender, resolveFallbackTraits, inferTraitsFromText, collectProfileText } from "../../../packages/framework/src/fallback-traits.js";

const BASE = "/apps/web/assets/stage-fallbacks/";
export const STAGE_FALLBACK_SLOTS = Object.freeze([
  { id: "child-male", label: "幼年·男", age: "child", gender: "male" },
  { id: "child-female", label: "幼年·女", age: "child", gender: "female" },
  { id: "teen-male", label: "少年·男", age: "teen", gender: "male" },
  { id: "teen-female", label: "少年·女", age: "teen", gender: "female" },
  { id: "young-male", label: "青年·男", age: "young", gender: "male" },
  { id: "young-female", label: "青年·女", age: "young", gender: "female" },
  { id: "middle-male", label: "中年·男", age: "middle", gender: "male" },
  { id: "middle-female", label: "中年·女", age: "middle", gender: "female" },
  { id: "elder-male", label: "老年·男", age: "elder", gender: "male" },
  { id: "elder-female", label: "老年·女", age: "elder", gender: "female" }
]);
// 本地实心人形剪影兜底：WebP 清单缺失/加载失败时仍能按年龄/性别显示人形（非几何/幽灵稿）。
const BUILTIN_FILES = Object.freeze(Object.fromEntries(STAGE_FALLBACK_SLOTS.map((slot) => [slot.id, `stage-human-${slot.id}.svg`])));
const AVATAR_DIR = "avatars/";
export const STAGE_FALLBACK_AVATAR_DIR = AVATAR_DIR;
export const STAGE_FALLBACK_AVATAR_FILE = Object.freeze(Object.fromEntries(STAGE_FALLBACK_SLOTS.map((slot) => [slot.id, `${AVATAR_DIR}stage-avatar-${slot.id}.webp`])));
export const STAGE_FALLBACK_BUILTIN = Object.freeze(STAGE_FALLBACK_SLOTS.map((slot) => ({ ...slot, file: BUILTIN_FILES[slot.id], avatar: STAGE_FALLBACK_AVATAR_FILE[slot.id] })));
let variants = STAGE_FALLBACK_BUILTIN;
let loaded = false;
let loading = null;

function encodeAssetPath(file) {
  return String(file || "").split("/").map((part) => encodeURIComponent(part)).join("/");
}

function esc(value) {
  return String(value ?? "").replace(/[&<>"]/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[char]));
}

export function stageFallbackVariants() {
  return variants;
}

export function stableVariantIndex(seed, count = variants.length) {
  const text = String(seed ?? "");
  let hash = 2166136261;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0) % Math.max(1, count);
}

// 年龄/性别推断与书库兜底逻辑见共享模块 packages/framework/src/fallback-traits.js；这里只负责槽位选择与 URL 组装。
// 未知年龄默认青年（避免给成年人套幼年/老年剪影）；未知性别按 id/名字稳定分配（同一书库的来源会在服务端按多数倾向补全）。

export async function loadStageFallbackVariants() {
  if (loaded) return variants;
  if (loading) return loading;
  loading = (async () => {
    try {
      const response = await fetch(`${BASE}manifest.json`, { cache: "no-store" });
      const data = response.ok ? await response.json() : null;
      const list = Array.isArray(data?.variants) ? data.variants : [];
      const valid = list.filter((item) => item && typeof item === "object" && String(item.file || "").trim())
        .map((item, index) => {
          const slot = STAGE_FALLBACK_SLOTS.find((entry) => entry.id === String(item.id || "")) || null;
          return {
            id: String(item.id || slot?.id || String(index + 1).padStart(2, "0")),
            label: String(item.label || slot?.label || `通用剪影 ${index + 1}`),
            age: String(item.age || slot?.age || ""),
            gender: String(item.gender || slot?.gender || ""),
            file: String(item.file).trim(),
            avatar: String(item.avatar || STAGE_FALLBACK_AVATAR_FILE[String(item.id || slot?.id || "")] || AVATAR_DIR + "stage-avatar-young-female.webp").trim()
          };
        });
      if (valid.length) variants = valid;
    } catch (_) {
      // 读取清单失败时继续用内置 10 槽位本地 SVG，不影响兜底。
    }
    loaded = true;
    loading = null;
    return variants;
  })();
  return loading;
}

function seedFor(actor) {
  if (typeof actor === "string") return actor;
  return String(actor?.id || actor?.name || actor || "?");
}

function pickVariant(list, age, gender, seed) {
  const slot = `${age}-${gender}`;
  return list.find((item) => item.id === slot)
    || list.find((item) => item.age === age && item.gender === gender)
    || list[stableVariantIndex(seed, list.length)];
}

// actor 可为完整角色，也可为 { id, name, age, visualAge, gender } 的轻量对象。
export function stageFallbackPortrait(actor = "", options = {}) {
  const source = actor && typeof actor === "object" ? actor : { name: String(actor || "") };
  const seed = seedFor(source);
  const traits = resolveFallbackTraits(source);
  // 未知年龄默认青年（避免给成年人套幼年/老年剪影）；未知性别按 id/名字稳定分配。
  const band = traits.age || "young";
  const gender = traits.gender || (stableVariantIndex(`${seed}|gender`, 2) === 0 ? "male" : "female");
  const slot = `${band}-${gender}`;
  const list = options.builtin === true ? STAGE_FALLBACK_BUILTIN : (variants.length ? variants : STAGE_FALLBACK_BUILTIN);
  const variant = pickVariant(list, band, gender, seed);
  const avatar = String(variant.avatar || STAGE_FALLBACK_AVATAR_FILE[variant.id] || AVATAR_DIR + "stage-avatar-young-female.webp").trim();
  return {
    file: BASE + encodeAssetPath(variant.file),
    avatar: BASE + encodeAssetPath(avatar),
    variant: variant.id,
    label: variant.label,
    slot,
    age: band,
    gender,
    name: String(source.name || ""),
    builtin: options.builtin === true
  };
}

// 通用头像：同一张 Seedream 通用剪影的头部/肩部截取（512×512 深色底），按年龄/性别选择，缺省稳定兜底。
// 返回与旧剪影头像兼容的结构（type: "silhouette"），并附带 variant/slot/age/gender 便于界面与测试断言。
export function stageFallbackAvatar(actor = "", options = {}) {
  const portrait = stageFallbackPortrait(actor, options);
  const source = actor && typeof actor === "object" ? actor : { name: String(actor || "") };
  return {
    type: "silhouette",
    generic: true,
    file: portrait.avatar,
    variant: portrait.variant,
    slot: portrait.slot,
    age: portrait.age,
    gender: portrait.gender,
    label: portrait.label,
    alt: String(source.name || "")
  };
}

// 上屏立绘兜底：通用剪影 + 小姓名牌；不再显示单字首字。
export function stageFallbackMarkup(actor = "", options = {}) {
  const portrait = stageFallbackPortrait(actor, options);
  const name = portrait.name;
  return `<img class="vl-image vl-stage-silhouette" src="${esc(portrait.file)}" alt="${esc(name || "通用人物剪影")}" draggable="false" data-fallback-variant="${esc(portrait.variant)}" data-fallback-age="${esc(portrait.age)}" data-fallback-gender="${esc(portrait.gender)}"${portrait.builtin ? ' data-fallback-builtin="1"' : ""} />${name ? `<span class="vl-fallback-name" aria-hidden="true"><b>${esc(name)}</b><i>立绘待补</i></span>` : ""}`;
}
