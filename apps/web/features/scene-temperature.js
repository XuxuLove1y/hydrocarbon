// 场景体感温度：状态面板实时显示。
// 来源优先级：本页明确温度 > 场景明确温度（同场景延续）> 当前环境遮罩推断 > 地点/场景基础温度。
// 纯函数、无 DOM；供 narrative-runtime 在翻页/遮罩切换时调用，便于单测。

const AMBIENT_BASE = { cold: -5, heat: 34, rain: 17, fire: 42 };
// 只有这些遮罩代表温度环境变化；尘雾/断电/警报不覆盖玩家已看到的明确温度。
const TEMP_MASKS = new Set(["cold", "heat", "rain", "fire"]);
const SHIFT_PATTERN = /(?:回暖|升温|降温|温度(?:回升|上升|下降|回落|骤降|骤升|正常)|气温(?:回升|上升|下降|回落|骤降|骤升)|变暖|变冷|不再寒冷|不再炎热|凉爽|凉快|暑气(?:消散|消退)|寒潮(?:过去|退去)|冷空气(?:过去|减弱)|暖气|取暖)/;

const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
const text = (value) => String(value ?? "");

export function temperatureBand(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return "normal";
  if (n <= 5) return "cold";
  if (n >= 30) return "hot";
  return "normal";
}

export function formatTemperature(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return "—";
  const rounded = Math.round(n);
  return `${rounded === 0 ? 0 : rounded}°C`;
}

function normalize(value) {
  // 负数按绝对值四舍五入（-7.5 → -8），避免零下区间均值向上偏暖。
  const n = value < 0 ? -Math.round(-value) : Math.round(value);
  return clamp(n === 0 ? 0 : n, -60, 70);
}

function parseNumber(raw) {
  const n = Number(String(raw).replace(/[−–—]/g, "-"));
  return Number.isFinite(n) ? n : null;
}

function rangeAverage(a, b) {
  const x = parseNumber(a);
  const y = parseNumber(b);
  if (x == null) return y;
  if (y == null) return x;
  return (x + y) / 2;
}

