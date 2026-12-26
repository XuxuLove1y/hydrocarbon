// Lightweight procedural SFX. No audio assets, no network, no build step.
const STORAGE_KEY = "vmodel.sound.v1";
const DEFAULT_STATE = Object.freeze({ enabled: true, volume: 0.55 });
const listeners = new Set();

function loadState() {
  try {
    const raw = JSON.parse(localStorage.getItem(STORAGE_KEY) || "null");
    if (!raw || typeof raw !== "object") return { ...DEFAULT_STATE };
    return {
      enabled: raw.enabled !== false,
      volume: Math.max(0, Math.min(1, Number(raw.volume ?? DEFAULT_STATE.volume)))
    };
  } catch (_) {
    return { ...DEFAULT_STATE };
  }
}

let state = loadState();
let audio = null;
let noiseBuffer = null;
let initialized = false;
let lastPlayed = "";
let playCount = 0;
let lastPlayedAt = 0;
let tapSuppressedUntil = 0;

// 状态进入音效播放时，短暂压掉通用按钮 tap，避免盖住状态音。
export function suppressTap(duration = 220) {
  tapSuppressedUntil = Math.max(tapSuppressedUntil, Date.now() + Math.max(0, Number(duration) || 0));
}

function saveState() {
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(state)); } catch (_) {}
  listeners.forEach((listener) => { try { listener({ ...state }); } catch (_) {} });
  updateControls();
}

function notify() {
  listeners.forEach((listener) => { try { listener({ ...state }); } catch (_) {} });
}

function makeSpace(ctx, seconds = 1.7, decay = 3.4) {
  // 暗色房间混响：低通噪声脉冲，给短音效一点空间与体积，而不是干瘪的电子提示音。
  const length = Math.max(1, Math.floor(ctx.sampleRate * seconds));
  const buffer = ctx.createBuffer(2, length, ctx.sampleRate);
  const preDelay = Math.floor(ctx.sampleRate * 0.012);
  for (let channel = 0; channel < 2; channel += 1) {
    const data = buffer.getChannelData(channel);
    let dark = 0;
    for (let index = 0; index < length; index += 1) {
      const t = index / length;
      const white = Math.random() * 2 - 1;
      dark = dark * 0.74 + white * 0.26;
      data[index] = index < preDelay ? 0 : dark * Math.pow(1 - t, decay);
    }
  }
  return buffer;
}

function makeAudio() {
  if (audio) return audio;
  const Ctor = window.AudioContext || window.webkitAudioContext;
  if (!Ctor) return null;
  try {
    const ctx = new Ctor({ latencyHint: "interactive" });
    const master = ctx.createGain();
    // 总线上先加厚低频、压掉刺耳高频，再进压缩器与暗色混响。
    const lowShelf = ctx.createBiquadFilter();
    lowShelf.type = "lowshelf";
    lowShelf.frequency.value = 150;
    lowShelf.gain.value = 4.5;
    const highShelf = ctx.createBiquadFilter();
    highShelf.type = "highshelf";
    highShelf.frequency.value = 5200;
    highShelf.gain.value = -3.5;
    const compressor = ctx.createDynamicsCompressor();
    compressor.threshold.value = -18;
    compressor.knee.value = 20;
    compressor.ratio.value = 3.5;
    compressor.attack.value = 0.008;
    compressor.release.value = 0.28;
    master.gain.value = state.volume;
    master.connect(lowShelf);
    lowShelf.connect(highShelf);
    highShelf.connect(compressor);
    let wet = null;
    try {
      const convolver = ctx.createConvolver();
      convolver.buffer = makeSpace(ctx);
      wet = ctx.createGain();
      wet.gain.value = 0.1;
      highShelf.connect(convolver);
      convolver.connect(wet);
      wet.connect(compressor);
    } catch (_) {
      wet = null;
    }
    // 补偿低频为主的音色在感知上的响度损失，让“厚重”不是“变小声”。
    const makeup = ctx.createGain();
    makeup.gain.value = 1.8;
    compressor.connect(makeup);
    makeup.connect(ctx.destination);
    const buffer = ctx.createBuffer(1, Math.floor(ctx.sampleRate * 1.2), ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let index = 0; index < data.length; index += 1) data[index] = Math.random() * 2 - 1;
    noiseBuffer = buffer;
    audio = { ctx, master, compressor, lowShelf, highShelf, wet, makeup };
    return audio;
  } catch (_) {
    return null;
  }
}

