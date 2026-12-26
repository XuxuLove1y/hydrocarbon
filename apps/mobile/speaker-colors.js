// 说话人 / 旁白点名颜色：保留色（粉、粉紫、淡紫）只给“已知女性”角色；
// 男性与未知性别（含未推断出性别的通用 NPC）永远不会拿到保留色，避免“男性 NPC 配粉色文本”。
export const SPEAKER_PALETTE = ["#8fd3e8", "#f2a7b8", "#e9c98f", "#b8c9f2", "#a9d8b5", "#e6b8d8", "#c9b8e8", "#f0b99c", "#9ed6cf", "#d8cba6"];
export const SPEAKER_RESERVED_COLORS = new Set(["#f2a7b8", "#e6b8d8", "#c9b8e8"]);
export const SPEAKER_GENERAL_PALETTE = SPEAKER_PALETTE.filter((color) => !SPEAKER_RESERVED_COLORS.has(color));

export function normalizeSpeakerGender(value) {
  const raw = String(value || "").trim().toLowerCase();
  if (!raw) return "";
  if (/^(male|m|man|boy|男|男性|男人|男孩|少年|先生|他)$/.test(raw)) return "male";
  if (/^(female|f|woman|girl|女|女性|女人|女孩|少女|女士|她)$/.test(raw)) return "female";
  return "";
}

export function hashSpeakerName(name) {
  const raw = String(name || "").trim() || "未知";
  let hash = 2166136261;
  for (let i = 0; i < raw.length; i += 1) { hash ^= raw.charCodeAt(i); hash = Math.imul(hash, 16777619); }
  return hash >>> 0;
}

export function speakerColorFor(name, gender = "") {
  const hash = hashSpeakerName(name);
  const picked = SPEAKER_PALETTE[hash % SPEAKER_PALETTE.length];
  if (!SPEAKER_RESERVED_COLORS.has(picked)) return picked;
  // 保留色：只有已知女性可用；男性/未知回退到通用色板（仍按名字稳定）。
  if (normalizeSpeakerGender(gender) === "female") return picked;
  return SPEAKER_GENERAL_PALETTE[hash % SPEAKER_GENERAL_PALETTE.length];
}