// 从文本里取“明确说出的温度”。优先零下/℃/°C/摄氏度；裸“度”需要温度语境，避免命中时间、日期、角度。
export function parseTemperatureFromText(value) {
  const raw = text(value);
  if (!raw.trim()) return null;
  const hits = [];
  const push = (index, temp) => {
    if (temp == null || !Number.isFinite(temp)) return;
    const rounded = normalize(temp);
    if (rounded < -60 || rounded > 70) return;
    hits.push({ index, value: rounded });
  };

  // 1) 零下 N 度 / 零下 N 到 M 度 / 零下 N 度到零下 M 度（负数；区间取平均）
  {
    const rangeSpans = [];
    const reRange = /零下\s*(\d{1,2})\s*(?:摄氏度|度|℃|°C)?\s*(?:到|至|~|～|—|–|-)\s*零下\s*(\d{1,2})\s*(?:摄氏度|度|℃|°C)/g;
    let m;
    while ((m = reRange.exec(raw))) {
      rangeSpans.push([m.index, m.index + m[0].length]);
      const a = parseNumber(m[1]);
      const b = parseNumber(m[2]);
      if (a != null && b != null) push(m.index, -(a + b) / 2);
    }
    const re = /零下\s*(\d{1,2})(?:\s*(?:到|至|~|～|—|–|-)\s*(?:零下\s*)?(\d{1,2}))?\s*(?:摄氏度|度|℃|°C)/g;
    while ((m = re.exec(raw))) {
      if (rangeSpans.some(([start, end]) => m.index >= start && m.index < end)) continue;
      const a = parseNumber(m[1]);
      const b = m[2] != null ? parseNumber(m[2]) : null;
      const magnitude = b != null ? (a + b) / 2 : a;
      push(m.index, magnitude == null ? null : -magnitude);
    }
  }
  // 2) 带符号/单位的温度：-12℃、12°C、12 摄氏度（区间取平均）
  {
    const re = /(-?\d{1,2})(?:\s*(?:到|至|~|～|—|–|-)\s*(-?\d{1,2}))?\s*(?:摄氏度|℃|°C)/g;
    let m;
    while ((m = re.exec(raw))) {
      if (m.index > 0 && raw[m.index - 1] === "零") continue; // 已由零下规则处理
      if (/零下\s*$/.test(raw.slice(Math.max(0, m.index - 4), m.index))) continue; // 零下8℃ 已由零下规则处理
      push(m.index, rangeAverage(m[1], m[2]));
    }
  }
  // 3) 裸“度”：必须有温度语境，且不是角度/经纬度等。
  {
    const re = /(?:零下\s*)?(-?\d{1,2})(?:\s*(?:到|至|~|～|—|–|-)\s*零下?\s*(-?\d{1,2}))?\s*度/g;
    let m;
    while ((m = re.exec(raw))) {
      if (/^零下/.test(m[0])) continue; // 已由“零下”规则处理，避免同一处重复计成 +N。
      const before = raw.slice(Math.max(0, m.index - 18), m.index);
      if (/零下[^。；;，,]{0,10}(?:到|至|~|～|—|–|-)\s*$/.test(before)) continue; // 零下 5 到 10 度：后半段由零下规则处理
      const after = raw.slice(m.index + m[0].length, m.index + m[0].length + 8);
      const angle = /(?:角|倾斜|坡|弧|经|纬|折|旋|转|弯|斜|温标|刻)[^。；，,]{0,5}$/.test(before);
      if (angle) continue;
      const negative = /零下\s*$/.test(before);
      const cue = /(?:气温|温度|室温|体感|天气|零下|摄氏|寒冷|严寒|酷热|炎热|好冷|很冷|太冷|冷得|冻得|好热|很热|太热|热得|闷热|燥热|温暖|凉爽|凉快|升到|降到|回升|下降|骤降|高达|低至)/.test(before)
        || /^(?:左右|上下|以下|以上|多|出头)/.test(after)
        || negative;
      if (!cue) continue;
      const a = parseNumber(m[1]);
      const b = m[2] != null ? parseNumber(m[2]) : null;
      let avg = b != null ? (a + b) / 2 : a;
      if (negative && avg != null) avg = -Math.abs(avg);
      push(m.index, avg);
    }
  }
  if (!hits.length) return null;
  hits.sort((a, b) => a.index - b.index);
  return hits[hits.length - 1].value;
}

const MATERIAL_HEAT_RE = /(?:耐|抗)高温|高温(?:胶带|绝缘|合金|陶瓷|塑料|材料|导线|电线|线缆|线材|布|膜|密封|涂层|胶|垫|润滑|焊|作业|防护|设备|零件|部件|传感器|电池|元件|管路|阀门)/g;
export function ambientTemperature(mask, contextText = "") {
  const key = text(mask);
  const hay = text(contextText).replace(MATERIAL_HEAT_RE, "");
  if (!Object.prototype.hasOwnProperty.call(AMBIENT_BASE, key)) return null;
  // 尘雾/断电/警报本身不代表温度变化：沿用场景基础温度（或已有明确温度）。
  if (key === "cold") {
    if (/(?:极寒|严寒|酷寒|零下|冰点|暴雪|雪原|冰原|冰窖|冰库|冷库|冷冻|冷藏)/.test(hay)) return -12;
    if (/(?:结霜|结冰|霜冻|冰霜|寒风|冷风|风雪|大雪|积雪|飘雪|下雪|冷雨)/.test(hay)) return -4;
    return AMBIENT_BASE.cold;
  }
  if (key === "heat") {
    if (/(?:酷热|高温|烈日|暴晒|沙漠|戈壁|熔炉|火山|热浪)/.test(hay)) return 38;
    return AMBIENT_BASE.heat;
  }
  if (key === "rain") {
    if (/(?:冷雨|冰雨|雨夹雪)/.test(hay)) return 9;
    if (/(?:闷热|雷雨|暴雨)/.test(hay)) return /闷热/.test(hay) ? 24 : 15;
    return AMBIENT_BASE.rain;
  }
  return AMBIENT_BASE[key];
}