function unlock() {
  const current = makeAudio();
  if (!current) return null;
  if (current.ctx.state === "suspended") current.ctx.resume().catch(() => {});
  return current;
}

function tone(now, { freq, endFreq = null, type = "sine", duration = 0.12, gain = 0.05, delay = 0, attack = 0.01 }) {
  if (!audio) return;
  const { ctx, master } = audio;
  const start = now + delay;
  const oscillator = ctx.createOscillator();
  const envelope = ctx.createGain();
  oscillator.type = type;
  oscillator.frequency.setValueAtTime(Math.max(1, freq), start);
  if (endFreq) oscillator.frequency.exponentialRampToValueAtTime(Math.max(1, endFreq), start + duration);
  envelope.gain.setValueAtTime(0.0001, start);
  envelope.gain.exponentialRampToValueAtTime(Math.max(0.0002, gain), start + Math.min(attack, duration * 0.5));
  envelope.gain.exponentialRampToValueAtTime(0.0001, start + duration);
  oscillator.connect(envelope);
  envelope.connect(master);
  oscillator.start(start);
  oscillator.stop(start + duration + 0.03);
}

function noise(now, { duration = 0.16, gain = 0.02, delay = 0, filterType = "lowpass", frequency = 500, q = 0.6, attack = 0.012, endFrequency = null } = {}) {
  if (!audio || !noiseBuffer) return;
  const { ctx, master } = audio;
  const start = now + delay;
  const source = ctx.createBufferSource();
  source.buffer = noiseBuffer;
  source.loop = true;
  const filter = ctx.createBiquadFilter();
  filter.type = filterType;
  filter.frequency.value = frequency;
  filter.Q.value = q;
  if (endFrequency) filter.frequency.exponentialRampToValueAtTime(Math.max(20, endFrequency), start + duration);
  const envelope = ctx.createGain();
  envelope.gain.setValueAtTime(0.0001, start);
  envelope.gain.exponentialRampToValueAtTime(Math.max(0.0002, gain), start + Math.min(attack, duration * 0.6));
  envelope.gain.exponentialRampToValueAtTime(0.0001, start + duration);
  source.connect(filter);
  filter.connect(envelope);
  envelope.connect(master);
  source.start(start);
  source.stop(start + duration + 0.03);
}

// 低频底层：正弦基频 + 弱三角泛音，小音箱上也能听见“落地”的重量。
function sub(now, { freq = 80, endFreq = null, duration = 0.3, gain = 0.06, delay = 0, attack = 0.015 } = {}) {
  tone(now, { freq, endFreq, type: "sine", duration, gain, delay, attack });
  tone(now, {
    freq: freq * 2,
    endFreq: endFreq ? endFreq * 1.45 : null,
    type: "triangle",
    duration: duration * 0.62,
    gain: gain * 0.2,
    delay,
    attack: attack * 1.15
  });
}

// 低通/带通空气层：代替高频噪点，提供纸、布、木、空间的质感。
function air(now, { duration = 0.4, gain = 0.014, frequency = 420, endFrequency = null, q = 0.5, delay = 0, attack = 0.14, filterType = "lowpass" } = {}) {
  noise(now, { duration, gain, frequency, endFrequency, q, delay, attack, filterType });
}

