export const QUALITY_MIN = 1;
export const QUALITY_MAX = 20;

export const DEFAULT_QUALITY_BANDS = [
  { min: 20, max: 20, label: "非常好", text: "体验非常好。", effects: [] },
  { min: 16, max: 19, label: "很好", text: "体验很好。", effects: [] },
  { min: 12, max: 15, label: "满意", text: "体验令人满意。", effects: [] },
  { min: 9, max: 11, label: "差强人意", text: "体验差强人意。", effects: [] },
  { min: 5, max: 8, label: "糟糕", text: "体验很糟糕。", effects: [] },
  { min: 1, max: 4, label: "极差", text: "体验极差。", effects: [] }
];

export function resolveQuality(quality, random = Math.random) {
  const rolls = [1 + Math.floor(Math.max(0, Math.min(0.999999, random())) * 10), 1 + Math.floor(Math.max(0, Math.min(0.999999, random())) * 10)];
  const base = rolls[0] + rolls[1];
  const modifier = Number(quality?.modifier) || 0;
  const floor = Math.max(1, Number(quality?.floor) || 1);
  const total = Math.max(floor, Math.min(20, base + modifier));
  const bands = Array.isArray(quality?.bands) && quality.bands.length ? quality.bands : DEFAULT_QUALITY_BANDS;
  const band = bands.find((entry) => total >= (Number(entry.min) || 1) && total <= (Number(entry.max) || 20)) || null;
  return {
    dice: rolls,
    base,
    modifier,
    floor,
    total,
    band: band ? { ...band, effects: Array.isArray(band.effects) ? band.effects : [] } : { min: total, max: total, label: "结果", text: "", effects: [] }
  };
}