export function baseTemperature({ location = "", sceneText = "" } = {}) {
  const hay = `${text(location)} ${text(sceneText)}`;
  if (/(?:冷库|冰库|冰窖|冰原|雪原|雪山|冰川|冰湖|寒潭)/.test(hay)) return -8;
  if (/(?:沙漠|戈壁|火山|熔炉|炼钢|锅炉房)/.test(hay)) return 36;
  if (/(?:雪地|雪中|暴雪|风雪|寒冬)/.test(hay)) return -3;
  if (/(?:雨中|雨里|暴雨|大雨|街道|街头|码头|甲板|室外|户外|荒野|野外|广场|港口)/.test(hay)) return 16;
  if (/(?:宿舍|室内|房间|办公室|走廊|舰内|舱|车厢|教室|大厅|仓库)/.test(hay)) return 22;
  return 21;
}

// 每页/遮罩变化后调用，返回新的温度状态；previous 让同场景的“明确温度”延续到后续页。
export function resolveSceneTemperature({ pageText = "", sceneText = "", location = "", sceneKey = "", mask = "", previous = null } = {}) {
  const prev = previous && typeof previous === "object" ? previous : {};
  const scene = text(sceneKey);
  const sameScene = Boolean(scene) && scene === text(prev.sceneKey);
  const pageExplicit = parseTemperatureFromText(pageText);
  const sceneExplicit = sameScene ? null : parseTemperatureFromText(sceneText);
  const currentMask = text(mask);
  const previousMask = text(prev.mask);
  const shifted = SHIFT_PATTERN.test(text(pageText));

  let explicit = null;
  let explicitSource = "";
  if (sameScene) {
    if (prev.explicit != null) {
      explicit = Number(prev.explicit);
      explicitSource = text(prev.explicitSource) || "page";
    }
  } else if (sceneExplicit != null) {
    explicit = sceneExplicit;
    explicitSource = "scene";
  }
  if (pageExplicit != null) {
    explicit = pageExplicit;
    explicitSource = "page";
  } else if (shifted) {
    explicit = null;
    explicitSource = "";
  } else if (sameScene && currentMask !== previousMask && currentMask && TEMP_MASKS.has(currentMask)) {
    // 遮罩换到新的温度环境（如低温→暴雨）：旧的“本页明确温度”不再代表当前体感。
    if (explicitSource === "page") { explicit = null; explicitSource = ""; }
  } else if (sameScene && !currentMask && TEMP_MASKS.has(previousMask) && explicitSource === "page") {
    // 温度环境解除（如雨停/回暖）：本页没给新数值时回到基础/遮罩温度。
    explicit = null;
    explicitSource = "";
  }

  // 同一场景、同一遮罩下，上一页由遮罩推断出的温度继续沿用（避免“暴雨/雨”措辞变化导致小波动）。
  const carryAmbient = sameScene && currentMask && currentMask === previousMask && prev.source === "ambient" && Number.isFinite(Number(prev.value))
    ? Number(prev.value)
    : null;
  let value;
  let source;
  if (explicit != null && Number.isFinite(explicit)) {
    value = explicit;
    source = explicitSource === "scene" ? "explicit-scene" : "explicit";
  } else if (currentMask) {
    const inferred = carryAmbient != null ? carryAmbient : ambientTemperature(currentMask, `${pageText} ${sceneText}`);
    if (inferred != null) {
      value = inferred;
      source = "ambient";
    }
  }
  if (value == null) {
    value = baseTemperature({ location, sceneText });
    source = "base";
  }
  const normalized = normalize(value);
  return {
    value: normalized,
    label: formatTemperature(normalized),
    band: temperatureBand(normalized),
    source,
    explicit: explicit != null && Number.isFinite(explicit) ? explicit : null,
    explicitSource,
    sceneKey: scene,
    mask: currentMask
  };
}