// 音色不再使用方波/锯齿与高音琶音；除 page 外，以 45–330Hz 的基频、慢起音、长尾音和低频噪声为主。
const SOUNDS = {
  tap: (now) => {
    sub(now, { freq: 150, endFreq: 104, duration: 0.1, gain: 0.05, attack: 0.005 });
    tone(now, { freq: 208, endFreq: 164, type: "triangle", duration: 0.065, gain: 0.016, attack: 0.004 });
    noise(now, { duration: 0.06, gain: 0.005, filterType: "bandpass", frequency: 760, q: 1.2, attack: 0.004 });
  },
  page: (now) => {
    // 翻页是最高频的玩家动作：只做两层轻薄的带通纸页摩擦，无 sub 低频、无音高扫频、无硬瞬态。
    // 上层略亮、短促（纸边），下层更暗、稍长（纸面回弹）；总增益刻意低于 tap 等 UI 提示音。
    air(now, { duration: 0.1, gain: 0.01, filterType: "bandpass", frequency: 1200, endFrequency: 1900, q: 1.0, attack: 0.02 });
    air(now, { duration: 0.16, gain: 0.009, filterType: "bandpass", frequency: 720, endFrequency: 500, q: 0.7, attack: 0.04, delay: 0.016 });
  },
  open: (now) => {
    sub(now, { freq: 96, endFreq: 126, duration: 0.32, gain: 0.055, attack: 0.025 });
    tone(now, { freq: 190, endFreq: 248, type: "triangle", duration: 0.24, gain: 0.013, delay: 0.02, attack: 0.035 });
    air(now, { duration: 0.3, gain: 0.014, frequency: 420, attack: 0.07 });
  },
  close: (now) => {
    sub(now, { freq: 132, endFreq: 72, duration: 0.32, gain: 0.05, attack: 0.015 });
    tone(now, { freq: 172, endFreq: 98, type: "triangle", duration: 0.22, gain: 0.014, attack: 0.02 });
    air(now, { duration: 0.24, gain: 0.01, frequency: 360, attack: 0.06 });
  },
  select: (now) => {
    sub(now, { freq: 106, endFreq: 92, duration: 0.18, gain: 0.042, attack: 0.01 });
    tone(now, { freq: 220, endFreq: 206, type: "triangle", duration: 0.13, gain: 0.02, attack: 0.012 });
    tone(now, { freq: 330, endFreq: 309, type: "sine", duration: 0.18, gain: 0.012, delay: 0.055, attack: 0.025 });
  },
  confirm: (now) => {
    sub(now, { freq: 82, endFreq: 70, duration: 0.4, gain: 0.06, attack: 0.014 });
    tone(now, { freq: 164.81, type: "triangle", duration: 0.32, gain: 0.026, delay: 0.02, attack: 0.025 });
    tone(now, { freq: 246.94, type: "sine", duration: 0.38, gain: 0.018, delay: 0.07, attack: 0.04 });
    air(now, { duration: 0.26, gain: 0.008, frequency: 620, attack: 0.06 });
  },
  cancel: (now) => {
    sub(now, { freq: 124, endFreq: 66, duration: 0.34, gain: 0.046, attack: 0.02 });
    tone(now, { freq: 180, endFreq: 108, type: "triangle", duration: 0.28, gain: 0.018, attack: 0.025 });
  },
  success: (now) => {
    sub(now, { freq: 65.41, duration: 0.95, gain: 0.058, attack: 0.05 });
    [130.81, 196, 261.63, 329.63].forEach((freq, index) => {
      tone(now, { freq, type: "sine", duration: 0.56 + index * 0.08, gain: 0.028 - index * 0.004, delay: index * 0.045, attack: 0.045 + index * 0.012 });
    });
    air(now, { duration: 0.95, gain: 0.01, frequency: 1100, q: 0.5, attack: 0.22 });
  },
  fail: (now) => {
    sub(now, { freq: 110, endFreq: 48, duration: 0.6, gain: 0.06, attack: 0.022 });
    tone(now, { freq: 146, endFreq: 74, type: "triangle", duration: 0.48, gain: 0.025, attack: 0.02 });
    tone(now, { freq: 138, endFreq: 70, type: "sine", duration: 0.44, gain: 0.022, delay: 0.03, attack: 0.03 });
    air(now, { duration: 0.5, gain: 0.012, frequency: 300, q: 0.5, attack: 0.09 });
  },
  scene: (now) => {
    sub(now, { freq: 48, endFreq: 66, duration: 1.65, gain: 0.082, attack: 0.28 });
    tone(now, { freq: 96, endFreq: 132, type: "triangle", duration: 1.45, gain: 0.022, delay: 0.02, attack: 0.36 });
    air(now, { duration: 1.55, gain: 0.022, frequency: 260, q: 0.45, attack: 0.4 });
    tone(now, { freq: 196, endFreq: 220, type: "sine", duration: 1.15, gain: 0.01, delay: 0.2, attack: 0.42 });
  },
  save: (now) => {
    sub(now, { freq: 94, endFreq: 68, duration: 0.34, gain: 0.052, attack: 0.012 });
    tone(now, { freq: 196, endFreq: 174.61, type: "triangle", duration: 0.24, gain: 0.024, attack: 0.018 });
    tone(now, { freq: 293.66, type: "sine", duration: 0.34, gain: 0.014, delay: 0.07, attack: 0.035 });
    noise(now, { duration: 0.18, gain: 0.008, filterType: "bandpass", frequency: 620, q: 1, attack: 0.012 });
  },
  load: (now) => {
    sub(now, { freq: 90, endFreq: 122, duration: 0.4, gain: 0.046, attack: 0.045 });
    tone(now, { freq: 146.83, endFreq: 196, type: "triangle", duration: 0.34, gain: 0.022, attack: 0.055 });
    air(now, { duration: 0.38, gain: 0.012, frequency: 560, q: 0.5, attack: 0.11 });
  },
  send: (now) => {
    air(now, { duration: 0.2, gain: 0.017, filterType: "bandpass", frequency: 640, endFrequency: 420, q: 0.8, attack: 0.025 });
    sub(now, { freq: 120, endFreq: 88, duration: 0.18, gain: 0.036, attack: 0.014 });
    tone(now, { freq: 220, endFreq: 266, type: "sine", duration: 0.2, gain: 0.012, attack: 0.025 });
  },
  receive: (now) => {
    sub(now, { freq: 100, duration: 0.28, gain: 0.042, attack: 0.014 });
    tone(now, { freq: 196, type: "triangle", duration: 0.24, gain: 0.022, attack: 0.02 });
    tone(now, { freq: 293.66, type: "sine", duration: 0.32, gain: 0.014, delay: 0.07, attack: 0.035 });
    air(now, { duration: 0.28, gain: 0.007, frequency: 700, attack: 0.08 });
  },
  notify: (now) => {
    sub(now, { freq: 82, duration: 0.55, gain: 0.042, attack: 0.02 });
    tone(now, { freq: 164.81, type: "sine", duration: 0.46, gain: 0.028, attack: 0.03 });
    tone(now, { freq: 246.94, type: "sine", duration: 0.54, gain: 0.018, delay: 0.06, attack: 0.055 });
    tone(now, { freq: 329.63, type: "sine", duration: 0.44, gain: 0.008, delay: 0.12, attack: 0.09 });
  },
  warning: (now) => {
    sub(now, { freq: 90, endFreq: 78, duration: 0.32, gain: 0.064, attack: 0.018 });
    tone(now, { freq: 135, endFreq: 120, type: "triangle", duration: 0.26, gain: 0.026, attack: 0.022 });
    sub(now, { freq: 86, endFreq: 74, duration: 0.38, gain: 0.056, delay: 0.24, attack: 0.018 });
    tone(now, { freq: 129, endFreq: 114, type: "triangle", duration: 0.3, gain: 0.023, delay: 0.24, attack: 0.022 });
    air(now, { duration: 0.42, gain: 0.009, frequency: 260, attack: 0.1 });
  },
  error: (now) => {
    sub(now, { freq: 96, endFreq: 52, duration: 0.52, gain: 0.064, attack: 0.018 });
    tone(now, { freq: 142, endFreq: 70, type: "triangle", duration: 0.44, gain: 0.03, attack: 0.018 });
    air(now, { duration: 0.28, gain: 0.012, frequency: 280, q: 0.5, attack: 0.04 });
  },
  dice: (now) => {
    [0, 0.075, 0.16, 0.25].forEach((delay, index) => {
      noise(now, { duration: 0.08, gain: 0.014 + index * 0.002, delay, filterType: "bandpass", frequency: 520 + index * 90, q: 1.4, attack: 0.005 });
      sub(now, { freq: 90 - index * 6, endFreq: 58, duration: 0.2, gain: 0.032 + index * 0.004, delay, attack: 0.008 });
    });
    air(now, { duration: 0.4, gain: 0.009, frequency: 300, q: 0.5, attack: 0.14, delay: 0.22 });
  },
  move: (now) => {
    sub(now, { freq: 78, endFreq: 47, duration: 0.4, gain: 0.064, attack: 0.018 });
    tone(now, { freq: 132, endFreq: 86, type: "triangle", duration: 0.26, gain: 0.018, attack: 0.025 });
    air(now, { duration: 0.3, gain: 0.014, frequency: 280, q: 0.5, attack: 0.05 });
  },
  maskPain: (now) => {
    sub(now, { freq: 82, endFreq: 45, duration: 0.52, gain: 0.09, attack: 0.008 });
    noise(now, { duration: 0.09, gain: 0.022, filterType: "bandpass", frequency: 760, q: 0.9, attack: 0.004 });
    tone(now, { freq: 190, endFreq: 104, type: "triangle", duration: 0.28, gain: 0.028, delay: 0.025, attack: 0.012 });
    air(now, { duration: 0.32, gain: 0.011, frequency: 320, q: 0.5, attack: 0.07 });
    tone(now, { freq: 318, endFreq: 216, type: "sine", duration: 0.22, gain: 0.012, delay: 0.12, attack: 0.035 });
  },
  maskCold: (now) => {
    sub(now, { freq: 72, endFreq: 54, duration: 1.1, gain: 0.055, attack: 0.09 });
    air(now, { duration: 0.96, gain: 0.02, filterType: "bandpass", frequency: 880, endFrequency: 600, q: 0.6, attack: 0.24 });
    tone(now, { freq: 392, endFreq: 293.66, type: "sine", duration: 0.9, gain: 0.019, delay: 0.05, attack: 0.14 });
    tone(now, { freq: 587.33, endFreq: 440, type: "sine", duration: 0.72, gain: 0.007, delay: 0.16, attack: 0.18 });
  },
  maskHeat: (now) => {
    sub(now, { freq: 60, endFreq: 92, duration: 1.22, gain: 0.07, attack: 0.18 });
    tone(now, { freq: 120, endFreq: 178, type: "triangle", duration: 1.02, gain: 0.025, attack: 0.2 });
    air(now, { duration: 0.94, gain: 0.018, filterType: "lowpass", frequency: 470, endFrequency: 640, q: 0.5, attack: 0.22 });
    air(now, { duration: 0.58, gain: 0.006, filterType: "bandpass", frequency: 1700, q: 1.2, attack: 0.14, delay: 0.22 });
  },
  maskSick: (now) => {
    sub(now, { freq: 86, endFreq: 63, duration: 1.12, gain: 0.07, attack: 0.07 });
    tone(now, { freq: 164, endFreq: 136, type: "sine", duration: 1, gain: 0.03, attack: 0.09 });
    tone(now, { freq: 174, endFreq: 144, type: "triangle", duration: 0.9, gain: 0.018, delay: 0.05, attack: 0.11 });
    air(now, { duration: 0.9, gain: 0.016, frequency: 320, q: 0.5, attack: 0.22 });
  },
  maskPressure: (now) => {
    sub(now, { freq: 52, endFreq: 36, duration: 1.02, gain: 0.095, attack: 0.065 });
    tone(now, { freq: 104, endFreq: 70, type: "triangle", duration: 0.88, gain: 0.028, delay: 0.04, attack: 0.09 });
    air(now, { duration: 0.94, gain: 0.016, frequency: 230, q: 0.5, attack: 0.2 });
    tone(now, { freq: 196, endFreq: 142, type: "sine", duration: 0.68, gain: 0.01, delay: 0.1, attack: 0.14 });
  },
  maskFatigue: (now) => {
    sub(now, { freq: 70, endFreq: 42, duration: 1.42, gain: 0.06, attack: 0.24 });
    tone(now, { freq: 130, endFreq: 80, type: "triangle", duration: 1.24, gain: 0.024, delay: 0.06, attack: 0.22 });
    air(now, { duration: 1.24, gain: 0.018, frequency: 420, q: 0.5, attack: 0.38 });
    tone(now, { freq: 196, endFreq: 128, type: "sine", duration: 0.9, gain: 0.01, delay: 0.22, attack: 0.28 });
  },
  // 场景级反馈音效：与角色 mask 音区分；全部低频+空气层，无尖锐高频。
  sceneQuake: (now) => {
    sub(now, { freq: 42, endFreq: 27, duration: 1.8, gain: 0.115, attack: 0.16 });
    air(now, { duration: 1.62, gain: 0.055, frequency: 130, endFrequency: 65, q: 0.6, attack: 0.2 });
    sub(now, { freq: 64, endFreq: 38, duration: 1.15, gain: 0.05, delay: 0.32, attack: 0.1 });
    noise(now, { duration: 0.75, gain: 0.02, delay: 0.18, filterType: "bandpass", frequency: 240, endFrequency: 140, q: 0.7, attack: 0.06 });
  },
  sceneImpact: (now) => {
    sub(now, { freq: 104, endFreq: 46, duration: 0.44, gain: 0.105, attack: 0.006 });
    noise(now, { duration: 0.16, gain: 0.038, filterType: "bandpass", frequency: 520, endFrequency: 240, q: 0.8, attack: 0.004 });
    tone(now, { freq: 176, endFreq: 74, type: "triangle", duration: 0.3, gain: 0.03, attack: 0.008 });
    air(now, { duration: 0.38, gain: 0.014, frequency: 300, q: 0.5, attack: 0.05 });
  },
  sceneExplosion: (now) => {
    sub(now, { freq: 58, endFreq: 24, duration: 1.6, gain: 0.13, attack: 0.012 });
    noise(now, { duration: 1.25, gain: 0.075, filterType: "lowpass", frequency: 1300, endFrequency: 140, q: 0.5, attack: 0.008 });
    air(now, { duration: 1.35, gain: 0.035, frequency: 320, endFrequency: 90, q: 0.6, attack: 0.04 });
    sub(now, { freq: 82, endFreq: 30, duration: 0.8, gain: 0.07, delay: 0.16, attack: 0.03 });
  },
  sceneGunshot: (now) => {
    noise(now, { duration: 0.22, gain: 0.07, filterType: "bandpass", frequency: 1500, endFrequency: 520, q: 0.6, attack: 0.002 });
    sub(now, { freq: 130, endFreq: 54, duration: 0.34, gain: 0.085, attack: 0.004 });
    air(now, { duration: 0.65, gain: 0.018, frequency: 420, q: 0.5, attack: 0.08 });
  },
  sceneCold: (now) => {
    sub(now, { freq: 68, endFreq: 50, duration: 1.9, gain: 0.05, attack: 0.3 });
    air(now, { duration: 1.85, gain: 0.028, filterType: "bandpass", frequency: 760, endFrequency: 480, q: 0.6, attack: 0.42 });
    tone(now, { freq: 392, endFreq: 293.66, type: "sine", duration: 1.7, gain: 0.012, delay: 0.1, attack: 0.36 });
    tone(now, { freq: 587.33, endFreq: 440, type: "sine", duration: 1.5, gain: 0.006, delay: 0.3, attack: 0.4 });
  },
  sceneHeat: (now) => {
    sub(now, { freq: 56, endFreq: 80, duration: 1.5, gain: 0.065, attack: 0.22 });
    air(now, { duration: 1.35, gain: 0.03, filterType: "lowpass", frequency: 430, endFrequency: 620, q: 0.5, attack: 0.28 });
    noise(now, { duration: 0.9, gain: 0.012, filterType: "bandpass", frequency: 1900, q: 1.0, attack: 0.2, delay: 0.2 });
  },
  sceneRain: (now) => {
    air(now, { duration: 1.9, gain: 0.036, filterType: "bandpass", frequency: 1100, endFrequency: 760, q: 0.5, attack: 0.28 });
    air(now, { duration: 1.6, gain: 0.02, filterType: "bandpass", frequency: 520, q: 0.6, attack: 0.3, delay: 0.12 });
    sub(now, { freq: 72, duration: 1.6, gain: 0.03, attack: 0.3 });
  },
  sceneDust: (now) => {
    air(now, { duration: 1.5, gain: 0.045, frequency: 320, endFrequency: 180, q: 0.5, attack: 0.22 });
    sub(now, { freq: 54, endFreq: 42, duration: 1.4, gain: 0.05, attack: 0.24 });
    noise(now, { duration: 0.7, gain: 0.018, delay: 0.1, filterType: "bandpass", frequency: 680, q: 0.6, attack: 0.1 });
  },
  sceneFire: (now) => {
    air(now, { duration: 1.7, gain: 0.04, filterType: "lowpass", frequency: 520, endFrequency: 380, q: 0.6, attack: 0.18 });
    sub(now, { freq: 64, endFreq: 52, duration: 1.5, gain: 0.055, attack: 0.16 });
    [0.08, 0.26, 0.42, 0.68].forEach((delay, index) => {
      noise(now, { duration: 0.1, gain: 0.014 - index * 0.002, delay, filterType: "bandpass", frequency: 1400 + index * 260, q: 1.4, attack: 0.008 });
    });
  },
  sceneDark: (now) => {
    sub(now, { freq: 46, endFreq: 38, duration: 1.6, gain: 0.07, attack: 0.24 });
    air(now, { duration: 1.5, gain: 0.022, frequency: 190, endFrequency: 120, q: 0.5, attack: 0.3 });
  },
  sceneAlarm: (now) => {
    [0, 0.34, 0.68].forEach((delay) => {
      sub(now, { freq: 118, endFreq: 92, duration: 0.24, gain: 0.07, delay, attack: 0.012 });
      tone(now, { freq: 236, endFreq: 184, type: "triangle", duration: 0.22, gain: 0.024, delay, attack: 0.015 });
    });
    air(now, { duration: 1.1, gain: 0.012, frequency: 420, q: 0.5, attack: 0.12 });
  },
  finish: (now) => {
    sub(now, { freq: 70, endFreq: 60, duration: 0.58, gain: 0.05, attack: 0.035 });
    tone(now, { freq: 164.81, type: "sine", duration: 0.52, gain: 0.026, delay: 0.02, attack: 0.045 });
    tone(now, { freq: 246.94, type: "sine", duration: 0.58, gain: 0.018, delay: 0.08, attack: 0.06 });
    tone(now, { freq: 329.63, type: "sine", duration: 0.56, gain: 0.01, delay: 0.14, attack: 0.08 });
  }
};

export function playSound(name, options = {}) {
  if (!state.enabled) return false;
  const current = unlock();
  if (!current) { lastPlayed = String(name || ""); lastPlayedAt = Date.now(); playCount += 1; return false; }
  if (current.ctx.state === "suspended") current.ctx.resume().catch(() => {});
  const sound = SOUNDS[name] || SOUNDS.tap;
  const now = current.ctx.currentTime + 0.005;
  try { sound(now, options); } catch (_) {}
  lastPlayed = String(name || "");
  lastPlayedAt = Date.now();
  playCount += 1;
  return true;
}

function updateControls(root = document) {
  if (!root || typeof root.querySelectorAll !== "function") return;
  root.querySelectorAll("[data-sound-toggle]").forEach((button) => {
    button.textContent = state.enabled ? "音效：开" : "音效：关";
    button.setAttribute("aria-pressed", String(state.enabled));
    button.classList.toggle("is-muted", !state.enabled);
    button.title = state.enabled ? "点击关闭音效" : "点击开启音效";
  });
  root.querySelectorAll("[data-sound-volume]").forEach((input) => {
    input.value = String(Math.round(state.volume * 100));
    input.setAttribute("aria-valuetext", Math.round(state.volume * 100) + "%");
  });
  root.querySelectorAll("[data-sound-volume-label]").forEach((label) => {
    label.textContent = Math.round(state.volume * 100) + "%";
  });
}

function toggle() {
  setEnabled(!state.enabled);
  if (state.enabled) playSound("notify");
  return state.enabled;
}

function setEnabled(enabled) {
  state = { ...state, enabled: Boolean(enabled) };
  if (!state.enabled) lastPlayed = "";
  saveState();
  notify();
  return state.enabled;
}

function setVolume(volume) {
  state = { ...state, volume: Math.max(0, Math.min(1, Number(volume) || 0)) };
  if (audio) audio.master.gain.setTargetAtTime(state.volume, audio.ctx.currentTime, 0.02);
  saveState();
  notify();
  return state.volume;
}

function onChange(listener) {
  if (typeof listener !== "function") return () => {};
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export const sfx = {
  play: playSound,
  unlock,
  toggle,
  setEnabled,
  setVolume,
  suppressTap,
  onChange,
  updateControls,
  get enabled() { return state.enabled; },
  get volume() { return state.volume; },
  get lastPlayed() { return lastPlayed; },
  get lastPlayedAt() { return lastPlayedAt; },
  get playCount() { return playCount; }
};

export function initSoundEffects() {
  if (initialized) return sfx;
  initialized = true;
  document.addEventListener("pointerdown", (event) => {
    if (event.button === 0) unlock();
  }, { capture: true, passive: true });
  document.addEventListener("keydown", (event) => {
    if (!event.ctrlKey && !event.metaKey && !event.altKey && String(event.key || "").toLowerCase() === "m" && !event.target.closest?.("input,textarea,select,[contenteditable='true']")) {
      toggle();
      return;
    }
    unlock();
  }, { capture: true, passive: true });
  document.addEventListener("click", (event) => {
    const toggleButton = event.target.closest?.("[data-sound-toggle]");
    if (toggleButton) {
      event.preventDefault();
      toggle();
      return;
    }
    if (event.target.closest?.("[data-sound-test]")) {
      playSound("success");
      return;
    }
    const control = event.target.closest?.("button,a,[role='button'],summary");
    if (!control || control.disabled || control.getAttribute("aria-disabled") === "true" || control.dataset.noSfx === "true") return;
    if (Date.now() < tapSuppressedUntil) return;
    playSound("tap");
  });
  document.addEventListener("input", (event) => {
    const range = event.target.closest?.("[data-sound-volume]");
    if (!range) return;
    setVolume(Number(range.value) / 100);
  });
  document.addEventListener("change", (event) => {
    if (!event.target.closest?.("[data-sound-volume]")) return;
    playSound("notify");
  });
  window.addEventListener("storage", (event) => {
    if (event.key !== STORAGE_KEY) return;
    state = loadState();
    if (audio) audio.master.gain.setTargetAtTime(state.volume, audio.ctx.currentTime, 0.02);
    updateControls();
    notify();
  });
  window.__coalSfx = {
    play: playSound,
    toggle,
    setEnabled,
    setVolume,
    unlock,
    suppressTap,
    updateControls,
    get enabled() { return state.enabled; },
    get volume() { return state.volume; },
    get lastPlayed() { return lastPlayed; },
    get playCount() { return playCount; }
  };
  updateControls();
  return sfx;
}
