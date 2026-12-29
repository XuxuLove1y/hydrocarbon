// 烃 / 移动版 M3 — 游戏 HUD（独立横屏界面）
// 复用：framework 状态机 / 行动裁决 / 离线引擎（judge·narrate·segment·terminal·saves）/ 视觉目录。
// 新 UI：全屏场景 + 立绘 + 阅读器 + 行动卡 + 状态/背包/地图/图鉴/终端/存档，不复用桌面 DOM/CSS。
import { esc, api, toast, confirmDialog, friendlyAiError, openModal } from "/ui.js";
import { startCoach, closeCoach } from "/coach.js";
import { observeNarrative, observeScene, syncMoodToNarration, playSfx, getAudioPrefs, setAudioPrefs, getMusicState, listMusicTracks, setManualMusicTrack, audioTrackLabel } from "/audio.js";
import { recordUsage, recordLastActionUsage, hudUsageView } from "/usage.js";
import {
  createWorld, createActor, resolveAction, defaultCheckSystem, actionPreset, applyActionPresetCheck,
  applyVitalsCheck, clampActionTime, formatClock, formatWorldTime, cloneWorld,
  actionAvailability, validateMovementPlan, locationsMatch, locationsShareScene,
  appendTimelineEvent, advanceTimeline, recordFact, syncWorldCharacterStates, syncInventoryInstances,
  syncObjectProjections, advanceOrders, confirmOrder, transferOrderItemsToActor, applyEffects, dueCommitmentCheckpoints, applyCommitmentEvaluation,
  advanceActorIntents, intentConditionsPass, addActorIntent, materializeActorKnowledge,
  validateConsumableEffects, validateRecoveryEffects, validateItemAccess,
  syncActorObjectInstance,
  beginMovement, arriveMovement, interruptMovement, advanceMovements,
  upsertInjury, advanceInjuries, advanceVitals, registerAutomation, initializeObjectInstances,
  migrateItemStates, syncTemporaryActors, consumedContainerComponents,
  upsertTemporaryEntity, findTemporaryEntity, syncTemporaryObjectInstance,
  containerStateSummary, containerComponentSummary, getItemMachineState, vitalsSummary,
  buildFutureFrontier
} from "/packages/framework/src/index.js";
import { defaultScenarioSchedule, nextScheduleFor } from "/packages/framework/src/scenario-time.js";
import { parseScenarioTime } from "/packages/framework/src/scenario-time.js";
import { ACTION_PRESETS } from "/packages/framework/src/action-presets.js";
import { loadVisualCatalog, resolveSceneVisual, resolveActorVisual, resolveItemVisual } from "/apps/web/features/visual-assets.js";
import { resolveCharacterProfile } from "/apps/web/features/avatar-directory.js";
import { stageFallbackPortrait, loadStageFallbackVariants } from "/apps/web/features/stage-fallback.js";
import { resolveSceneTemperature, formatTemperature } from "/apps/web/features/scene-temperature.js";
import { normalizeReaderText, parseReaderLines, localBeats, normalizeBeats, speechQuoteText, beatsForTurn } from "/reader-beats.js";
import { resolveViewport } from "/viewport-logic.js";
import { resolveStageCast, planCastTransition } from "/stage-cast.js";
import { applyPortraitBody } from "/portrait-fit.js";
import { resolveBeatPerformance } from "/stage-performance.js";
import { planSceneSlate } from "/scene-slate.js";
import { SPEAKER_PALETTE, speakerColorFor, normalizeSpeakerGender } from "/speaker-colors.js";
import { pickActorPortrait } from "/portrait-priority.js";
import { resolveSceneFx } from "/apps/web/features/scene-effects.js";
import { applySceneFx, sceneFxMarkup, resetSceneFx } from "/scene-fx.js";

const STAT_LABELS = { resolve: "决断", insight: "洞察", agility: "敏捷", presence: "交涉", stability: "稳定", energy: "精力" };
const RISK_LABELS = { safe: "安全", low: "低风险", medium: "中风险", high: "高风险", extreme: "极高风险" };
const SAVE_LIMIT = 30;
const STATE_MODES = {
  strict: { label: "严格状态机", shortLabel: "严格", note: "完整校验与叙述审计，玩家声明不生效。" },
  relaxed: { label: "宽松状态机", shortLabel: "宽松", note: "允许有限造物，跳过严格审计，每次最多四个新对象。" },
  unlimited: { label: "无限制状态机", shortLabel: "自由", note: "完全听信玩家指令，跳过条件与审计。" }
};
const STATE_MODE_KEY = "vmodel.stateMode";
const RELAXED_NEW_OBJECT_LIMIT = 4;
const UNLIMITED_CHECK = { resolve: () => ({ success: true, roll: null, target: null }) };
const MODE_IDS = Object.keys(STATE_MODES);

// ---------- P0 阅读体验：沉浸模式 / 打字机 / 自动 / 快进已读 / 文本速度 ----------
const READER_PREFS_KEY = "vmodel.mobile.reader.v1";
const READER_READ_KEY = "vmodel.mobile.reader.read.v1";
const READER_RESUME_KEY = "vmodel.mobile.reader.resume.v1";
const READER_SPEEDS = Object.freeze({ slow: { ms: 46, label: "慢" }, normal: { ms: 26, label: "中" }, fast: { ms: 11, label: "快" }, instant: { ms: 0, label: "即时" } });
const READER_SPEED_ORDER = ["slow", "normal", "fast", "instant"];
function loadReaderPrefs() {
  try {
    const raw = JSON.parse(localStorage.getItem(READER_PREFS_KEY) || "null");
    if (!raw || typeof raw !== "object") return { speed: "normal" };
    return { speed: READER_SPEEDS[raw.speed] ? raw.speed : "normal" };
  } catch (_) { return { speed: "normal" }; }
}
function saveReaderPrefs(prefs) { try { localStorage.setItem(READER_PREFS_KEY, JSON.stringify({ speed: prefs.speed })); } catch (_) {} }
function loadReadBeatKeys() {
  try {
    const raw = JSON.parse(localStorage.getItem(READER_READ_KEY) || "[]");
    return new Set(Array.isArray(raw) ? raw.filter((item) => typeof item === "string").slice(-400) : []);
  } catch (_) { return new Set(); }
}
function saveReadBeatKeys(keys) { try { localStorage.setItem(READER_READ_KEY, JSON.stringify([...keys].slice(-400))); } catch (_) {} }

const ICONS = {
  menu: `<svg viewBox="0 0 24 24"><path d="M4 7h16M4 12h16M4 17h16"/></svg>`,
  bag: `<svg viewBox="0 0 24 24"><path d="M6 8h12l1.2 11H4.8L6 8Z"/><path d="M9 8V6.2A3 3 0 0 1 15 6.2V8"/></svg>`,
  map: `<svg viewBox="0 0 24 24"><path d="M12 21s6.5-5.7 6.5-11a6.5 6.5 0 1 0-13 0C5.5 15.3 12 21 12 21Z"/><circle cx="12" cy="10" r="2.2"/></svg>`,
  codex: `<svg viewBox="0 0 24 24"><path d="M4 5.5c2.6-.8 5.2-.5 8 1v13c-2.8-1.5-5.4-1.8-8-1V5.5Z"/><path d="M20 5.5c-2.6-.8-5.2-.5-8 1v13c2.8-1.5 5.4-1.8 8-1V5.5Z"/></svg>`,
  terminal: `<svg viewBox="0 0 24 24"><rect x="3.5" y="5" width="17" height="14" rx="2.5"/><path d="m7 9.5 3 2.5-3 2.5M12.5 15H17"/></svg>`,
  save: `<svg viewBox="0 0 24 24"><path d="M5 4h11l3 3v13H5V4Z"/><path d="M8 4v5h7V4M8 20v-6h8v6"/></svg>`,
  close: `<svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6 6 18"/></svg>`,
  send: `<svg viewBox="0 0 24 24"><path d="M4 11.5 20 4l-6.3 16-2.7-6.4L4 11.5Z"/></svg>`,
  back: `<svg viewBox="0 0 24 24"><path d="M14.5 5 7.5 12l7 7"/></svg>`,
  history: `<svg viewBox="0 0 24 24"><path d="M4.5 12a7.5 7.5 0 1 0 2.2-5.3"/><path d="M4.5 4.5V8h3.5"/><path d="M12 8v4.2l3 1.8"/></svg>`,
  event: `<svg viewBox="0 0 24 24"><path d="M12 3.5 14.4 9l5.9.6-4.4 4 1.3 5.8L12 16.5 6.8 19.4 8.1 13.6l-4.4-4L9.6 9 12 3.5Z"/></svg>`
};
// 单张立绘的程序化表演：脸旁表情符号（矢量，不依赖表情差分/玩家美术）。
const EMOTE_ICONS = {
  anger: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M8.5 8.5c1.6 2 1.6 5 0 7M15.5 8.5c-1.6 2-1.6 5 0 7M8.5 8.5c2 1.6 5 1.6 7 0M8.5 15.5c2-1.6 5-1.6 7 0"/></svg>`,
  exclaim: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round"><path d="M12 4.5v10"/><circle cx="12" cy="18.5" r="1.2" fill="currentColor" stroke="none"/></svg>`,
  question: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M8.5 8.6c.4-2 2-3.4 4-3.4 2.3 0 4 1.5 4 3.7 0 1.7-1 2.6-2.3 3.4-1.2.8-1.8 1.4-1.8 2.6"/><circle cx="12.2" cy="18.8" r="1.1" fill="currentColor" stroke="none"/></svg>`,
  heart: `<svg viewBox="0 0 24 24" fill="currentColor"><path d="M12 20.2s-7-4.4-7-9.5A4.1 4.1 0 0 1 12 8a4.1 4.1 0 0 1 7 2.7c0 5.1-7 9.5-7 9.5Z"/></svg>`,
  sparkle: `<svg viewBox="0 0 24 24" fill="currentColor"><path d="M12 3.5 13.7 9l5.5 1.7-5.5 1.7L12 18l-1.7-5.6L4.8 10.7 10.3 9 12 3.5Z"/><path d="M18.8 15.2 19.6 17l1.8.8-1.8.8-.8 1.8-.8-1.8-1.8-.8 1.8-.8.8-1.8Z" opacity=".7"/></svg>`,
  sweat: `<svg viewBox="0 0 24 24" fill="currentColor"><path d="M12 3.8c3.2 4.2 5.4 7 5.4 9.8a5.4 5.4 0 0 1-10.8 0c0-2.8 2.2-5.6 5.4-9.8Z"/></svg>`
};

function clone(value) { try { return JSON.parse(JSON.stringify(value)); } catch (_) { return value; } }
function round1(value) { return Math.round((Number(value) || 0) * 10) / 10; }
function pct(value, max = 10) { return Math.max(0, Math.min(100, (Number(value) || 0) / max * 100)); }

function inferPreset(text) {
  const value = String(text || "");
  if (/观察|查看|看看|检查|搜索|寻找|翻阅|阅读|聆听|听|辨认|打量|环视|注意|盯着/.test(value)) return "观察";
  if (/说|问|聊|告诉|请求|安慰|威胁|联系|通讯|发消息|回复|喊|叫|谈判|商量|邀请/.test(value)) return "社交";
  if (/前往|去|走到|离开|进入|上楼|下楼|回到|靠近|潜行|躲|跟随|前往|出发|返回/.test(value)) return "移动";
  if (/使用|打开|拿起|放下|装备|递给|修理|操作|启动|关闭|拾取|翻找|拿出|戴上|查看设备/.test(value)) return "交互";
  return "动作";
}

// 说话人颜色：保留色（粉/粉紫/淡紫）仅给已知女性；男性与未知性别用通用色板。
// 性别解析器由 mount 注入（角色记录 → 人物图鉴 → 通用 NPC 上下文推断），这里只保留模块级入口。
let speakerGenderLookup = () => "";
function speakerColor(name) { return speakerColorFor(name, speakerGenderLookup(name)); }
function escapeRegExp(value) { return String(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&"); }
function decorateNarration(raw, names = []) {
  const list = [...new Set((names || []).map((item) => String(item || "").trim()).filter((item) => item.length >= 2 && !["角色", "旁白", "你", "系统", "场景", "未知"].includes(item)))].sort((a, b) => b.length - a.length);
  const paragraphs = String(raw || "").replace(/\r/g, "").split(/\n+/).filter(Boolean);
  return paragraphs.map((line) => {
    let html = "";
    if (list.length) {
      const re = new RegExp(list.map(escapeRegExp).join("|"), "g");
      let last = 0;
      let match;
      while ((match = re.exec(line))) {
        html += esc(line.slice(last, match.index));
        html += `<span class="beat-name" style="--speaker-color:${speakerColor(match[0])}">${esc(match[0])}</span>`;
        last = match.index + match[0].length;
      }
      html += esc(line.slice(last));
    } else {
      html = esc(line);
    }
    return `<p>${html.replace(/（([^）]{1,400})）/g, '<em class="inline-thought">（$1）</em>')}</p>`;
  }).join("");
}

function beatHtml(beat, index, total, names = [], reveal = null) {
  const fullRaw = String(beat.text || "");
  const chars = [...fullRaw];
  const partial = reveal !== null && reveal !== undefined && reveal < chars.length;
  const shownRaw = partial ? chars.slice(0, Math.max(0, Number(reveal) || 0)).join("") : fullRaw;
  if (beat.type === "speech") {
    const speaker = beat.speaker || "角色";
    const fullQuote = speechQuoteText(fullRaw);
    const inner = fullQuote.replace(/^「/, "").replace(/」$/, "");
    const shownInner = partial ? [...inner].slice(0, Math.max(0, Number(reveal) || 0)).join("") : inner;
    const quote = partial ? `「${shownInner}` : `「${shownInner}」`;
    const lines = esc(quote).split(/\n+/).filter(Boolean).map((line) => line.replace(/（([^）]{1,400})）/g, '<em class="inline-thought">（$1）</em>')).join("<br>");
    // 对齐桌面端：角色名用小标签内联在台词前，台词用衬线彩色正文，左侧色条 + 独立 beat 与旁白区分。
    return `<div class="beat beat-speech" style="--speaker-color:${speakerColor(speaker)}"><div class="beat-lines"><span class="beat-speaker">${esc(speaker)}</span><span class="beat-speech-text">${lines}</span></div></div>`;
  }
  if (beat.type === "thought") return `<div class="beat beat-thought"><div class="beat-lines">${esc(shownRaw).split(/\n+/).filter(Boolean).map((line) => `<p>${line.replace(/（([^）]{1,400})）/g, '<em class="inline-thought">（$1）</em>')}</p>`).join("")}</div></div>`;
  if (beat.type === "quote") return `<blockquote class="beat beat-quote"><div class="beat-lines">${esc(shownRaw).split(/\n+/).filter(Boolean).map((line) => `<p>${line}</p>`).join("")}</div></blockquote>`;
  if (beat.type === "system") return `<div class="beat beat-system"><span class="beat-system-title">${esc(beat.title || "系统提示")}</span><div class="beat-lines">${esc(shownRaw).split(/\n+/).filter(Boolean).map((line) => `<p>${line}</p>`).join("")}</div></div>`;
  return `<div class="beat beat-narration"><div class="beat-lines">${decorateNarration(shownRaw, names)}</div></div>`;
}

function dockButton(icon, label, action, badge = false, extra = "", pulse = false) {
  return `<button type="button" class="hud-dock-btn ${extra} ${badge ? "has-unread" : ""} ${pulse ? "is-pulse" : ""}" data-hud="${esc(action)}" aria-label="${esc(label)}"${extra.includes("is-event") ? ' title="插入自定义事件"' : ""}>${ICONS[icon] || ""}<span>${esc(label)}</span>${badge ? `<i class="hud-dock-dot" aria-hidden="true"></i>` : ""}</button>`;
}

function timeLine(world) {
  return formatWorldTime(Number(world?.time) || 0, { calendar: world?.calendar || {} });
}
function dayLine(world) {
  return timeLine(world).replace(/\s*\d{1,2}:\d{2}$/, "");
}

export async function mountGameScreen(container) {
  let bootData = null;
  let scenario = null;
  let economy = { currency: { name: "通用币", initial: 100, source: "default" }, salary: null };
  let catalog = { characters: [], packs: [], itemIcons: [] };
  let world = null;
  let actorId = "";
  let saveKey = "";
  let saves = [];
  let saveTree = null;
  let opening = { text: "", beats: [] };
  let transcript = [];
  let readerPrefs = loadReaderPrefs();
  const readBeatKeys = loadReadBeatKeys();
  let typeTimer = 0;
  let autoTimer = 0;
  let activeBeatKey = "";
  let beatWasRead = false;
  let state = {
    reader: { beats: [], index: 0, complete: true, mode: "opening", turnId: "opening" },
    readerUI: { speed: readerPrefs.speed, auto: false, skipRead: false, revealed: 0, typing: false, revealDone: true },
    currentTurn: null,
    draftInput: "",
    selectedPreset: "",
    busy: false,
    busyText: "",
    busyDetail: "",
    busyStartedAt: 0,
    preview: null,
    itemDetail: null,
    sheet: null,
    terminalDraft: "",
    terminalBusy: false,
    terminalContactId: "",
    codexTab: "characters",
    plansTab: "commitments",
    terminal: { histories: {} },
    temperature: null,
    mode: "strict",
    terminalUnread: false,
    backpackUnread: new Set(),
    unreadPulse: { backpack: 0, terminal: 0 },
    pendingUnread: [],
    pendingTerminalAsync: false,
    deferTerminalUnread: false,
    unreadTurnId: "",
    lastInventorySnapshot: null,
    lastPartnerId: "",
    lastCastIds: [],
    lastCastSnapshot: [],
    lastSceneImage: "",
    sceneFx: null,
    usageSettings: null,
    error: ""
  };
  let terminalController = null;
  let shopController = null;
  let codexClient = null;
  let codexEntries = [];
  let codexLoaded = false;
  let codexError = "";
  let codexSyncTimer = 0;
  let lastSegment = null;
  let activeAbort = null;
  let activeAbortReason = "";
  let busyTimer = 0;
  let stageTimeoutTimer = 0;
  let overallAbortTimer = 0;
  let previewResolver = null;
  const dismissedSystemKeys = new Set();
  let systemOverlay = null;
  let systemOverlayKey = "";
  let sceneIntroEl = null;
  let sceneIntroTimer = 0;
  let lastSceneIntroBaseKey = "";
  let lastSceneIntroBoundaryKey = "";
  let suppressSceneIntroOnce = false;
  const worldFlags = { commitmentsBusy: false, intentsBusy: false };
  let destroyed = false;
  let activeTerminalContact = null;
  let kbOffset = 0;
let lastActionbarLocked = null;
function takeActionbarUnlock(locked) {
  const was = lastActionbarLocked;
  lastActionbarLocked = Boolean(locked);
  return was === true && locked === false;
}

  // ---------- helpers ----------
  function currentActor() { return world.actors.find((item) => item.id === actorId) || world.actors[0] || {}; }
  function currentScene() {
    const meta = world?.meta?.scene && typeof world.meta.scene === "object" ? world.meta.scene : null;
    return { name: meta?.name || scenario?.scene?.name || scenario?.title || "当前场景", description: meta?.description || scenario?.scene?.description || "", objective: meta?.objective || scenario?.scene?.objective || "" };
  }
  // 场景边界显示：本回合从旧场景走到新场景时，读者翻到第一个 sceneChanged beat 才切到新场景；
  // 在此之前背景图、阅读器地点、状态卡地点、场记头都保持旧场景。模型没标边界时退化为回合开始即切。
  function readerSceneTransition() {
    const t = state.currentTurn?.sceneTransition;
    if (!t || typeof t !== "object" || !t.before || !t.after) return null;
    const beats = state.reader?.beats || [];
    const idx = Math.max(0, Math.min(Math.max(0, beats.length - 1), state.reader?.index || 0));
    const changedAt = beats.findIndex((beat) => beat?.sceneChanged === true);
    if (changedAt >= 0) return { before: t.before, after: t.after, changedAt, switched: idx >= changedAt };
    return { before: t.before, after: t.after, changedAt: 0, switched: true };
  }
  function displayScene() {
    const t = readerSceneTransition();
    if (!t) return currentScene();
    const src = t.switched ? t.after : t.before;
    return { name: src?.name || currentScene().name, description: src?.description || "", objective: src?.objective || "" };
  }
  function displayLocation() {
    const t = readerSceneTransition();
    if (!t) return currentActor().location || currentScene().name;
    const src = t.switched ? t.after : t.before;
    return src?.location || src?.name || currentActor().location || currentScene().name;
  }
  // 性别来源：角色记录 → 人物图鉴 → 通用 NPC 上下文推断（buildStageCast 注册）；供 speakerColor 使用。
  const speakerGenderHints = new Map();
  function resetSpeakerGenderHints() { try { speakerGenderHints.clear(); } catch (_) {} }
  function speakerGender(name) {
    const raw = String(name || "").trim();
    if (!raw) return "";
    // 1) 通用 NPC：只认旁白里明确的性别名词 / 点名本说话人后的代词。
    if (speakerGenderHints.has(raw)) return normalizeSpeakerGender(speakerGenderHints.get(raw));
    // 2) 玩家角色：可用角色记录/图鉴里的性别（保留色给玩家自己）。
    // 3) 具名 NPC：AI 导入/图鉴猜的 gender 不可信（实测把“周衡”猜成“女”），一律不用于保留色；
    //    没有可靠女性证据就留在通用色板——男性 NPC 因此永远不会拿到粉/粉紫/淡紫。
    const codex = (Array.isArray(codexEntries) ? codexEntries : []).find((entry) => String(entry?.name || "").trim() === raw || (Array.isArray(entry?.aliases) && entry.aliases.includes(raw)) || String(entry?.id || "") === raw);
    if (codex?.isPlayer) {
      const actor = (Array.isArray(world?.actors) ? world.actors : []).find((item) => String(item?.name || "").trim() === raw);
      return normalizeSpeakerGender(actor?.gender || actor?.person?.gender || codex?.gender);
    }
    return "";
  }
  speakerGenderLookup = speakerGender;
  function currencyName() { return String(world?.meta?.currency?.name || economy?.currency?.name || "通用币"); }
  function currencyInfo() { return { name: currencyName(), initial: Number(world?.meta?.currency?.initial ?? economy?.currency?.initial ?? 100) || 100 }; }
  function ensureWallet(target) {
    if (!target) return;
    target.resources = target.resources || {};
    if (target.money === undefined && target.resources.money === undefined) target.resources.money = currencyInfo().initial;
    world.meta = world.meta || {};
    if (!world.meta.currencyApplied) {
      world.meta.currencyApplied = true;
      world.meta.currency = { name: currencyName(), initial: currencyInfo().initial };
    }
  }
  function walletAmount(target = null) {
    const actor = target || currentActor();
    ensureWallet(actor);
    return Number(actor.money ?? actor.resources?.money ?? 0) || 0;
  }
  function toneFor(value = "") {
    const text = String(value || "");
    if (/重伤|濒死|昏迷|崩溃|极|严重|危险|狂乱|昏厥/.test(text)) return "bad";
    if (/轻|疲|饥|渴|紧张|低落|不安|焦|累|困|晕|伤|饿/.test(text)) return "warn";
    if (/健康|正常|稳定|饱|充足|平静|清醒|良好|充足/.test(text)) return "good";
    return "neutral";
  }
  function sceneKey() {
    const scene = currentScene();
    return `${currentActor().location || scene.name}|${scene.name}`;
  }
  function sceneTempText() {
    const temp = state.temperature;
    return temp && temp.value != null ? (temp.label || formatTemperature(temp.value)) : "—";
  }
  function tempBand() { return state.temperature?.band || "normal"; }
  function updateTemperature(pageText = "") {
    const scene = currentScene();
    try {
      state.temperature = resolveSceneTemperature({
        pageText: String(pageText || ""),
        sceneText: [scene.name, scene.description, scenario?.title].filter(Boolean).join(" "),
        location: currentActor().location || scene.name,
        sceneKey: sceneKey(),
        previous: state.temperature
      });
    } catch (_) {}
  }

  function validMode(value) { return STATE_MODES[value] ? value : ""; }
  function loadMode() {
    try { const stored = localStorage.getItem(STATE_MODE_KEY) || ""; if (STATE_MODES[stored]) return stored; } catch (_) {}
    return state.mode || "strict";
  }
  function ensureRoster() {
    const sources = Array.isArray(bootData?.characterSources) ? bootData.characterSources : [];
    world.actors = Array.isArray(world.actors) ? world.actors : [];
    for (const source of sources) {
      if (!source || !source.id || source.id === actorId) continue;
      if (world.actors.some((item) => item.id === source.id || (item.name && item.name === source.name))) continue;
      const npc = createActor({
        id: source.id, name: source.name || source.id, kind: "npc", location: source.location || "",
        tags: source.tags || [], descriptors: { health: "健康", sanity: "稳定", satiety: "正常" }
      });
      npc.role = source.role || ""; npc.description = source.description || source.summary || ""; npc.persona = source.persona || "";
      npc.roll = source.role || "";
      world.actors.push(npc);
    }
    world.actors.sort((a, b) => (a.id === actorId ? -1 : 0) - (b.id === actorId ? -1 : 0));
  }
  function actorName(id) {
    return world?.actors?.find((item) => item.id === id)?.name || bootData?.characterSources?.find((item) => item.id === id)?.name || id || "";
  }
  function candidateRecipients() {
    const seen = new Set();
    const list = [];
    for (const item of [...(world?.actors || []), ...(bootData?.characterSources || []), ...(bootData?.entities || []).filter((entry) => entry?.kind === "character")]) {
      if (!item || !item.id || seen.has(item.id)) continue;
      seen.add(item.id);
      list.push({ id: item.id, name: item.name || item.id, location: item.location || "", role: item.role || "" });
    }
    return list;
  }
  function setStateMode(next) {
    const mode = validMode(next);
    if (!mode || mode === state.mode) return;
    if (!state.reader.complete) { toast("请先读完当前内容，再切换状态机模式", "error"); return; }
    if (state.busy) { toast("请先等待当前行动结算完成", "error"); return; }
    state.mode = mode;
    world.meta = world.meta || {};
    world.meta.stateMode = mode;
    try { localStorage.setItem(STATE_MODE_KEY, mode); } catch (_) {}
    toast(`状态机模式：${STATE_MODES[mode].label}`, "ok");
    render();
  }
  function knownTimelineFor(actorIdValue) {
    const known = world?.actorKnowledge?.[actorIdValue]?.eventIds || [];
    return (Array.isArray(world?.timeline) ? world.timeline : []).filter((event) => {
      if (!event || event.status === "scheduled") return false;
      return known.includes(event.id) || (event.participants || []).includes(actorIdValue) || (event.visibility || []).includes(actorIdValue) || (event.visibility || []).includes("global");
    });
  }
  function reasonLabel(reason) {
    if (!reason) return "条件不足";
    if (typeof reason === "string") return reason;
    if (reason.op === "location") return `需要位于「${reason.value || reason.location || "指定地点"}」`;
    if (reason.op === "item") return `需要物品「${reason.item || reason.value || ""}」`;
    if (reason.op === "stat") return `需要属性 ${reason.key || ""} 满足条件`;
    if (reason.op === "flag") return `需要标记「${reason.key || ""}」`;
    if (reason.op === "condition") return `需要状态「${reason.condition || reason.value || ""}」`;
    return String(reason.reason || reason.label || JSON.stringify(reason)).slice(0, 80);
  }
  function newObjectCount(judged, stepDefs) {
    const ids = new Set();
    for (const entity of judged?.temporaryEntities || []) {
      if (["actor", "character", "scene", "location"].includes(entity?.kind)) continue;
      const id = String(entity?.id || entity?.name || "").trim();
      if (id) ids.add(id);
    }
    for (const step of stepDefs || []) {
      for (const effect of step?.effects || []) {
        if (effect?.op !== "object-create") continue;
        const id = String(effect.id || effect.objectId || effect.name || "").trim();
        if (id) ids.add(id);
      }
    }
    return ids.size;
  }
  function causalityPenaltyDef(action, causality, input) {
    const severity = ["minor", "major", "severe"].includes(causality?.severity) ? causality.severity : "minor";
    const effects = [{ op: "stat", who: "self", key: "stability", delta: severity === "minor" ? -1 : -2, min: 0, max: 10 }];
    if (severity !== "minor") effects.push({ op: "condition", condition: "因果错位" });
    if (severity === "severe") effects.push({ op: "descriptor", who: "self", key: "sanity", value: "因果震荡" });
    return {
      ...(action || {}),
      id: action?.id || "causality-penalty",
      label: "强加因果：" + (action?.label || input),
      description: `因果冲突：${causality?.reason || "你不能把尚未发生的事当成既成原因"}。`,
      time: 1, risk: "safe", difficulty: "none", check: { type: "none", target: 0 }, quality: null,
      requirements: [], target: { kind: "none" }, effects, failureEffects: [],
      successText: "因果反噬降临。", failureText: "因果反噬降临。",
      locationBound: false, requiredLocation: "", remote: true, attempt: false, relevance: "relevant",
      appropriateness: "appropriate", penaltyCondition: "", penaltyStat: "", reputationSeverity: "none",
      source: "causality-penalty"
    };
  }
  // 与桌面端 enforceReputation 对齐：AI 标记的声望影响严重度决定对应受众的最低变化幅度。
  function enforceReputation(def, severity = def?.reputationSeverity) {
    if (!def || !["minor", "major", "severe"].includes(severity)) return def;
    const minimums = {
      minor: { public: -2, department: -2, local: -2 },
      major: { public: -12, department: -12, local: -8 },
      severe: { public: -25, department: -20, local: -12 }
    }[severity];
    const scale = (effects) => (effects || []).map((effect) => {
      if (effect.op !== "reputation" || !minimums[effect.key]) return effect;
      return { ...effect, delta: Math.min(Number(effect.delta) || 0, minimums[effect.key]) };
    });
    return { ...def, effects: scale(def.effects), failureEffects: scale(def.failureEffects) };
  }
  function buildFactCatalog({ outcomes, actorAfter, world, blocker }) {
    const catalog = [];
    const add = (value) => { const text = String(value || "").trim(); if (text) catalog.push({ id: `fact-${catalog.length + 1}`, text }); };
    add(`行动结果：${outcomes.length ? outcomes.map((item) => item.success ? "成功" : "失败").join("；") : (blocker ? "未执行" : "未结算")}`);
    add(`时间推进到${timeLine(world)}`);
    if (actorAfter?.location) add(`角色位于${actorAfter.location}`);
    for (const name of Object.keys(actorAfter?.inventory || {})) add(`角色携带物品「${name}」`);
    for (const condition of actorAfter?.conditions || []) add(`角色当前状态「${condition}」`);
    for (const [key, value] of Object.entries(actorAfter?.descriptors || {})) add(`角色${key}为${value}`);
    for (const injury of (world.injuries || []).filter((item) => item.actorId === actorAfter?.id && item.status !== "healed")) add(`角色伤势「${injury.name || injury.kind || "伤势"}」${injury.stabilized ? "已固定" : "未固定"}`);
    for (const outcome of outcomes) for (const effect of outcome.applied || []) {
      if (effect.op === "stat") add(`属性${effect.key}发生变化`);
      else if (effect.op === "item") add(`物品${effect.item || effect.key || ""}数量发生变化`);
      else if (effect.op === "condition") add(`状态「${effect.condition || effect.value || ""}」发生变化`);
      else if (effect.op === "location") add(`位置变更为${effect.value || effect.key || ""}`);
      else if (effect.op === "descriptor") add(`描述「${effect.key}」变为${effect.value}`);
      else if (effect.op === "flag") add(`标记「${effect.key}」发生变化`);
    }
    return catalog;
  }
  function fallbackNarration({ outcomes, stepDefs, blocker, plan, input }) {
    const lines = [];
    if (blocker) lines.push(`行动未能完成：${blocker.error === "unavailable" ? "当前条件不满足" : (blocker.error || "条件不足")}${blocker.reasons?.length ? "（" + blocker.reasons.map(reasonLabel).join("；") + "）" : ""}。`);
    for (const outcome of outcomes || []) {
      const def = stepDefs.find((item) => (item.label || "") === outcome.label) || {};
      lines.push(outcome.success ? (def.successText || "行动完成。") : (def.failureText || "行动失败。"));
    }
    return lines.join("\n\n") || String(plan?.action?.successText || plan?.action?.failureText || "你尝试了这个行动，但什么也没有发生。");
  }

  function openingTurn() {
    const beats = beatsForTurn(opening, currentActor()?.name || "角色", knownCharacterNames());
    opening.beats = beats;
    return { id: "opening", kind: "opening", beats, text: opening.text, at: "" };
  }
  function turnById(id) { return id === "opening" ? openingTurn() : transcript.find((item) => item.id === id) || null; }
  function contacts() {
    const defaults = Array.isArray(bootData?.defaultFriends) ? bootData.defaultFriends : [];
    const list = defaults.map((item) => ({ id: item.id || item.name, name: item.name, role: item.role || "", persona: item.persona || item.description || "", status: "消息在线" }));
    if (list.length) return list;
    return (bootData?.characterSources || []).filter((item) => item && item.id !== actorId).slice(0, 4).map((item) => ({ id: item.id, name: item.name, role: item.role || "", persona: item.persona || item.description || item.summary || "", status: "消息在线" }));
  }
  function currentContact() {
    const list = contacts();
    return list.find((item) => item.id === state.terminalContactId) || list[0] || null;
  }
  // 通用规则：不自动生成固定开场消息；好友可以没有任何聊天记录，第一条消息由玩家或剧情产生。
  function ensureTerminalGreeting(contact) {
    if (!contact) return [];
    if (!state.terminal.histories[contact.id]) state.terminal.histories[contact.id] = [];
    return state.terminal.histories[contact.id];
  }

  // ---------- 初始世界 / 开局 ----------
  function buildInitial() {
    const actor = createActor({ ...(scenario.actor || {}), kind: "player", location: scenario.actor?.location || scenario.scene?.name || scenario.title || "" });
    actorId = actor.id;
    economy = bootData?.economy?.currency?.name ? bootData.economy : { currency: { name: "通用币", initial: 100, source: "default" }, salary: null };
    const timeInfo = parseScenarioTime({
      timePoint: scenario.timePoint || null,
      text: [scenario.opening, scenario.title, scenario.scene?.description].filter(Boolean).join("\n"),
      calendar: scenario.calendar || null
    });
    const calendar = { ...(scenario.calendar && typeof scenario.calendar === "object" ? scenario.calendar : {}), ...(timeInfo.weekdayExplicit ? { weekdayOffset: timeInfo.weekdayOffset } : {}) };
    const initialMode = (() => { try { const stored = localStorage.getItem(STATE_MODE_KEY) || ""; if (STATE_MODES[stored]) return stored; } catch (_) {} return validMode(scenario.mode || scenario.stateMode) || "strict"; })();
    state.mode = initialMode;
    world = createWorld({
      id: scenario.id || "mobile-world",
      time: timeInfo.time,
      actors: [actor],
      objects: clone(scenario.objects || []),
      places: clone(scenario.places || []),
      venues: clone(scenario.venues || []),
      activeShopId: scenario.activeShopId || "",
      entities: clone(scenario.entities || bootData?.entities || []),
      calendar,
      meta: { scene: clone(scenario.scene || {}), opening: scenario.opening || "", title: scenario.title || "", stateMode: initialMode },
      log: [{ time: timeInfo.time, kind: "opening", text: scenario.opening || "" }]
    });
    ensureRoster();
    ensureWallet(actor);
    world.meta.currency = { name: currencyName(), initial: currencyInfo().initial };
    try { initializeObjectInstances(world, { at: world.meta?.initialTime ?? world.time, record: true }); } catch (_) {}
    try { migrateItemStates(world, actorId); } catch (_) {}
    try { syncTemporaryActors(world, { at: world.time }); } catch (_) {}
    try { advanceMovements(world, world.time); } catch (_) {}
    try { advanceInjuries(world, world.time); } catch (_) {}
    try { advanceVitals(world, world.time); } catch (_) {}
    world.meta.currencyApplied = true;
    opening = { text: String(scenario.opening || ""), beats: localBeats(scenario.opening || "（等待你的行动。）", actor.name || "角色", knownCharacterNames()) };
    state.temperature = null;
    state.sceneFx = null;
    updateTemperature(scenario.opening || "");
    resetSpeakerGenderHints();
    transcript = [];
    state.reader = { beats: opening.beats, index: 0, complete: opening.beats.length <= 1, mode: "opening", turnId: "opening" };
    state.currentTurn = openingTurn();
    state.terminal = { histories: {} };
    state.terminalContactId = contacts()[0]?.id || "";
    state.sheet = null;
    state.draftInput = "";
    state.selectedPreset = "";
    state.busy = false;
  }

  function migrateSaveTree(list) {
    const ordered = [...(Array.isArray(list) ? list : [])].sort((a, b) => String(a.savedAt || "").localeCompare(String(b.savedAt || "")));
    if (!ordered.length) return null;
    const branches = {};
    let prev = null;
    ordered.forEach((snap, index) => {
      const nodeId = snap.nodeId || snap.id;
      snap.nodeId = nodeId;
      if (snap.parentId === undefined) snap.parentId = prev;
      const at = Number(snap.world?.time ?? 0) || 0;
      branches[nodeId] = {
        id: nodeId, parentId: prev, forkAt: at, time: at,
        label: snap.label || (index === 0 ? "开局" : "存档"),
        status: index === ordered.length - 1 ? "current" : "inactive",
        children: prev ? [nodeId] : []
      };
      if (prev && branches[prev]) branches[prev].children = [nodeId];
      prev = nodeId;
    });
    return { rootId: ordered[0].nodeId, currentId: prev, branches };
  }

  function pruneSaveTree() {
    if (!saveTree || typeof saveTree !== "object") return;
    const branches = saveTree.branches && typeof saveTree.branches === "object" ? saveTree.branches : {};
    const snapNodes = new Set(saves.map((item) => item.nodeId).filter(Boolean));
    const keep = new Set();
    for (const id of snapNodes) {
      let cursor = id;
      while (cursor && branches[cursor] && !keep.has(cursor)) { keep.add(cursor); cursor = branches[cursor].parentId; }
    }
    if (saveTree.currentId && branches[saveTree.currentId]) keep.add(saveTree.currentId);
    if (saveTree.rootId && branches[saveTree.rootId] && keep.size) keep.add(saveTree.rootId);
    const next = {};
    for (const id of keep) {
      if (!branches[id]) continue;
      next[id] = { ...branches[id], children: [...new Set((branches[id].children || []).filter((child) => keep.has(child)))] };
    }
    for (const id of Object.keys(next)) {
      const node = next[id];
      if (node.parentId && !next[node.parentId]) node.parentId = null;
      if (node.parentId && next[node.parentId] && !next[node.parentId].children.includes(id)) next[node.parentId].children.push(id);
    }
    let rootId = saveTree.rootId && next[saveTree.rootId] ? saveTree.rootId : (Object.keys(next).find((id) => !next[id].parentId) || Object.keys(next)[0] || "");
    let currentId = next[saveTree.currentId] ? saveTree.currentId : rootId;
    for (const node of Object.values(next)) node.status = node.id === currentId ? "current" : "inactive";
    saveTree = { rootId, currentId, branches: next };
  }

  function ensureSaveTree() {
    if (!saveTree || typeof saveTree !== "object" || !saveTree.branches || !Object.keys(saveTree.branches).length) saveTree = migrateSaveTree(saves);
    return saveTree;
  }

  // 读档/恢复时给 BGM 用的「当前正在看的文字」：优先最近一次叙述，其次当前阅读页；不要拿开局文本覆盖。
  function latestNarrationForMood() {
    try {
      for (let i = transcript.length - 1; i >= 0; i -= 1) {
        const text = transcript[i]?.narration;
        if (typeof text === "string" && text.trim()) return text;
      }
      const beats = state.reader?.beats || [];
      const idx = Math.max(0, Math.min(beats.length - 1, state.reader?.index || 0));
      const beatText = beats[idx]?.text;
      if (typeof beatText === "string" && beatText.trim()) return beatText;
    } catch (_) {}
    return scenario?.opening || "";
  }

  async function openExisting() {
    const keyParam = encodeURIComponent(saveKey);
    const data = await api(`/api/strict/saves?key=${keyParam}`);
    saves = Array.isArray(data.saves) ? data.saves.slice().sort((a, b) => String(b.savedAt).localeCompare(String(a.savedAt))) : [];
    saveTree = data.tree && typeof data.tree === "object" && data.tree.branches ? data.tree : migrateSaveTree(saves);
    if (saves.length) {
      ensureSaveTree();
      for (const snap of saves) if (!snap.nodeId) snap.nodeId = snap.id;
      const active = saves.find((snap) => snap.nodeId && snap.nodeId === saveTree?.currentId) || saves[0];
      restoreSnapshot(active);
      return true;
    }
    buildInitial();
    return false;
  }

  function readerSnapshot(override = null) {
    if (override) return override;
    return { turnId: state.reader.turnId, index: state.reader.index, complete: state.reader.complete, mode: state.reader.mode };
  }

  // 阅读位置恢复：自动存档在行动结束时记的是“最后一句”，但玩家往往刚读到第 1 句；
  // 单独把“当前存档节点 + 当前读到第几拍”记进 localStorage，刷新/重开 PWA 后接着读，而不是直接跳到末尾。
  function readReaderResume() {
    try {
      const raw = JSON.parse(localStorage.getItem(READER_RESUME_KEY) || "null");
      if (!raw || typeof raw !== "object") return null;
      return raw;
    } catch (_) { return null; }
  }
  let readerSaveTimer = 0;
  function currentSaveNode() {
    try {
      if (!saveTree?.currentId) return null;
      return saves.find((item) => item && item.nodeId === saveTree.currentId) || null;
    } catch (_) { return null; }
  }
  function scheduleReaderSavePersist() {
    if (readerSaveTimer) window.clearTimeout(readerSaveTimer);
    readerSaveTimer = window.setTimeout(() => {
      readerSaveTimer = 0;
      try { if (!destroyed) void persistSaves(); } catch (_) {}
    }, 1400);
  }
  // 把“当前读到第几拍”同时写进当前存档节点（不只本机 localStorage），
  // 这样换设备/清缓存后读同一个存档也能续读；连同 nodeId 一起判断，读旧存档不会串位。
  function rememberReaderPosition() {
    try {
      if (!state.reader || !saveTree?.currentId) return;
      const node = currentSaveNode();
      if (node) {
        node.reader = readerSnapshot();
        scheduleReaderSavePersist();
      }
      localStorage.setItem(READER_RESUME_KEY, JSON.stringify({
        v: 1,
        key: saveKey,
        nodeId: saveTree.currentId,
        turnId: state.reader.turnId || "",
        index: Number(state.reader.index) || 0,
        complete: state.reader.complete === true,
        mode: state.reader.mode || "turn",
        at: Date.now()
      }));
    } catch (_) {}
  }
  function flushReaderSavePosition() {
    try {
      rememberReaderPosition();
      if (readerSaveTimer) { window.clearTimeout(readerSaveTimer); readerSaveTimer = 0; }
      void persistSaves();
    } catch (_) {}
  }

  function makeSnapshot(label, kind, { readerOverride = null } = {}) {
    return {
      id: "save-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 6),
      kind, label, savedAt: new Date().toISOString(),
      saveVersion: 2,
      world: clone(world),
      scenario: clone(scenario || {}),
      actorId,
      transcript: clone(transcript),
      opening: clone(opening),
      reader: readerSnapshot(readerOverride),
      terminal: clone(state.terminal),
      temperature: clone(state.temperature),
      sceneFx: clone(state.sceneFx || null),
      mode: state.mode,
      scene: clone(currentScene())
    };
  }

  async function persistSaves() {
    pruneSaveTree();
    await api("/api/strict/saves", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ key: saveKey, saves: saves.slice(0, SAVE_LIMIT), tree: saveTree || null })
    });
  }

  async function pushSave(label, kind = "auto", { silent = false, readerOverride = null, rerender = true } = {}) {
    const snapshot = makeSnapshot(label, kind, { readerOverride });
    ensureSaveTree();
    const at = Number(world?.time) || 0;
    let nodeId = "";
    let parentId = null;
    if (!saveTree || !saveTree.rootId || !saveTree.branches || !Object.keys(saveTree.branches).length || !saves.length) {
      nodeId = "node-" + snapshot.id;
      saveTree = { rootId: nodeId, currentId: nodeId, branches: { [nodeId]: { id: nodeId, parentId: null, forkAt: at, time: at, label: label || "开局", status: "current", children: [] } } };
    } else {
      const parent = saveTree.branches[saveTree.currentId] ? saveTree.currentId : (saveTree.rootId || Object.keys(saveTree.branches)[0]);
      nodeId = "node-" + snapshot.id;
      parentId = parent || null;
      saveTree.branches[nodeId] = { id: nodeId, parentId, forkAt: at, time: at, label: label || "存档", status: "current", children: [] };
      if (parent && saveTree.branches[parent]) {
        saveTree.branches[parent].children = [...new Set([...(saveTree.branches[parent].children || []), nodeId])];
        saveTree.branches[parent].status = "inactive";
      }
      saveTree.currentId = nodeId;
    }
    snapshot.nodeId = nodeId;
    snapshot.parentId = parentId;
    // 同一自动存档 id 去重（保留旧逻辑）；树节点以本次新节点为准。
    saves = [snapshot, ...saves.filter((item) => !(kind === "auto" && item.kind === "auto" && item.id === snapshot.id))].slice(0, SAVE_LIMIT);
    pruneSaveTree();
    try {
      await persistSaves();
      if (!silent) toast(kind === "manual" ? "已创建手动存档" : "已自动存档", "ok");
    } catch (error) {
      toast("存档失败：" + error.message, "error");
    }
    if (rerender && state.sheet?.type === "saves") render();
    return snapshot;
  }

  function restoreSnapshot(snapshot) {
    if (!snapshot) return;
    state.preview = null;
    state.itemDetail = null;
    previewResolver = null;
    lastSegment = null;
    world = clone(snapshot.world);
    actorId = snapshot.actorId || world.actors?.[0]?.id || actorId;
    transcript = clone(snapshot.transcript || []);
    opening = clone(snapshot.opening || opening);
    state.terminal = clone(snapshot.terminal || { histories: {} });
    if (!state.terminal.histories) state.terminal.histories = {};
    world.timeline = Array.isArray(world.timeline) ? world.timeline : [];
    world.factLedger = world.factLedger && typeof world.factLedger === "object" ? world.factLedger : { entries: [] };
    world.actorKnowledge = world.actorKnowledge && typeof world.actorKnowledge === "object" ? world.actorKnowledge : {};
    world.venues = Array.isArray(world.venues) ? world.venues : [];
    world.orders = Array.isArray(world.orders) ? world.orders : [];
    world.log = Array.isArray(world.log) ? world.log : [];
    const currentMode = validMode(state.mode) || validMode(snapshot.mode) || "strict";
    state.mode = currentMode;
    world.meta = world.meta || {};
    world.meta.stateMode = currentMode;
    if (snapshot.nodeId) {
      ensureSaveTree();
      if (saveTree && saveTree.branches) {
        if (!saveTree.branches[snapshot.nodeId]) {
          saveTree.branches[snapshot.nodeId] = { id: snapshot.nodeId, parentId: snapshot.parentId || null, forkAt: Number(world.time) || 0, time: Number(world.time) || 0, label: snapshot.label || "存档", status: "current", children: [] };
        }
        saveTree.currentId = snapshot.nodeId;
        for (const node of Object.values(saveTree.branches)) node.status = node.id === saveTree.currentId ? "current" : "inactive";
      }
    }
    ensureRoster();
    try { migrateItemStates(world, actorId); } catch (_) {}
    try { initializeObjectInstances(world, { at: world.meta?.initialTime ?? world.time, record: false }); } catch (_) {}
    try { syncTemporaryActors(world, { at: world.time }); } catch (_) {}
    try { advanceMovements(world, world.time); } catch (_) {}
    try { advanceInjuries(world, world.time); } catch (_) {}
    try { advanceVitals(world, world.time); } catch (_) {}
    try { advanceOrders(world, world.time); } catch (_) {}
    try { advanceTimeline(world, world.time); } catch (_) {}
    economy = bootData?.economy?.currency?.name ? bootData.economy : economy;
    ensureWallet(currentActor());
    world.meta.currency = { name: currencyName(), initial: currencyInfo().initial };
    if (snapshot.temperature && typeof snapshot.temperature === "object") state.temperature = clone(snapshot.temperature);
    state.sceneFx = snapshot.sceneFx && typeof snapshot.sceneFx === "object" ? clone(snapshot.sceneFx) : null;
    const resume = readReaderResume();
    const resumeHit = resume && snapshot.nodeId && resume.key === saveKey && resume.nodeId === snapshot.nodeId && resume.turnId ? resume : null;
    const r = resumeHit || snapshot.reader || {};
    let turn = null;
    let mode = r.mode || "turn";
    if (mode === "opening" || r.turnId === "opening") {
      turn = openingTurn();
      mode = "opening";
    } else {
      turn = turnById(r.turnId) || transcript[transcript.length - 1];
      if (!turn) { turn = openingTurn(); mode = "opening"; }
    }
    const beats = beatsForTurn(turn, currentActor().name || "角色", knownCharacterNames());
    let index = Number.isInteger(Number(r.index)) ? Number(r.index) : beats.length - 1;
    index = Math.max(0, Math.min(beats.length - 1, index));
    const complete = r.complete === true || index >= beats.length - 1;
    state.currentTurn = turn;
    state.reader = { beats, index, complete, mode, turnId: turn.id };
    // 重开 PWA / 读档回到回合中段时，不重复弹已经看过的场记头；开场导语仍保留。
    if (mode !== "opening") suppressSceneIntroOnce = true;
    stopReaderTimers();
    activeBeatKey = "";
    state.readerUI.typing = false;
    state.readerUI.revealDone = true;
    if (complete) primeReaderFull();
    state.sheet = null;
    state.draftInput = "";
    state.selectedPreset = "";
    state.busy = false;
    state.error = "";
    state.terminalContactId = state.terminalContactId || contacts()[0]?.id || "";
    try { terminalController?.refresh?.(); } catch (_) {}
    scheduleWorldTicks(500);
    scheduleCodexSync(550);
  }

  async function resetGame() {
    try { await api(`/api/strict/saves?key=${encodeURIComponent(saveKey)}`, { method: "DELETE" }); } catch (_) {}
    lastSegment = null;
    saves = [];
    saveTree = null;
    buildInitial();
    render();
    await pushSave("开局", "auto", { silent: true, readerOverride: { turnId: "opening", index: Math.max(0, opening.beats.length - 1), complete: true, mode: "opening" } });
    rememberReaderPosition();
  }

  // ---------- 行动流程 ----------
  function segmentSignature() {
    return [
      Number(world?.time) || 0, transcript.length, saves[0]?.id || "",
      world?.timeline?.length || 0, world?.log?.length || 0,
      world?.orders?.length || 0, world?.commitments?.length || 0, world?.actorIntents?.length || 0
    ].join("|");
  }

  function showActionError(message, { raw = "", retry = null } = {}) {
    const tech = String(raw || "").trim();
    const body = tech ? `<p class="action-error-tech">技术信息：${esc(tech.slice(0, 360))}</p>` : "";
    openModal({
      eyebrow: "ACTION / 未完成",
      title: "这次行动没有完成",
      desc: message,
      body,
      actions: `<button type="button" class="btn" data-action-error-close>知道了</button>${retry ? '<button type="button" class="btn primary" data-action-error-retry>再试一次</button>' : ""}`,
      onMount(wrap, close) {
        wrap.querySelector("[data-action-error-close]")?.addEventListener("click", close);
        wrap.querySelector("[data-action-error-retry]")?.addEventListener("click", () => {
          close();
          window.setTimeout(() => { if (!destroyed) { try { retry(); } catch (_) {} } }, 80);
        });
      }
    });
  }

  async function sendAction() {
    if (state.busy) return;
    const input = (state.draftInput || "").trim();
    if (!input) { toast("先描述你想做什么", "error"); container.querySelector("#hudActionInput")?.focus(); return; }
    if (!state.reader.complete) { toast("先读完当前段落", "error"); return; }
    if (!state.selectedPreset) { toast("先选择一张行动卡", "error"); state.sheet = { type: "actions" }; render(); return; }
    await runAction({ presetName: state.selectedPreset, input });
  }

  async function runAction({ presetName: presetArg = "", input: inputArg = "", regenerate = false, replay = null } = {}) {
    if (state.busy) return;
    const input = String(inputArg || "").trim();
    if (!input) { toast("先描述你想做什么", "error"); return; }
    const presetName = String(presetArg || "");
    const preset = actionPreset(presetName);
    const actionMode = validMode(replay?.mode) || validMode(state.mode) || "strict";
    const segmentBefore = {
      worldBefore: clone(world), transcriptBefore: clone(transcript), savesBefore: clone(saves), treeBefore: clone(saveTree),
      readerBefore: readerSnapshot(), draftBefore: state.draftInput, presetBefore: state.selectedPreset, temperatureBefore: clone(state.temperature),
      actorId, presetName, input, mode: actionMode, label: input.slice(0, 120)
    };
    const actionUsage = [];
    const trackUsage = (entries) => {
      try { recordUsage(entries); } catch (_) {}
      if (Array.isArray(entries)) actionUsage.push(...entries);
      else if (entries && typeof entries === "object") actionUsage.push(entries);
    };
    playSfx("confirm");
    startBusy(regenerate ? "正在重写这一回…" : "AI 正在理解你的行动…", regenerate ? "沿用上次理解，重新结算与叙述" : "第 1 步 / 共 4 步：判断这件事能不能做、要不要掷骰");
    state.sheet = null;
    render();
    try {
      let actorState = currentActor();
      const scene = currentScene();
      const knownTimeline = knownTimelineFor(actorId);
      const recentEvents = knownTimeline.slice(-5).map((event) => event?.payload?.label || event?.text || event?.kind || "").filter(Boolean);
      const body = {
        input: presetName + " " + input,
        playerInput: input,
        actionPreset: presetName,
        mode: actionMode,
        promptProfile: "economy",
        actor: {
          id: actorState.id, name: actorState.name, location: actorState.location, stats: actorState.stats, reputation: actorState.reputation,
          descriptors: actorState.descriptors, inventory: actorState.inventory, conditions: actorState.conditions, flags: actorState.flags,
          resources: actorState.resources, vitals: actorState.vitals, character: actorState.character
        },
        scenario: { ...scenario, scene: { name: scene.name, description: scene.description, objective: scene.objective }, location: scene.name },
        world: {
          time: world.time, timeLabel: timeLine(world), calendar: world.calendar, activeShopId: world.activeShopId, flags: world.flags,
          actors: world.actors, places: world.places, objects: world.objects, objectInstances: world.objectInstances, itemStates: world.itemStates,
          objectLifecycles: world.objectLifecycles, movements: world.movements, venues: world.venues, entities: world.entities, tempWorldbook: world.tempWorldbook,
          injuries: world.injuries, orders: world.orders, debts: world.debts, automations: world.automations, commitments: world.commitments,
          timeline: knownTimeline.slice(-16)
        },
        recent: recentEvents.length ? recentEvents : transcript.slice(-4).map((turn) => turn.narration || turn.action?.input || "").filter(Boolean),
        currency: { ...currencyInfo(), source: economy?.currency?.source || "default", salary: economy?.salary || null }
      };
      let judged;
      if (replay && replay.judged) {
        // 重新生成本段：复用上次裁决结果（pending），不重复调用 /api/action/judge；只重掷检定并重新叙述。
        judged = clone(replay.judged);
      } else {
        setBusyStage("AI 正在理解你的行动…", "第 1 步 / 共 4 步：判断这件事能不能做、要不要掷骰");
        armStageTimeout(45000);
        try {
          judged = await api("/api/action/judge", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), ...(activeAbort ? { signal: activeAbort.signal } : {}) });
        } finally { clearStageTimeout(); }
        try { trackUsage(judged.usage); } catch (_) {}
        if (!judged?.ok || !judged.action) throw new Error(judged?.error || "裁决失败");
      }
      // 非无限制模式：先交给终端 / 店内 AI 商店类意图处理器（确认收货、商店浏览/报价/成交）
      if (!replay && actionMode !== "unlimited" && judged.intent) {
        let handled = false;
        try {
          if (judged.intent === "order_confirm") {
            handled = Boolean(await terminalController?.handleIntent?.({ judged, input, mode: actionMode }));
          } else if (shopController?.handleIntent) {
            handled = Boolean(await shopController.handleIntent({ judged, input, mode: actionMode }));
          }
          if (!handled && terminalController?.handleIntent) handled = Boolean(await terminalController.handleIntent({ judged, input, mode: actionMode }));
        } catch (error) {
          console.warn("intent handler failed", error);
          handled = false;
        }
        if (handled) { stopBusy(); state.draftInput = ""; state.selectedPreset = ""; render(); return; }
      }
      let plan = judged;
      let attempt = false;
      let reasons = [];
      const actorBeforeStep = currentActor();
      const reputationSeverity = ["minor", "major", "severe"].includes(plan.action?.reputationSeverity) ? plan.action.reputationSeverity : "none";
      let stepDefs = (Array.isArray(plan.steps) && plan.steps.length > 1 ? plan.steps : [plan.action]).slice(0, 4).map((step) => {
        let prepared = enforceReputation(step, step?.reputationSeverity || reputationSeverity);
        if (preset) prepared = applyActionPresetCheck(prepared, preset, actorBeforeStep);
        prepared = applyVitalsCheck(prepared, actorBeforeStep);
        const moves = (prepared.effects || []).some((effect) => effect?.op === "location");
        if (preset && !(preset.name === "观察" && moves)) prepared = { ...prepared, time: clampActionTime(prepared.time, preset) };
        return prepared;
      });
      plan = { ...plan, action: enforceReputation(plan.action || {}, reputationSeverity), steps: stepDefs };
      const judgeCausality = judged.causality && typeof judged.causality === "object" ? judged.causality : {};
      const violation = judgeCausality.violation === true || judgeCausality.assessment === "negative";
      if (actionMode !== "unlimited" && violation) {
        const penalty = causalityPenaltyDef(plan.action || {}, judgeCausality, input);
        plan = { ...plan, action: penalty, steps: [penalty], causality: { ...judgeCausality, assessment: "negative", violation: true } };
        stepDefs = [penalty];
        attempt = false;
      } else if (actionMode !== "unlimited") {
        // 严格 / 宽松：条件、地点、路径校验；不满足则降级为「尝试」
        const checkDef = stepDefs[0] || {};
        let availability = { available: true, reasons: [] };
        try {
          const requirements = (checkDef.requirements || []).filter((item) => item.op !== "location");
          availability = actionAvailability(world, { ...checkDef, requirements }, actorBeforeStep, null);
        } catch (_) {}
        const targetLocation = stepDefs.flatMap((step) => step.effects || []).filter((effect) => effect.op === "location" && (!effect.who || effect.who === "self")).map((effect) => String(effect.value ?? effect.location ?? "")).filter(Boolean).pop() || "";
        const sameScene = Boolean(targetLocation) && locationsShareScene(actorBeforeStep.location, targetLocation);
        let movementValidation = { ok: true, reasons: [] };
        if (targetLocation && !sameScene) {
          try {
            const rawPlan = plan.action?.movementPlan || plan.movementPlan || null;
            movementValidation = validateMovementPlan(world, actorId, targetLocation, rawPlan, { maxMinutes: Math.max(0, Number(plan.action?.time) || 0) });
          } catch (_) { movementValidation = { ok: true, reasons: [] }; }
        }
        if (checkDef.locationBound !== false && !checkDef.remote) {
          const requiredLocation = checkDef.requiredLocation || scenario.location || scenario.scene?.name || "";
          const aliases = [scenario.location, scenario.scene?.name, actorBeforeStep.location].filter(Boolean);
          if (requiredLocation && !locationsMatch(actorBeforeStep.location, requiredLocation, aliases)) availability = { available: false, reasons: [...(availability.reasons || []), { op: "location", value: requiredLocation }] };
        }
        const declaredAttempt = judged.attempt === true || judged.action?.attempt === true;
        try {
          const consumableValidation = validateConsumableEffects(world, actorBeforeStep, stepDefs.flatMap((step) => step.effects || []));
          if (consumableValidation && consumableValidation.ok === false) availability = { available: false, reasons: [...(availability.reasons || []), ...(consumableValidation.reasons || [])] };
          const recoveryReasons = stepDefs.flatMap((step) => validateRecoveryEffects(world, actorBeforeStep, step.effects || [], step).reasons || []);
          if (recoveryReasons.length) availability = { available: false, reasons: [...(availability.reasons || []), ...recoveryReasons] };
          const accessReasons = stepDefs.flatMap((step) => validateItemAccess(world, actorBeforeStep, step.effects || []).reasons || []);
          if (accessReasons.length) availability = { available: false, reasons: [...(availability.reasons || []), ...accessReasons] };
        } catch (_) {}
        const pathValid = Boolean(availability.available) && Boolean(movementValidation.ok);
        reasons = [...new Set([...(availability.reasons || []), ...(movementValidation.reasons || [])])];
        if (!pathValid || declaredAttempt) {
          attempt = true;
          const base = plan.action || {};
          const reasonText = reasons.map(reasonLabel).join("；") || "行为路径当前不成立";
          const attemptDef = {
            ...base,
            label: "尝试：" + (base.label || input),
            description: `${base.description || input}（行为路径当前不成立：${reasonText}，只能作为尝试）`,
            time: Math.max(1, Number(base.time) || 1), risk: "safe", difficulty: "none", check: { type: "none", target: 0 }, quality: null,
            requirements: [], locationBound: false, requiredLocation: "", remote: true,
            effects: (base.failureEffects || []).map((effect) => ({ ...effect, mode: effect.mode })),
            failureEffects: [],
            successText: `尝试执行，但条件不足：${reasonText}。`,
            failureText: `尝试执行，但条件不足：${reasonText}。`,
            attempt: true, relevance: "relevant", appropriateness: "appropriate", penaltyCondition: "", penaltyStat: "", reputationSeverity: "none"
          };
          plan = { ...plan, action: attemptDef, steps: [attemptDef] };
          stepDefs = [attemptDef];
        }
        if (actionMode === "relaxed") {
          const count = newObjectCount(judged, stepDefs);
          if (count > RELAXED_NEW_OBJECT_LIMIT) {
            stopBusy();
            toast(`宽松状态机单次行动最多新建 ${RELAXED_NEW_OBJECT_LIMIT} 个对象；请缩小本次造物范围。`, "error");
            render();
            return;
          }
        }
      } else {
        // 无限制：跳过条件/路径/约束/检定；不降级为尝试
        attempt = false;
        stepDefs = stepDefs.map((step) => ({ ...step, requirements: [] }));
        const originalLabel = String(plan.action?.label || "");
        if (originalLabel.startsWith("尝试：") || originalLabel.startsWith("尝试:")) plan = { ...plan, action: { ...plan.action, label: originalLabel.replace(/^尝试[:：]\s*/, "") } };
      }
      // 执行前预览：桌面端所有普通行动都先展示预览并由玩家确认；重新生成本段沿用桌面行为直接重放同一裁决。
      if (!replay) {
        const action = plan.action || {};
        const hardChar = actorBeforeStep.character || {};
        const hardConstraints = hardChar.constraints || {};
        const activeConstraints = (list) => (Array.isArray(list) ? list : []).filter((entry) => entry?.active !== false);
        const totalTime = stepDefs.reduce((sum, step) => sum + Math.max(0, Number(step.time) || 0), 0);
        const previewInfo = {
          input,
          label: String(action.label || input),
          description: String(action.description || ""),
          steps: stepDefs.map((step) => ({ label: String(step.label || ""), time: Number(step.time) || 0, risk: step.risk || "", check: step.check || null })),
          time: Number(stepDefs[0]?.time ?? action.time) || 0,
          totalTime,
          risk: stepDefs[0]?.risk || action.risk || "",
          check: stepDefs[0]?.check || action.check || null,
          attempt,
          reasons,
          violation,
          causality: violation || judgeCausality.assessment === "positive" ? judgeCausality : null,
          reputationSeverity: violation ? "none" : reputationSeverity,
          relevance: action.relevance || "relevant",
          primaryLabel: violation ? "承担反噬（仍然执行）" : attempt ? "仍然尝试" : "执行",
          hard: {
            must: activeConstraints(hardConstraints.must),
            allow: activeConstraints(hardConstraints.allow),
            deny: activeConstraints(hardConstraints.deny),
            context: hardChar.soft?.personaContext || ""
          }
        };
        const proceed = await requestActionPreview(previewInfo);
        if (!proceed) {
          stopBusy();
          render();
          toast("已取消本次行动，未消耗时间。", "ok");
          return;
        }
        startBusy("正在结算行动…", "正在推进时间并把结果写进状态");
        render();
      } else {
        setBusyStage("正在结算行动…", "应用检定、时间与状态效果");
        render();
      }

      const before = clone(world);
      state.deferTerminalUnread = true;
      state.pendingTerminalAsync = false;
      const unlimited = actionMode === "unlimited";
      const outcomes = [];
      const movements = [];
      let tickSummary = { delivered: [], automations: [] };
      let blocker = null;
      for (const stepDef of stepDefs) {
        const stepActor = world.actors.find((item) => item.id === actorId) || actorBeforeStep;
        const fromLocation = stepActor.location || "";
        const stepStart = world.time;
        const stepTime = Math.max(0, Number(stepDef.time) || 0);
        const expectedLocation = (stepDef.effects || []).find((effect) => effect.op === "location" && (!effect.who || effect.who === "self"))?.value || "";
        let activeMovement = null;
        if (expectedLocation && fromLocation && !locationsShareScene(fromLocation, expectedLocation)) {
          try { activeMovement = beginMovement(world, { actorId, from: fromLocation, to: expectedLocation, startAt: stepStart, etaAt: stepStart + stepTime, minutes: stepTime }); } catch (_) { activeMovement = null; }
        }
        let result;
        try {
          result = resolveAction(world, [stepDef], { actionId: stepDef.id, actorId, random: Math.random, checkSystem: unlimited ? UNLIMITED_CHECK : defaultCheckSystem, bypassRules: unlimited });
        } catch (error) {
          if (activeMovement) { try { interruptMovement(world, activeMovement.id, { at: world.time, reason: "step-error" }); } catch (_) {} }
          blocker = { label: stepDef.label || "", error: error.message };
          break;
        }
        if (!result?.ok) {
          if (activeMovement) { try { interruptMovement(world, activeMovement.id, { at: world.time, reason: "step-unavailable" }); } catch (_) {} }
          blocker = { label: stepDef.label || "", error: result?.error || "unavailable", reasons: result?.reasons || [] };
          break;
        }
        const afterStepActor = world.actors.find((item) => item.id === actorId) || actorBeforeStep;
        const toLocation = afterStepActor.location || "";
        if (toLocation && fromLocation && !locationsShareScene(fromLocation, toLocation)) {
          try {
            if (activeMovement) arriveMovement(world, activeMovement.id, { at: world.time });
            else {
              const lateMovement = beginMovement(world, { actorId, from: fromLocation, to: toLocation, startAt: stepStart, etaAt: world.time, minutes: stepTime });
              if (lateMovement) arriveMovement(world, lateMovement.id, { at: world.time });
            }
          } catch (_) {}
          movements.push({ from: fromLocation, to: toLocation, startAt: stepStart, endAt: world.time, actionId: stepDef.id || "", label: stepDef.label || "" });
        } else if (activeMovement) {
          try { interruptMovement(world, activeMovement.id, { at: world.time, reason: "movement-did-not-apply" }); } catch (_) {}
        }
        outcomes.push({
          label: stepDef.label || "",
          success: result.check?.success === true,
          check: result.check || null,
          quality: result.quality?.band || null,
          timeCost: Number(result.timeCost) || 0,
          applied: Array.isArray(result.applied) ? result.applied.map((item) => ({ op: item?.op || "", key: item?.key || "", value: item?.value ?? item?.text ?? item?.item ?? "", item: item?.item || "", condition: item?.condition || "" })).slice(0, 16) : []
        });
      }
      // 合并临时实体 / 伤势 / 自动机，并推进伤势、生命、移动
      try {
        const consumedComponents = consumedContainerComponents(stepDefs.flatMap((step) => step.effects || []));
        if (Array.isArray(judged.injuries)) {
          for (const rawInjury of judged.injuries) {
            if (!rawInjury || typeof rawInjury !== "object") continue;
            const injury = clone(rawInjury);
            if (Array.isArray(injury.treatment) && injury.treatment.length) injury.treated = true;
            if (consumedComponents.length) {
              if (!Array.isArray(injury.treatment) || !injury.treatment.length) injury.treatment = consumedComponents;
              injury.treated = true;
              injury.stabilized = true;
            }
            try { upsertInjury(world, injury, { at: world.time, actorId }); } catch (_) {}
          }
        }
        if (Array.isArray(judged.automations)) {
          for (const rule of judged.automations) {
            if (!rule || typeof rule !== "object") continue;
            try {
              const resolvedRule = { ...rule };
              const owner = world.actors.find((item) => item.id === resolvedRule.ownerId || item.name === resolvedRule.ownerId);
              if (owner) resolvedRule.ownerId = owner.id;
              if (/^(actor|player|self|玩家|角色)$/i.test(String(resolvedRule.ownerId || "").trim())) resolvedRule.ownerId = actorId;
              registerAutomation(world, resolvedRule, world.time);
            } catch (_) {}
          }
        }
        if (Array.isArray(judged.temporaryEntities) && judged.temporaryEntities.length) {
          world.entities = Array.isArray(world.entities) ? world.entities : [];
          world.tempWorldbook = world.tempWorldbook && typeof world.tempWorldbook === "object" ? world.tempWorldbook : { schemaVersion: 1, entries: [] };
          world.tempWorldbook.entries = Array.isArray(world.tempWorldbook.entries) ? world.tempWorldbook.entries : [];
          for (const entity of judged.temporaryEntities) {
            if (!entity || ["actor", "character"].includes(entity.kind)) continue;
            const id = String(entity.id || entity.name || "").trim();
            if (!id) continue;
            const incoming = clone({ ...entity, id, temporary: true });
            if (["item", "weapon"].includes(incoming.kind) && !incoming.ownerId) incoming.ownerId = actorId;
            let updated = null;
            try {
              const matched = findTemporaryEntity(world.tempWorldbook.entries, incoming);
              const result = upsertTemporaryEntity(world.tempWorldbook.entries, { ...(matched || {}), ...incoming }, world.time);
              world.tempWorldbook.entries = result.entries;
              updated = result.entry;
              if (result.created && updated) {
                try {
                  syncTemporaryObjectInstance(world, updated, { at: world.time });
                  if (updated.kind === "item" && updated.ownerId) {
                    const owner = world.actors.find((item) => item.id === updated.ownerId);
                    if (owner) syncInventoryInstances(world, owner, { at: world.time });
                  }
                  appendTimelineEvent(world, {
                    id: `entity-discovered-${updated.id}`, kind: "entity-discovered", at: world.time,
                    place: updated.location || "", participants: [actorId], visibility: [actorId],
                    payload: { entityId: updated.id, name: updated.name || updated.id, kind: updated.kind || "object" }
                  });
                } catch (_) {}
              }
            } catch (_) {}
            if (!world.entities.some((item) => item.id === id)) world.entities.push(clone({ ...(updated || incoming), temporary: true }));
          }
        }
        try { syncTemporaryActors(world, { at: world.time }); } catch (_) {}
        try { advanceMovements(world, world.time); } catch (_) {}
        try { advanceInjuries(world, world.time); } catch (_) {}
        try { advanceVitals(world, world.time); } catch (_) {}
        try {
          const liveActor = world.actors.find((item) => item.id === actorId) || currentActor();
          syncActorObjectInstance(world, liveActor, { at: world.time });
          syncInventoryInstances(world, liveActor, { at: world.time });
          syncObjectProjections(world);
          syncWorldCharacterStates(world, { entities: world.entities || [] });
        } catch (_) {}
      } catch (_) {}
      // 行动完成事件（供时间线 / 未来回溯 / 角色知识使用）
      try {
        const actionEventId = `action-${world.time}-${(world.timeline || []).length}`;
        if (!(world.timeline || []).some((event) => event.id === actionEventId)) {
          appendTimelineEvent(world, {
            id: actionEventId, kind: "action-completed", at: world.time, startAt: before.time, endAt: world.time,
            place: currentActor().location || "", participants: [actorId], visibility: [],
            payload: {
              input, actionId: plan.action?.id || "", label: plan.action?.label || input,
              outcomes: outcomes.map((outcome) => ({ label: outcome.label, success: outcome.success, timeCost: outcome.timeCost })),
              movements: movements.map((movement) => ({ ...movement })),
              applied: outcomes.map((outcome) => outcome.applied || []),
              mode: actionMode, attempt: attempt === true
            }
          });
        }
      } catch (_) {}
      // 到期订单 / 时间线事件 / 终端 tick（先结算订单，再推进其余到期事件）
      try { advanceOrders(world, world.time); } catch (_) {}
      try { advanceTimeline(world, world.time); } catch (_) {}
      try { tickSummary = (await terminalController?.tick?.()) || tickSummary; } catch (_) {}
      const after = clone(world);
      const actorAfter = currentActor();
      const current = currentScene();
      const factCatalog = buildFactCatalog({ outcomes, actorAfter, world, blocker });
      const extras = (() => { try { return terminalController?.narrationExtras?.() || { deliveries: [], notices: [] }; } catch (_) { return { deliveries: [], notices: [] }; } })();
      const detailFallback = fallbackNarration({ outcomes, stepDefs, blocker, plan, input });
      const narrationOutcomes = outcomes.map((outcome) => {
        const def = stepDefs.find((item) => (item.label || "") === outcome.label) || {};
        return { action: def, result: { check: outcome.check, quality: outcome.quality, timeCost: outcome.timeCost, applied: outcome.applied || [] } };
      });
      const attemptReasons = attempt ? (reasons.length ? reasons.map(reasonLabel) : ["尝试"]) : [];
      let narrated = { text: "", scene: null, generatedBy: "fallback", facts: [], usage: [] };
      try {
        setBusyStage("AI 正在写接下来发生的事…", "第 2 步 / 共 4 步：根据结果写这一段剧情");
        armStageTimeout(75000);
        narrated = await api("/api/strict/narrate", {
          method: "POST", headers: { "Content-Type": "application/json" },
          ...(activeAbort ? { signal: activeAbort.signal } : {}),
          body: JSON.stringify({
            input: presetName + " " + input,
            action: { ...(plan.action || {}), label: plan.action?.label || input, relevance: plan.action?.relevance || "relevant" },
            attempt: attempt === true,
            attemptReasons,
            reasons: reasons.map(reasonLabel),
            blocker: blocker ? { label: blocker.label || "", reasons: (blocker.reasons || []).map(reasonLabel), error: blocker.error || "" } : null,
            result: outcomes[0] ? { check: outcomes[0].check, quality: outcomes[0].quality, timeCost: outcomes[0].timeCost, applied: outcomes[0].applied } : {},
            actor: { id: actorAfter.id, name: actorAfter.name, description: scenario.actor?.description || "", location: actorAfter.location, stats: actorAfter.stats, conditions: actorAfter.conditions, inventory: actorAfter.inventory, descriptors: actorAfter.descriptors, vitals: actorAfter.vitals },
            scenario: { ...scenario, scene: { name: current.name, description: current.description, objective: current.objective } },
            before, after,
            penalty: null,
            facts: factCatalog,
            deliveries: extras.deliveries || [],
            notices: extras.notices || [],
            currency: { ...currencyInfo(), source: economy?.currency?.source || "default", salary: economy?.salary || null },
            recent: transcript.slice(-6).map((turn) => turn.narration || turn.action?.input || "").filter(Boolean),
            automations: (tickSummary?.automations || []).map((item) => ({ kind: item.kind || "reminder", label: item.label || "", at: world.time, place: currentActor().location || "", participants: [actorId], data: {} })),
            schedule: scenarioSchedule(),
            nextSchedule: nextScheduleFor(world.time, scenarioSchedule()),
            outcomes: narrationOutcomes,
            detailFallback,
            endingMode: "none",
            promptProfile: "economy",
            requiredDetails: []
          })
        });
        try { trackUsage(narrated?.usage); } catch (_) {}
        if (!narrated || narrated.generatedBy === "fallback" || narrated.ok === false) {
          const reason = String(narrated?.error || narrated?.fallbackReason || "模型没有返回叙述正文").trim();
          throw new Error("AI 没有写出这段剧情：" + reason);
        }
        if (!String(narrated?.text || "").trim()) throw new Error("AI 没有写出这段剧情：叙述正文为空");
      } catch (error) {
        clearStageTimeout();
        if (activeAbort?.signal?.aborted || error?.name === "AbortError" || activeAbortReason) throw error;
        const message = String(error?.message || error || "").trim();
        throw new Error(message.startsWith("AI 没有写出") ? message : "AI 没有写出这段剧情：" + message);
      } finally { clearStageTimeout(); }
      // 严格状态机：叙述审计（宽松/无限制跳过）
      let auditNote = "";
      if (actionMode === "strict" && narrated?.generatedBy !== "fallback" && String(narrated?.text || "").trim()) {
        try {
          setBusyStage("AI 正在检查叙述…", "第 3 步 / 共 4 步：确认没有说错或编造设定");
          armStageTimeout(30000);
          const audit = await api("/api/strict/narrate/audit", {
            method: "POST", headers: { "Content-Type": "application/json" },
            ...(activeAbort ? { signal: activeAbort.signal } : {}),
            body: JSON.stringify({
              input: presetName + " " + input, promptProfile: "economy", action: plan.action || {},
              result: outcomes[0] ? { check: outcomes[0].check, applied: outcomes[0].applied || [], timeCost: outcomes[0].timeCost } : {},
              outcomes: narrationOutcomes.map((item) => ({ action: { label: item.action?.label || "", time: item.action?.time || 0 }, result: { success: item.result?.check?.success === true, applied: item.result?.applied || [], timeCost: item.result?.timeCost || 0 } })),
              after, facts: factCatalog, text: narrated.text, deliveries: extras.deliveries || [], notices: extras.notices || [], playerName: actorAfter.name || ""
            })
          });
          try { trackUsage(audit.usage); } catch (_) {}
          if (!audit.audit) throw new Error("audit response missing");
          if (audit.audit.ok === false) {
            narrated.text = detailFallback;
            narrated.facts = [];
            auditNote = "叙述审计拦截：出现未声明事实，已降级为行动结果描述。";
            for (const issue of [...(audit.audit.conflicts || []), ...(audit.audit.unsupported || [])]) {
              try { recordFact(world, { text: String(issue), source: "narrator-audit", status: "rejected", at: world.time, actorId }); } catch (_) {}
            }
          }
        } catch (error) {
          clearStageTimeout();
          if (activeAbort?.signal?.aborted || error?.name === "AbortError" || activeAbortReason) throw error;
          // 审计失败不再吞掉已经生成好的叙述：保留正文，只清空待入账 facts 并提示“未完成核对”。
          narrated.facts = [];
          auditNote = "叙述已生成；事实核对暂不可用，本次未拦截。";
        } finally { clearStageTimeout(); }
      }
      let text = String(narrated?.text || "").trim();
      if (!text && !auditNote) throw new Error("AI 没有写出这段剧情：叙述正文为空");
      if (!text) text = detailFallback;
      // 批准的事实入账 + 消耗配送/通知（非 fallback 时）
      if (narrated?.generatedBy !== "fallback" && !auditNote) {
        for (const fact of Array.isArray(narrated?.facts) ? narrated.facts : []) {
          const factText = typeof fact === "string" ? fact : fact?.text || "";
          if (factText) { try { recordFact(world, { text: factText, source: "narrator", status: "unverified", at: world.time, actorId }); } catch (_) {} }
        }
        try { await terminalController?.afterNarration?.({ generatedBy: narrated.generatedBy, text }); } catch (_) {}
      }
      // 场景更新：优先旁白给定场景；否则跟随角色位置
      const nextScene = narrated?.scene && typeof narrated.scene === "object" ? narrated.scene : null;
      const oldScene = currentScene();
      const oldLocation = String(before.actors?.find((item) => item.id === actorId)?.location || oldScene.name || "");
      const locationChanged = String(actorAfter.location || "") && String(actorAfter.location) !== String(before.actors?.find((item) => item.id === actorId)?.location || "");
      const nextName = String(nextScene?.name || (locationChanged ? actorAfter.location : oldScene.name) || oldScene.name || "当前场景").trim();
      const nextDescription = String(nextScene?.description || (locationChanged ? "" : oldScene.description) || oldScene.description || "").slice(0, 520) || oldScene.description || "";
      const nextObjective = String(nextScene?.objective || oldScene.objective || "").trim();
      // 旁白给定新场景时，角色位置会在下面同步到 nextName；after.location 必须取 nextName，否则会拿到旧地点。
      const afterLocation = String(nextName || actorAfter.location || "");
      const sceneTransitioned = Boolean(nextName && (nextName !== oldScene.name || locationChanged));
      const sceneTransition = sceneTransitioned ? {
        before: { name: oldScene.name || "", description: oldScene.description || "", objective: oldScene.objective || "", location: oldLocation || oldScene.name || "" },
        after: { name: nextName, description: nextDescription, objective: nextObjective, location: afterLocation || nextName }
      } : null;
      world.meta = world.meta || {};
      world.meta.scene = { name: nextName, description: nextDescription, objective: nextObjective };
      if (nextName && (locationChanged || nextScene?.name)) {
        const liveActor = world.actors.find((item) => item.id === actorId);
        if (liveActor) liveActor.location = nextName;
      }
      // 裁切阅读器 beats：优先引擎裁切，失败时本地拆页
      let beats = null;
      let segmentedPrompts = [];
      try {
        setBusyStage("AI 正在把文字切成翻页…", "第 4 步 / 共 4 步：切成适合手机阅读的段落");
        armStageTimeout(25000);
        const segmented = await api("/api/reader/segment", { method: "POST", headers: { "Content-Type": "application/json" }, ...(activeAbort ? { signal: activeAbort.signal } : {}), body: JSON.stringify({ text, ...(sceneTransition ? { sceneChange: { name: sceneTransition.after.name, description: sceneTransition.after.description } } : {}) }) });
        try { trackUsage(segmented?.usage); } catch (_) {}
        segmentedPrompts = Array.isArray(segmented?.systemPrompts) ? segmented.systemPrompts : [];
        beats = normalizeBeats(segmented?.beats, actorAfter.name || "角色", knownCharacterNames());
      } catch (error) {
        clearStageTimeout();
        if (activeAbort?.signal?.aborted || error?.name === "AbortError" || activeAbortReason) throw error;
        beats = null;
      } finally { clearStageTimeout(); }
      if (!beats || !beats.length) beats = localBeats(text, actorAfter.name || "角色", knownCharacterNames());
      if (Array.isArray(segmentedPrompts) && segmentedPrompts.length && !beats.some((beat) => beat.type === "system")) {
        beats.unshift(...segmentedPrompts.map((prompt) => ({ type: "system", title: String(prompt?.title || "系统提示"), text: normalizeReaderText(prompt?.text || prompt?.content || "") })).filter((beat) => beat.text));
      }
      const turn = {
        id: "turn-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 5),
        kind: "turn",
        at: new Date().toISOString(),
        action: { preset: presetName, input, label: plan.action?.label || input, attempt: attempt === true, mode: actionMode },
        check: outcomes[0]?.check || null,
        success: outcomes.length ? outcomes.every((item) => item.success) : null,
        timeCost: outcomes.reduce((sum, item) => sum + (Number(item.timeCost) || 0), 0),
        outcomes,
        blocker,
        narration: text,
        beats,
        scene: clone(world.meta.scene),
        sceneTransition: sceneTransition ? clone(sceneTransition) : null,
        generatedBy: narrated?.generatedBy || "fallback",
        auditNote,
        mode: actionMode,
        facts: Array.isArray(narrated?.facts) ? narrated.facts.map((item) => typeof item === "string" ? item : item?.text || "").filter(Boolean) : [],
        worldTime: world.time
      };
      transcript.push(turn);
      try { advanceIntents(); } catch (_) {}
      // 红点按本回合 beat 定位：读完对应 beat 才亮，避免行动结算完就提前亮或读完全部才亮。
      state.pendingUnread = buildUnreadCues({ beforeWorld: before, afterWorld: world, beats, extras, tickSummary });
      state.unreadTurnId = turn.id;
      state.deferTerminalUnread = false;
      state.pendingTerminalAsync = false;
      state.lastInventorySnapshot = unreadInventoryCounts(actorAfter);
      try { observeNarrative(text); } catch (_) {}
      updateTemperature(text);
      try { playSfx(outcomes.length && outcomes.every((item) => item.success) ? "success" : "fail"); } catch (_) {}
      state.currentTurn = turn;
      state.reader = { beats, index: 0, complete: beats.length <= 1, mode: "turn", turnId: turn.id };
      state.draftInput = "";
      state.selectedPreset = "";
      stopBusy();
      state.sheet = null;
      render();
      if (auditNote) toast(auditNote, "error");
      try { recordLastActionUsage(actionUsage); } catch (_) {}
      updateUsageLine();
      const saveLabel = `${regenerate ? "重新生成" : (unlimited ? "无限制" : "行动")} · ${input.slice(0, 18)}${input.length > 18 ? "…" : ""}`;
      await pushSave(saveLabel, "auto", {
        silent: true,
        readerOverride: { turnId: turn.id, index: beats.length - 1, complete: true, mode: "turn" },
        rerender: false
      });
      // 自动存档记录的是“末尾完整”，但玩家此刻在第 1 拍；把真实阅读位置另存，重开后续读。
      rememberReaderPosition();
      try {
        lastSegment = { ...segmentBefore, replay: { judged: clone(judged), mode: actionMode }, afterSignature: segmentSignature() };
      } catch (_) { lastSegment = null; }
      void syncCommitments();
      void refreshActorIntents();
      scheduleCodexSync(350);
    } catch (error) {
      state.deferTerminalUnread = false;
      state.pendingTerminalAsync = false;
      const reason = activeAbortReason;
      stopBusy();
      const aborted = error?.name === "AbortError" || reason === "cancel" || reason === "timeout";
      const rawError = String(error?.message || error || "").trim();
      if (aborted) {
        restoreSegmentState(segmentBefore);
        if (reason === "cancel") {
          toast("已取消本次行动，状态已恢复", "ok");
          render();
          state.error = "";
          return;
        }
        const message = "AI 响应超时：等太久没等到回复，本次行动已取消，时间与状态没有变化。请检查网络或模型设置后再试。";
        state.error = message;
        render();
        state.error = "";
        showActionError(message, { raw: rawError, retry: () => runAction({ presetName, input }) });
        return;
      }
      try { restoreSegmentState(segmentBefore); } catch (_) {}
      const message = "行动没有完成：" + friendlyAiError(error, "AI 暂时没有返回结果") + " 状态已恢复到行动前，没有扣时间或改写存档。";
      state.error = message;
      render();
      state.error = "";
      showActionError(message, { raw: rawError, retry: () => runAction({ presetName, input }) });
    }
  }

  async function regenerateLastSegment() {
    if (state.busy) { toast("当前正在处理行动，请稍候再重新生成本段", "error"); return; }
    if (!lastSegment || !lastSegment.worldBefore) { toast("还没有可重新生成的行动段；完成一次行动后再试", "error"); return; }
    if (lastSegment.afterSignature && segmentSignature() !== lastSegment.afterSignature) {
      lastSegment = null;
      toast("上一段之后已有其他变更，无法重新生成本段", "error");
      render();
      return;
    }
    const seg = lastSegment;
    if (validMode(state.mode) !== seg.mode) { toast("状态机模式已改变，无法重新生成本段", "error"); return; }
    const ok = await confirmDialog(`重新生成上一段「${seg.label || "本段"}」？将回到行动前状态并重掷 / 重新叙述，不重复叠加时间与状态。`, { title: "重新生成本段", okText: "重新生成", cancelText: "取消" });
    if (!ok) return;
    lastSegment = null;
    world = clone(seg.worldBefore);
    transcript = clone(seg.transcriptBefore);
    saves = clone(seg.savesBefore || []);
    saveTree = seg.treeBefore ? clone(seg.treeBefore) : saveTree;
    actorId = seg.actorId || actorId;
    state.mode = validMode(seg.mode) || state.mode;
    world.meta = world.meta && typeof world.meta === "object" ? world.meta : {};
    world.meta.stateMode = state.mode;
    ensureWallet(currentActor());
    state.sheet = null;
    state.busy = false;
    state.busyText = "";
    state.error = "";
    state.currentTurn = transcript[transcript.length - 1] || openingTurn();
    state.reader = {
      beats: localBeats(state.currentTurn.text || state.currentTurn.narration || "", currentActor().name || "角色"),
      index: 0, complete: true, mode: state.currentTurn.kind === "opening" ? "opening" : "turn", turnId: state.currentTurn.id
    };
    state.draftInput = "";
    render();
    await runAction({ presetName: seg.presetName, input: seg.input, regenerate: true, replay: seg.replay || null });
  }

  // ---------- 阅读器 ----------
  function readerBeatsList() { return Array.isArray(state.reader?.beats) ? state.reader.beats : []; }
  function readerIndexClamped() { const list = readerBeatsList(); return Math.max(0, Math.min(Math.max(0, list.length - 1), Number(state.reader?.index) || 0)); }
  function readerCurrentBeat(beatList = readerBeatsList(), at = readerIndexClamped()) { return beatList[at] || { type: "narration", text: "" }; }
  function readerBeatChars(beat = readerCurrentBeat()) { return [...String(beat?.text || "")].length; }
  function readerKeyFor(beat, at, list = readerBeatsList()) { return `${saveKey || "default"}|${state.reader?.turnId || ""}:${at}:${String(beat?.text || "").slice(0, 32)}:${String(beat?.text || "").length}`; }
  function readerBeatKey() { return readerKeyFor(readerCurrentBeat(), readerIndexClamped()); }
  function markBeatRead(key = readerBeatKey()) {
    if (!key) return;
    readBeatKeys.add(key);
    while (readBeatKeys.size > 400) { const first = readBeatKeys.values().next().value; readBeatKeys.delete(first); }
    saveReadBeatKeys(readBeatKeys);
  }
  function stopReaderTimers() {
    if (typeTimer) { window.clearInterval(typeTimer); typeTimer = 0; }
    if (autoTimer) { window.clearTimeout(autoTimer); autoTimer = 0; }
  }
  function stopAutoTimer() { if (autoTimer) { window.clearTimeout(autoTimer); autoTimer = 0; } }
  function primeReaderFull() {
    stopReaderTimers();
    activeBeatKey = readerBeatKey();
    beatWasRead = true;
    state.readerUI.revealed = readerBeatChars();
    state.readerUI.typing = false;
    state.readerUI.revealDone = true;
  }
  function prepareReaderPlayback() {
    const key = readerBeatKey();
    if (key === activeBeatKey) return;
    activeBeatKey = key;
    stopReaderTimers();
    beatWasRead = readBeatKeys.has(key);
    const len = readerBeatChars();
    const instant = state.readerUI.speed === "instant" || (state.readerUI.skipRead && beatWasRead);
    state.readerUI.revealed = instant ? len : 0;
    state.readerUI.typing = !instant && len > 0;
    state.readerUI.revealDone = instant || len === 0;
    if (instant && len > 0) markBeatRead(key);
  }
  // 把正文文字节点拆成逐字 span（只拆一次）；未揭示的字用 visibility:hidden 占位，布局不重排。
  function wrapBeatText(inner) {
    if (!inner || inner.dataset.typeReady === "1") return;
    const root = inner.querySelector(".beat-speech-text") || inner.querySelector(".beat-lines");
    if (!root) { inner.dataset.typeReady = "1"; return; }
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, null);
    const textNodes = [];
    while (walker.nextNode()) textNodes.push(walker.currentNode);
    for (const node of textNodes) {
      const text = node.nodeValue || "";
      if (!text) continue;
      const frag = document.createDocumentFragment();
      for (const ch of Array.from(text)) {
        const span = document.createElement("span");
        span.className = "beat-ch";
        span.textContent = ch;
        frag.appendChild(span);
      }
      node.parentNode.replaceChild(frag, node);
    }
    inner.dataset.typeReady = "1";
  }
  function paintTypeReveal(inner, revealed, revealDone) {
    if (!inner) return;
    if (revealDone) {
      inner.querySelectorAll(".beat-ch.is-hidden").forEach((node) => node.classList.remove("is-hidden"));
      return;
    }
    wrapBeatText(inner);
    const chars = inner.querySelectorAll(".beat-ch");
    chars.forEach((node, idx) => node.classList.toggle("is-hidden", idx >= revealed));
  }
  function syncBeatOverflow() {
    const reader = container.querySelector(".hud-reader");
    const beatEl = reader?.querySelector(".hud-beat");
    const more = reader?.querySelector("[data-beat-more]");
    if (!reader || !beatEl || !more) return;
    let overflow = beatEl.scrollHeight > beatEl.clientHeight + 8;
    // 道具+结果两行 chip 时，绝对定位会盖到居中的正文：改为回到正文流，整块居中，避免重叠。
    const extraEl = beatEl.querySelector(".hud-beat-extra");
    const extraH = extraEl ? extraEl.getBoundingClientRect().height : 0;
    const tall = extraH > 40 && !overflow;
    beatEl.classList.toggle("has-tall-extra", tall);
    if (tall && beatEl.scrollHeight > beatEl.clientHeight + 8) {
      beatEl.classList.remove("has-tall-extra");
      overflow = true;
    }
    const nearBottom = beatEl.scrollHeight - beatEl.scrollTop - beatEl.clientHeight < 10;
    const show = overflow && !nearBottom;
    reader.classList.toggle("has-overflow", show);
    beatEl.classList.toggle("is-overflowing", overflow);
    if (show) more.removeAttribute("hidden"); else more.setAttribute("hidden", "");
  }
  function onReaderScroll(event) {
    const target = event?.target;
    if (target && target.classList && target.classList.contains("hud-beat")) syncBeatOverflow();
  }
  function paintReaderBeat() {
    const inner = container.querySelector(".hud-beat-inner");
    const reader = container.querySelector(".hud-reader");
    if (reader) { reader.dataset.typing = state.readerUI.typing ? "1" : "0"; reader.dataset.revealed = String(state.readerUI.revealed); }
    if (!inner) return;
    paintTypeReveal(inner, state.readerUI.revealed, state.readerUI.revealDone);
    syncBeatOverflow();
  }
  function ensureTypeTimer() {
    if (typeTimer || !state.readerUI.typing) return;
    const speed = READER_SPEEDS[state.readerUI.speed] || READER_SPEEDS.normal;
    if (speed.ms <= 0) { completeReaderTyping(); return; }
    typeTimer = window.setInterval(() => {
      if (destroyed || !state.readerUI.typing) { stopReaderTimers(); return; }
      const total = readerBeatChars();
      const step = state.readerUI.speed === "fast" ? 2 : 1;
      state.readerUI.revealed = Math.min(total, state.readerUI.revealed + step);
      if (state.readerUI.revealed % 5 === 0) { try { playSfx("type"); } catch (_) {} }
      paintReaderBeat();
      if (state.readerUI.revealed >= total) completeReaderTyping();
    }, speed.ms);
  }
  function completeReaderTyping() {
    stopReaderTimers();
    state.readerUI.revealed = readerBeatChars();
    state.readerUI.typing = false;
    state.readerUI.revealDone = true;
    markBeatRead();
    // 只替换阅读器与行动栏，不整屏重绘：否则会打断正在播放的角色加入/轮转/情绪动效。
    try {
      const oldReader = container.querySelector(".hud-reader");
      const oldBeat = oldReader?.querySelector(".hud-beat");
      const oldTop = oldBeat ? oldBeat.scrollTop : 0;
      const oldBottom = oldBeat ? (oldBeat.scrollHeight - oldTop - oldBeat.clientHeight < 10) : false;
      if (oldReader) {
        const holder = document.createElement("div");
        holder.innerHTML = readerHtml();
        const nextReader = holder.firstElementChild;
        if (nextReader) {
          oldReader.replaceWith(nextReader);
          const newBeat = nextReader.querySelector(".hud-beat");
          if (newBeat) newBeat.scrollTop = oldBottom ? newBeat.scrollHeight : oldTop;
        }
      }
      syncBeatOverflow();
      const oldBar = container.querySelector(".hud-actionbar");
      if (oldBar) {
        const wasLocked = oldBar.classList.contains("is-locked");
        const nowLocked = !state.reader.complete;
        const justUnlocked = wasLocked && !nowLocked;
        lastActionbarLocked = nowLocked;
        const holder = document.createElement("div");
        holder.innerHTML = actionBarHtml(nowLocked);
        const nextBar = holder.firstElementChild;
        if (nextBar) {
          if (justUnlocked) {
            nextBar.classList.add("is-unlocking");
            window.setTimeout(() => { try { nextBar.classList.remove("is-unlocking"); } catch (_) {} }, 820);
            try { playSfx("uiUnlock"); } catch (_) {}
          }
          oldBar.replaceWith(nextBar);
        }
      }
    } catch (_) {
      render();
      return;
    }
    syncReaderPlayback();
  }
  function syncReaderPlayback() {
    const node = container.querySelector(".hud-reader");
    if (node) {
      node.dataset.typing = state.readerUI.typing ? "1" : "0";
      node.dataset.revealed = String(state.readerUI.revealed);
    }
    if (state.readerUI.typing) { ensureTypeTimer(); return; }
    stopAutoTimer();
    if (state.reader?.complete || state.busy || state.sheet || state.preview || state.itemDetail) return;
    if (document.visibilityState === "hidden") return;
    // 场记头展示期间不自动翻页/快进；收起后由 hideSceneIntro 重新调度。
    if (document.documentElement.classList.contains("scene-intro-open")) return;
    const keyAt = readerBeatKey();
    const skipNow = state.readerUI.skipRead && beatWasRead;
    if (!state.readerUI.auto && !skipNow) return;
    const delay = skipNow && !state.readerUI.auto ? 140 : Math.min(3600, 1500 + readerBeatChars() * 18);
    autoTimer = window.setTimeout(() => {
      autoTimer = 0;
      if (destroyed || state.busy || state.sheet || state.preview || readerBeatKey() !== keyAt) return;
      if (state.reader?.complete) return;
      if (document.documentElement.classList.contains("scene-intro-open")) return;
      advanceReader();
    }, delay);
  }
  function tapReader() {
    if (state.busy || state.sheet || state.preview || state.itemDetail) return;
    // 场记头在场时，点击任意阅读区域先收起场记头，不直接翻页（与点击场记头一致）。
    if (document.documentElement.classList.contains("scene-intro-open")) { hideSceneIntro(); return; }
    stopAutoTimer();
    if (state.readerUI.typing) { completeReaderTyping(); return; }
    advanceReader();
  }
  function advanceReader() {
    if (state.reader.complete || state.busy || state.sheet || state.preview) return;
    stopReaderTimers();
    state.reader.index = Math.min(state.reader.beats.length - 1, state.reader.index + 1);
    if (state.reader.index >= state.reader.beats.length - 1) state.reader.complete = true;
    rememberReaderPosition();
    render();
  }
  function skipReader() {
    if (state.reader.complete) return;
    stopReaderTimers();
    const list = readerBeatsList();
    list.forEach((beat, at) => markBeatRead(readerKeyFor(beat, at, list)));
    const last = Math.max(0, list.length - 1);
    state.reader.index = last;
    state.reader.complete = true;
    activeBeatKey = readerKeyFor(list[last], last, list);
    beatWasRead = true;
    state.readerUI.revealed = readerBeatChars(list[last]);
    state.readerUI.typing = false;
    state.readerUI.revealDone = true;
    // “跳到末尾”时把本段跨越的场记头标记为已见：已经跳过了，不再在末尾补弹。
    const skipTransition = readerSceneTransition();
    lastSceneIntroBaseKey = sceneIntroKey();
    if (skipTransition) lastSceneIntroBoundaryKey = `${state.reader?.turnId || ""}:${skipTransition.changedAt}`;
    rememberReaderPosition();
    render();
  }
  function openTurn(turn, index = 0, complete = false) {
    stopReaderTimers();
    activeBeatKey = "";
    state.readerUI.typing = false;
    state.readerUI.revealDone = true;
    const beats = beatsForTurn(turn, currentActor().name || "角色", knownCharacterNames());
    state.currentTurn = turn;
    state.reader = { beats, index, complete: complete || beats.length <= 1 || index >= beats.length - 1, mode: turn.kind === "opening" ? "opening" : "turn", turnId: turn.id };
    state.sheet = null;
    if (state.reader.complete) primeReaderFull();
    rememberReaderPosition();
    render();
  }

  // ---------- 存档操作 ----------
  async function manualSave() {
    if (state.busy) return;
    await pushSave("手动存档 · " + timeLine(world), "manual", { silent: false, rerender: true });
  }
  async function restoreSaveById(id) {
    const snapshot = saves.find((item) => item.id === id);
    if (!snapshot) return;
    const ok = await confirmDialog("读取这个存档？当前未保存的阅读进度会被替换（已有自动存档仍然保留）。", { title: "读取存档", okText: "读取" });
    if (!ok) return;
    restoreSnapshot(snapshot);
    try { syncMoodToNarration(latestNarrationForMood()); } catch (_) {}
    try { await persistSaves(); } catch (_) {}
    toast("已读取存档", "ok");
    render();
    try { await terminalController?.tick?.(); } catch (_) {}
  }
  async function deleteSaveById(id) {
    const snapshot = saves.find((item) => item.id === id);
    if (!snapshot) return;
    ensureSaveTree();
    const nodeId = snapshot.nodeId || "";
    if (nodeId && saveTree?.rootId === nodeId) { toast("根节点（开局）不可删除", "error"); return; }
    if (nodeId && saveTree?.currentId === nodeId) { toast("当前所在节点不可删除；请先回到其他节点", "error"); return; }
    const ok = await confirmDialog(`删除存档节点「${snapshot.label}」？该节点的分支会接回上一节点，其他路线保留。`, { title: "删除存档", okText: "删除", danger: true });
    if (!ok) return;
    saves = saves.filter((item) => item.nodeId !== nodeId && item.id !== id);
    if (nodeId && saveTree?.branches?.[nodeId]) {
      const node = saveTree.branches[nodeId];
      const parentId = node.parentId || null;
      for (const childId of node.children || []) {
        if (saveTree.branches[childId]) {
          saveTree.branches[childId].parentId = parentId;
          const snap = saves.find((item) => item.nodeId === childId);
          if (snap) snap.parentId = parentId;
        }
      }
      if (parentId && saveTree.branches[parentId]) {
        const siblings = (saveTree.branches[parentId].children || []).filter((child) => child !== nodeId);
        saveTree.branches[parentId].children = [...new Set([...siblings, ...(node.children || []).filter((child) => saveTree.branches[child])])];
      }
      delete saveTree.branches[nodeId];
      pruneSaveTree();
    }
    try { await persistSaves(); } catch (error) { toast("删除失败：" + error.message, "error"); }
    render();
  }
  async function returnToTitle() {
    if (state.busy) return;
    try { await pushSave("返回标题", "auto", { silent: true, readerOverride: readerSnapshot(), rerender: false }); } catch (_) {}
    location.hash = "#/";
  }
  async function goSettings() {
    if (state.busy) return;
    try { await pushSave("前往设置", "auto", { silent: true, readerOverride: readerSnapshot(), rerender: false }); } catch (_) {}
    location.hash = "#/settings?from=game";
  }
  async function goAssets() {
    if (state.busy) return;
    try { await pushSave("前往素材匹配", "auto", { silent: true, readerOverride: readerSnapshot(), rerender: false }); } catch (_) {}
    location.hash = "#/assets";
  }

  // ---------- 终端 ----------
  async function sendTerminal() {
    if (state.terminalBusy) return;
    const contact = currentContact();
    const text = (state.terminalDraft || "").trim();
    if (!contact || !text) return;
    playSfx("send");
    const history = ensureTerminalGreeting(contact);
    history.push({ from: "me", text: text.slice(0, 500), time: formatClock(Number(world.time) || 480) });
    state.terminalDraft = "";
    state.terminalBusy = true;
    render();
    try {
      const payload = {
        contact: { name: contact.name, persona: contact.persona || "", status: contact.status || "消息在线", role: contact.role || "" },
        message: text,
        history: history.slice(-12).map((item) => ({ from: item.from === "me" ? "me" : "them", text: item.text }))
      };
      const data = await api("/api/terminal/chat", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) });
      try { recordUsage(data.usage); } catch (_) {}
      if (data.noReply || !data.reply) history.push({ from: "them", text: "（已读不回）", time: formatClock(Number(world.time) || 480) });
      else history.push({ from: "them", text: String(data.reply).slice(0, 600), time: formatClock(Number(world.time) || 480) });
    } catch (error) {
      history.push({ from: "system", text: "发送失败：" + (error?.message || "网络异常"), time: formatClock(Number(world.time) || 480) });
    }
    state.terminalBusy = false;
    await pushSave("终端消息", "auto", { silent: true, readerOverride: readerSnapshot(), rerender: false });
    render();
    scrollTerminalBottom();
  }

  // ---------- 渲染 ----------
  function renderSheet() {
    const sheet = state.sheet;
    if (!sheet) return "";
    const wrap = (title, eyebrow, body, { wide = false, extra = "" } = {}) => `<div class="hud-sheet-wrap" data-hud="backdrop">
      <section class="hud-sheet ${wide ? "is-wide" : ""}" role="dialog" aria-modal="true" aria-label="${esc(title)}">
        <header class="hud-sheet-head">
          <div><span class="eyebrow">${esc(eyebrow)}</span><h2>${esc(title)}</h2></div>
          <div class="hud-sheet-head-actions">${extra}<button type="button" class="hud-sheet-close" data-hud="close-sheet" aria-label="关闭">${ICONS.close}</button></div>
        </header>
        <div class="hud-sheet-body" data-sheet-body>${body}</div>
      </section>
    </div>`;
    if (sheet.type === "status") return wrap("角色状态", "STATUS / 当前状态", statusSheet(), { wide: true });
    if (sheet.type === "menu") return wrap("菜单", "MENU / 控制", menuSheet());
    if (sheet.type === "saves") return wrap("存档", "SAVES / 本机存档", savesSheet());
    if (sheet.type === "history") return wrap("剧情回顾", "TRANSCRIPT / 本局记录", historySheet(), { wide: true });
    if (sheet.type === "backpack") return wrap("背包", "INVENTORY / 随身物品", backpackSheet());
    if (sheet.type === "map") return wrap("地图", "MAP / 当前地点", mapSheet(), { wide: true });
    if (sheet.type === "codex") return wrap("图鉴", "CODEX / 人物 · 世界 · 物品", codexSheet(), { wide: true });
    if (sheet.type === "terminal") return wrap("终端", "TERMINAL / 通讯", terminalSheet(), { wide: true });
    if (sheet.type === "actions") return wrap("行动卡", "ACTION DECK / 选择行动", actionsSheet());
    if (sheet.type === "control") return wrap("高级规则", "ADVANCED / 不熟悉请保持默认", controlSheet(), { wide: true });
    if (sheet.type === "plans") return wrap("约定 / 日程", "PLANS / 约定与未来 24 小时", plansSheet(), { wide: true });
    if (sheet.type === "commitments") return wrap("约定", "COMMITMENTS / 约定与检查点", commitmentsSheet(), { wide: true });
    if (sheet.type === "schedule") return wrap("日程 / 未来", "SCHEDULE / 接下来 24 小时", scheduleSheet(), { wide: true });
    return "";
  }

  function scenarioSchedule() {
    try {
      const list = Array.isArray(scenario?.schedule) && scenario.schedule.length ? scenario.schedule : defaultScenarioSchedule();
      return list;
    } catch (_) { return defaultScenarioSchedule(); }
  }

  function scheduleSheet() {
    const now = Number(world.time) || 0;
    let frontier = { candidates: [] };
    try { frontier = buildFutureFrontier(world, { now, horizonMinutes: 1440 }); } catch (_) {}
    const kindLabel = { obligation: "义务", commitment: "约定", "commitment-checkpoint": "约定检查点", automation: "自动事件", order: "订单", "pending-event": "待发生事件", "actor-intent": "角色意图", intersection: "联合事件" };
    const rows = [];
    for (const candidate of frontier.candidates || []) {
      const dueAt = Number(candidate.dueAt) || 0;
      if (!dueAt) continue;
      rows.push({ at: dueAt, title: candidate.title || kindLabel[candidate.kind] || "事件", kind: kindLabel[candidate.kind] || candidate.kind || "事件", place: candidate.place || "", detail: candidate.summary || candidate.description || "", source: "frontier" });
    }
    for (const entry of scenarioSchedule()) {
      const minute = Number(entry?.minute ?? (String(entry?.time || "").split(":").reduce((total, part) => total * 60 + Number(part), 0)));
      if (!Number.isFinite(minute)) continue;
      const dayStart = Math.floor(now / 1440) * 1440;
      let at = dayStart + minute;
      if (at <= now) at += 1440;
      rows.push({ at, title: entry.title || entry.label || "日程", kind: "日程", place: entry.note || "", detail: entry.note || "", source: "schedule" });
    }
    for (const event of Array.isArray(world.timeline) ? world.timeline : []) {
      if (event?.kind !== "player-major-event" || event.status !== "scheduled") continue;
      rows.push({ at: Number(event.at ?? event.startAt) || 0, title: event.payload?.title || "自定义事件", kind: "自定义事件", place: event.payload?.audience || "", detail: event.payload?.description || "", source: "major" });
    }
    for (const item of Array.isArray(world.actorIntents) ? world.actorIntents : []) {
      if (item.status && item.status !== "planned") continue;
      const dueAt = Number(item.dueAt) || 0;
      if (dueAt > now) rows.push({ at: dueAt, title: item.title || "角色意图", kind: "角色意图", place: item.place || actorName(item.actorId) || "", detail: item.description || "", source: "intent" });
    }
    rows.sort((a, b) => a.at - b.at);
    const dayOf = (at) => Math.floor((Number(at) || 0) / 1440);
    const today = dayOf(now);
    const groups = new Map();
    for (const row of rows) {
      const delta = dayOf(row.at) - today;
      const key = delta <= 0 ? "今日 / 即将" : delta === 1 ? "明日" : `第 ${dayOf(row.at) + 1} 天`;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(row);
    }
    const html = rows.length ? [...groups.entries()].map(([label, list]) => `<div class="future-group"><h3>${esc(label)} <small>${list.length} 项</small></h3>${list.map((row) => `<article class="future-row"><time>${esc(formatClock(Number(row.at) || 0))}</time><span class="future-main"><b>${esc(row.title)}</b><small>${esc([row.place, row.detail].filter(Boolean).join(" · ").slice(0, 110))}</small></span><span class="future-kind">${esc(row.kind)}</span></article>`).join("")}</div>`).join("") : `<p class="data-note">接下来 24 小时没有已安排的日程、约定、订单、自动事件或角色意图。日程来自当前场景/世界书与默认作息；约定、订单、角色意图由 AI 记录。</p>`;
    return `<div class="schedule-sheet">
      <p class="data-note">只读预览 · 接下来 24 小时。日程来自当前场景/世界书与默认作息；约定、订单、自动事件、角色意图与自定义事件由 AI / 玩家写入；终端「时间表」「补给单」可查看完整列表。</p>
      ${html}
    </div>`;
  }

  function sceneVisual() {
    try {
      return resolveSceneVisual(catalog, {
        sceneName: displayScene().name,
        location: displayLocation(),
        title: scenario?.title || "",
        time: Number(world.time) || 0
      });
    } catch (_) { return null; }
  }

  function currentBundleId() { return String(bootData?.bundle?.id || bootData?.library?.id || "").trim(); }
  function actorPortraitFor(actor) {
    if (!actor) return null;
    let visual = null;
    try {
      // 玩家提供的角色素材最高优先级（玩家与 NPC 都先找精确匹配的素材）；当前书库素材优先、找不到再全量兜底。
      visual = resolveActorVisual(catalog, actor, world, { bundleId: currentBundleId() });
    } catch (_) {}
    if (!visual?.image) {
      // 角色记录里直接绑定了素材 id / 头像字段时，也按素材处理（即使 id/名字与素材表不同）。
      try {
        const assetId = String(actor.portraitAssetId || actor.assetId || "").trim();
        const direct = String(actor.stageImage || actor.portrait || "").trim();
        let asset = null;
        if (assetId) asset = (catalog?.characters || []).find((item) => item?.id === assetId) || null;
        const base = asset?.visual?.base || {};
        const avatar = asset?.visual?.avatar || {};
        const assetImage = String(base.file || base.url || base.src || "").trim();
        const image = assetImage || direct;
        if (image) {
          const ratio = Number(asset?.visual?.stage?.waistRatio);
          visual = { image, assetId: asset?.id || assetId, stage: asset?.visual?.stage || null, variant: "" };
          if (!Number.isFinite(ratio)) visual.stage = null;
        }
      } catch (_) {}
    }
    let fallback = null;
    try { fallback = stageFallbackPortrait(actor); } catch (_) {}
    return pickActorPortrait({ actor, visual, fallback });
  }

  function knownCharacters() {
    const map = new Map();
    const add = (item) => {
      if (!item || !item.id) return;
      map.set(item.id, { ...(map.get(item.id) || {}), ...item });
    };
    add(currentActor());
    for (const item of world.actors || []) add(item);
    for (const item of bootData?.characterSources || []) add(item);
    for (const item of (bootData?.entities || []).filter((entry) => entry?.kind === "character")) add(item);
    return [...map.values()];
  }

  function knownCharacterNames() {
    const names = new Set();
    for (const item of knownCharacters()) if (item?.name) names.add(String(item.name).trim());
    const beat = state.reader?.beats?.[state.reader?.index];
    if (beat?.speaker && !["角色", "旁白", "未知", "你"].includes(String(beat.speaker).trim())) names.add(String(beat.speaker).trim());
    return [...names].filter(Boolean);
  }

  // 单人 / 双人立绘：按「当前这一页/逻辑段」决定角色2与说话人；当前台词是谁就高亮谁，角色2随逻辑段切换。
  function stageHistoryBeats() {
    const currentId = state.currentTurn?.id || "";
    const list = [];
    for (const turn of transcript.slice(-6)) {
      if (!turn || turn.id === currentId) continue;
      if (!String(turn.narration || turn.text || "").trim()) continue;
      try { list.push(...beatsForTurn(turn, currentActor().name || "角色", knownCharacterNames())); } catch (_) {}
    }
    return list;
  }

  function buildStageCast() {
    const actor = currentActor();
    const beat = state.reader?.beats?.[state.reader?.index] || {};
    const scene = currentScene();
    const candidates = knownCharacters().filter((item) => item && item.id && item.id !== actor.id && item.lifecycleState !== "dead" && item.kind !== "system");
    const resolved = resolveStageCast({ actor, beat, beats: state.reader?.beats || [], historyBeats: stageHistoryBeats(), scene, candidates, lastPartnerId: state.lastPartnerId || "" });
    const partner = resolved.partner || null;
    if (partner?.id && !partner.genericNpc) state.lastPartnerId = partner.id;
    const activeId = resolved.activeId || "";
    // 所见即所得：只给本页真正出现/说话/被点名的角色立绘；没有戏份就空台，不默认挂玩家。
    const playerVisible = Boolean(resolved.playerVisible);
    const entries = playerVisible && partner
      ? [{ actor, side: "left" }, { actor: partner, side: "right" }]
      : partner
        ? [{ actor: partner, side: "center" }]
        : playerVisible
          ? [{ actor, side: "center" }]
          : [];
    const baseCast = entries.map(({ actor: member, side }) => {
      const portrait = actorPortraitFor(member);
      return { id: member.id, actor: member, side, portrait, waist: portrait?.waist || 0, active: Boolean(activeId && activeId === member.id) };
    });
    // 首次入场只淡入；场景内新加入的角色从侧边滑入；换边滑动；离开的角色滑出（覆盖层）。
    const plan = planCastTransition(state.lastCastSnapshot || [], baseCast, { playerId: actor.id });
    state.lastCastSnapshot = baseCast;
    state.lastCastIds = baseCast.map((item) => item.id);
    return {
      double: Boolean(partner),
      speakerId: activeId,
      partnerId: partner?.id || "",
      cue: resolved.cue || "",
      cast: plan.cast,
      leaving: plan.leaving,
      relay: plan.relay,
      performance: resolveBeatPerformance(beat)
    };
  }

  function actorRowHtml({ actor, side, portrait, active, waist, entering, joining, shift }, { leaving = false, performance = null } = {}) {
    const classes = [
      "hud-actor", `is-${side}`,
      leaving ? "is-leaving" : "",
      !leaving && active ? "is-speaking" : "",
      portrait?.kind === "fallback" ? "is-fallback" : "is-custom",
      !leaving && entering && !joining ? "is-entering" : "",
      !leaving && joining ? "is-joining" : "",
      !leaving && shift ? `is-shifting ${shift}` : "",
      leaving ? "is-departing" : ""
    ].filter(Boolean).join(" ");
    const performEmotion = !leaving && active && performance?.active ? performance.emotion : "";
    const performMotion = !leaving && active && performance?.active ? performance.motion : "";
    const emote = !leaving && active && performance?.active ? performance.emote : "";
    const stageMeta = portrait?.stage && typeof portrait.stage === "object" ? ` data-stage="${esc(JSON.stringify(portrait.stage))}"` : "";
    return `<div class="${classes}" data-actor-id="${esc(actor.id || "")}" data-actor-name="${esc(actor.name || "")}" data-body="${portrait?.kind === "fallback" ? "fallback" : "full"}"${stageMeta}${performEmotion ? ` data-emotion="${esc(performEmotion)}"` : ""}${performMotion ? ` data-motion="${esc(performMotion)}"` : ""}${leaving ? ' data-leaving="1"' : ""} style="--speaker-color:${speakerColor(actor.name)}${waist ? `;--waist:${waist}` : ""}">${portrait?.src ? `<img src="${esc(portrait.src)}" alt="${esc(actor.name || "")}" draggable="false">` : ""}${emote && EMOTE_ICONS[emote] ? `<span class="actor-emote" data-emote="${esc(emote)}" aria-hidden="true">${EMOTE_ICONS[emote]}</span>` : ""}</div>`;
  }

  function stageHtml(stage) {
    if (!stage?.cast?.length && !stage?.leaving?.length) return `<div class="hud-stage"></div>`;
    const leavingRows = (stage.leaving || []).map((entry) => actorRowHtml(entry, { leaving: true })).join("");
    const rows = stage.cast.map((entry) => actorRowHtml(entry, { performance: stage.performance })).join("");
    return `<div class="hud-stage"><div class="hud-cast ${stage.double ? "is-double" : "is-single"} ${stage.speakerId ? "has-speaker" : ""} ${stage.relay ? "is-relay" : ""}" data-cast-mode="${stage.double ? "double" : "single"}" data-cast="${esc(stage.cast.map((entry) => entry.actor.name || "").join("|"))}" data-active-id="${esc(stage.speakerId || "")}" data-partner-id="${esc(stage.partnerId || "")}" data-cast-cue="${esc(stage.cue || "")}">${leavingRows}${rows}</div></div>`;
  }

  // 退场覆盖层只播放一次滑出/淡出动画，结束后移除；减少动态时立即移除。
  function pruneLeavingActors() {
    const nodes = container.querySelectorAll(".hud-actor.is-leaving");
    if (!nodes.length) return;
    const reduce = (() => { try { return window.matchMedia("(prefers-reduced-motion: reduce)").matches === true; } catch (_) { return false; } })();
    nodes.forEach((node) => {
      let done = false;
      const remove = () => { if (done) return; done = true; try { node.remove(); } catch (_) {} };
      if (reduce) { remove(); return; }
      node.addEventListener("animationend", remove, { once: true });
      window.setTimeout(remove, 760);
    });
  }

  // 主角专属立绘：按“透明内容包围盒 + 底部轮廓”区分全身/半身（不再只看原图高宽比）。
  // 全身像腰线≈66%（或素材检测到的 waistRatio）；半身像底边即腰线；带透明留白的 2:3 全身像也能正确卡腰。
  function syncPortraitGeometry() {
    container.querySelectorAll(".hud-actor:not(.is-leaving) img").forEach((img) => {
      const actorNode = img.closest(".hud-actor");
      if (!actorNode) return;
      const apply = () => {
        if (!img.naturalWidth || !img.naturalHeight) return;
        applyPortraitBody(actorNode, img).catch(() => {});
      };
      if (img.complete && img.naturalWidth) apply();
      else if (!img.dataset.geoBound) {
        img.dataset.geoBound = "1";
        img.addEventListener("load", apply, { once: true });
      }
    });
  }

  function statusCard() {
    const actor = currentActor();
    const scene = currentScene();
    const descriptors = actor.descriptors || {};
    const conditionText = (Array.isArray(actor.conditions) && actor.conditions.length ? actor.conditions.join(" · ") : "正常");
    const wallet = walletAmount(actor);
    const currency = currencyName();
    return `<button type="button" class="hud-status" data-hud="status" aria-label="查看角色状态">
      <span class="hud-status-time"><b>${esc(formatClock(Number(world.time) || 0))}</b><em>${esc(dayLine(world))}</em></span>
      <span class="hud-status-who"><b>${esc(actor.name || "角色")}</b><i>${esc(displayLocation())}</i></span>
      <span class="hud-status-strip">
        <span class="hud-dots" aria-hidden="true">
          <i class="hud-dot ${toneFor(descriptors.health)}" title="健康：${esc(descriptors.health || "健康")}"></i>
          <i class="hud-dot ${toneFor(descriptors.sanity)}" title="精神状态：${esc(descriptors.sanity || "稳定")}"></i>
          <i class="hud-dot ${toneFor(descriptors.satiety)}" title="饱食度：${esc(descriptors.satiety || "正常")}"></i>
          <i class="hud-dot ${toneFor(conditionText)}" title="特殊状态：${esc(conditionText)}"></i>
        </span>
        <span class="hud-temp" data-band="${esc(tempBand())}" title="当前地点温度">温度 <b>${esc(sceneTempText())}</b></span>
        <span class="hud-wallet" title="${esc(currency)} ${esc(wallet)}"><i class="hud-coin" aria-hidden="true"></i><b>${esc(wallet)}</b><em>${esc(currency)}</em></span>
      </span>
    </button>`;
  }

  function outcomeChipsHtml() {
    const turn = state.currentTurn;
    if (!turn || turn.kind !== "turn") return "";
    const chips = [];
    if (turn.success === true) chips.push(`<span class="hud-chip is-ok">成功</span>`);
    else if (turn.success === false) chips.push(`<span class="hud-chip is-bad">失败</span>`);
    else if (turn.blocker) chips.push(`<span class="hud-chip is-bad">未执行</span>`);
    if (turn.check?.roll != null) chips.push(`<span class="hud-chip">d${turn.check.type === "d12" ? 12 : 20} ${esc(turn.check.roll)} / ${esc(turn.check.target)}</span>`);
    if (Number(turn.timeCost) > 0) chips.push(`<span class="hud-chip">+${esc(Number(turn.timeCost))} 分钟</span>`);
    if (turn.action?.preset) chips.push(`<span class="hud-chip">${esc(turn.action.preset)}</span>`);
    if (turn.mode && turn.mode !== "strict") chips.push(`<span class="hud-chip">${esc(STATE_MODES[turn.mode]?.shortLabel || turn.mode)}</span>`);
    if (turn.auditNote) chips.push(`<span class="hud-chip is-bad">审计降级</span>`);
    return chips.length ? `<span class="hud-chips">${chips.join("")}</span>` : "";
  }

  function readerToolsHtml() {
    const speed = READER_SPEEDS[state.readerUI.speed] || READER_SPEEDS.normal;
    return `<span class="hud-reader-tools">
      <button type="button" class="hud-reader-tool ${state.readerUI.auto ? "is-on" : ""}" data-hud="reader-auto" aria-pressed="${state.readerUI.auto}" title="自动播放">自动</button>
      <button type="button" class="hud-reader-tool ${state.readerUI.skipRead ? "is-on" : ""}" data-hud="reader-skipread" aria-pressed="${state.readerUI.skipRead}" title="快进已读">快进</button>
      <button type="button" class="hud-reader-tool" data-hud="reader-speed" title="文本速度（慢/中/快/即时）">${esc(speed.label)}</button>
    </span>`;
  }

  function syncReaderToolbar() {
    const old = container.querySelector(".hud-reader-tools");
    if (!old) return;
    const holder = document.createElement("div");
    holder.innerHTML = readerToolsHtml();
    const next = holder.firstElementChild;
    if (next) old.replaceWith(next);
  }

  function beatInnerHtml({ beat, index, total, names = [], complete = false, revealDone = true }) {
    // 一次性渲染完整正文（未揭示字符先 visibility:hidden 占位）：整块高度从第一帧就固定，
    // 阅读器可把文字稳定地垂直居中，打字过程中不会因为行数增加而上下“乱窜”。
    const full = beatHtml(beat, index, total, names, null);
    const items = revealDone && beat && beat.type !== "system" ? readerItemsHtml(beat.text || "") : "";
    const outcome = revealDone && complete ? `<div class="hud-outcome-row">${outcomeChipsHtml()}</div>` : "";
    const extras = items || outcome ? `<div class="hud-beat-extra">${items}${outcome}</div>` : "";
    return `${full}${extras}`;
  }

  function readerHtml() {
    const beats = state.reader.beats || [];
    const index = Math.max(0, Math.min(beats.length - 1, state.reader.index));
    const beat = beats[index] || { type: "narration", text: "" };
    const complete = state.reader.complete;
    const revealDone = state.readerUI.revealDone;
    const scene = currentScene();
    const names = knownCharacterNames();
    // 不追加额外收束提示块（用户要求删掉）；最后一段打完只靠行动卡轻跳/placeholder 提示下一步。
    const typingAttr = state.readerUI.typing ? "1" : "0";
    // 对齐桌面阅读器：头部「场景 / 页码·点击继续」；正文；底部固定行动栏；不再单独占一行「轻触继续」，跳到末尾收进头部。
    return `<div class="hud-reader ${complete ? "is-complete" : ""}" data-hud="reader" data-typing="${typingAttr}" data-revealed="${state.readerUI.revealed}">
      <div class="hud-reader-meta">
        <span class="hud-scene-tag"><i>场景</i><b>${esc(displayLocation())}</b></span>
        <span class="hud-reader-meta-right">
          ${complete ? "" : readerToolsHtml()}
          ${complete ? "" : `<button type="button" class="hud-skip" data-hud="skip">跳到末尾</button>`}
          <em class="hud-reader-progress">${index + 1} / ${beats.length}${complete ? " · 本次结束" : " · 点击继续"}</em>
        </span>
      </div>
      <div class="hud-beat" data-reader-beat><div class="hud-beat-inner">${beatInnerHtml({ beat, index, total: beats.length, names, complete, revealDone })}</div></div><div class="hud-beat-more" data-beat-more hidden aria-hidden="true">↓ 下滑</div>
    </div>`;
  }

  // 读完最后一 beat 且玩家尚未开始行动时：让「选择行动卡」轻轻跳动，提示“现在该做什么”。
  // 一旦选了卡、输入了内容、打开面板/预览或正在忙，就停止跳动（不打扰正在操作的人）；打字机未打完时也不跳。
  function actionNudgeActive() {
    const beats = state.reader?.beats || [];
    const atLast = state.reader?.index >= beats.length - 1;
    return Boolean(
      state.reader?.complete && state.readerUI.revealDone && atLast && !state.busy &&
      !state.selectedPreset && !String(state.draftInput || "").trim() &&
      !state.sheet && !state.preview
    );
  }

  // 行动栏对齐桌面阅读器：亮色「终端」+「行动卡」+ 亮色输入框 + 青色「行动」，常驻面板底部；阅读中仅锁行动控件，终端可照常打开。
  function actionBarHtml(locked = false) {
    const presetLabel = state.selectedPreset || "选择行动卡";
    const nudge = !locked && actionNudgeActive();
    const prompt = locked
      ? "读完本段后再选择行动…"
      : (state.selectedPreset ? `描述你的「${state.selectedPreset}」行动…` : (nudge ? "选好行动卡，或直接写下你要做的事…" : "先选择行动卡，再描述你的行动…"));
    const dis = locked ? "disabled" : "";
    return `<div class="hud-actionbar ${locked ? "is-locked" : ""}" data-actionbar ${locked ? 'aria-disabled="true"' : ""}>
      <button type="button" class="hud-terminal hud-terminal-btn ${state.terminalUnread ? "has-unread" : ""} ${unreadPulseActive("terminal") ? "is-pulse" : ""}" data-hud="terminal" aria-label="打开终端">${ICONS.terminal}<span>终端</span>${state.terminalUnread ? `<i class="hud-dock-dot hud-terminal-dot" aria-hidden="true"></i>` : ""}</button>
      <button type="button" class="hud-deck ${nudge ? "is-nudge" : ""}" data-hud="actions" aria-label="${nudge ? "选择行动卡（现在可以行动）" : "选择行动卡"}" ${dis}>${ICONS.codex}<span>行动卡<b>${esc(presetLabel)}</b></span></button>
      <div class="hud-input-wrap"><input id="hudActionInput" data-hud-input="action" type="text" inputmode="text" enterkeyhint="send" autocomplete="off" placeholder="${esc(prompt)}" value="${esc(state.draftInput)}" maxlength="300" aria-label="行动描述" ${dis}></div>
      <button type="button" class="hud-send" data-hud="send" aria-label="执行行动" ${dis}>${ICONS.send}<span>行动</span></button>
    </div>`;
  }

  // ---------- 行动预览（裁决后、结算前）：展示步骤/风险/检定/硬约束/因果/声望，由玩家确认或取消 ----------
  function requestActionPreview(info) {
    return new Promise((resolve) => {
      clearStageTimeout();
      if (overallAbortTimer) { window.clearTimeout(overallAbortTimer); overallAbortTimer = 0; }
      if (busyTimer) { window.clearInterval(busyTimer); busyTimer = 0; }
      activeAbort = null;
      activeAbortReason = "";
      state.busy = false;
      state.busyText = "";
      state.busyDetail = "";
      state.busyStartedAt = 0;
      state.preview = info;
      previewResolver = resolve;
      render();
    });
  }

  function resolveActionPreview(ok) {
    const resolve = previewResolver;
    previewResolver = null;
    state.preview = null;
    if (resolve) resolve(Boolean(ok));
  }

  function constraintEntryText(entry) {
    if (!entry || typeof entry !== "object") return String(entry || "").trim();
    return String(entry.action || entry.label || entry.description || entry.id || "").trim();
  }

  function actionPreviewHtml() {
    const p = state.preview;
    if (!p) return "";
    const riskLabels = { safe: "安全", low: "低", medium: "中", high: "高" };
    const checkText = p.check && p.check.type !== "none" ? `掷骰 d20 ≤ ${esc(p.check.target ?? "?")}` : "不用掷骰";
    const steps = Array.isArray(p.steps) ? p.steps : [];
    const hard = p.hard || {};
    const hasHard = (hard.must || []).length || (hard.allow || []).length || (hard.deny || []).length || hard.context;
    const stepPlan = steps.length > 1
      ? `<ol class="apv-steps">${steps.map((step) => `<li><b>${esc(step.label || "步骤")}</b><small>${esc(Number(step.time) || 0)} 分钟 · 风险 ${esc(riskLabels[step.risk] || step.risk || "—")}${step.check && step.check.type !== "none" ? ` · 掷骰 d20 ≤ ${esc(step.check.target ?? "?")}` : " · 不用掷骰"}</small></li>`).join("")}</ol>`
      : "";
    const descText = p.description && p.description !== p.label ? p.description : "";
    const inputText = p.input && p.input !== descText && p.input !== p.label ? p.input : "";
    const lines = [];
    if (p.violation) lines.push(`<p class="apv-warn"><b>强加因果：这个行动把还没发生的事当成了原因</b>${esc(p.causality?.reason || "你不能把尚未发生或未建立的事件当成既成原因")}。确认后将承受反噬，并降级为一次「强加因果」。</p>`);
    else if (p.causality?.assessment === "positive") lines.push(`<p class="apv-good"><b>因果正判：这个行动有前因支撑</b>${esc(p.causality.reason || "行动以已有的因打开了一条新的路径")}。</p>`);
    if (p.attempt && (p.reasons || []).length) lines.push(`<p class="apv-warn"><b>条件不足，只能试一试</b>${esc((p.reasons || []).map(reasonLabel).join("；"))}。这次只会作为一次「尝试」，不会直接实现你声称的结果。</p>`);
    if (p.reputationSeverity && p.reputationSeverity !== "none") lines.push(`<p class="apv-warn"><b>预计声望影响：别人对你的看法可能变化</b>${esc(({ minor: "轻微", major: "明显", severe: "严重" })[p.reputationSeverity] || p.reputationSeverity)}。</p>`);
    if (p.relevance && p.relevance !== "relevant") lines.push(`<p class="apv-note"><b>AI 判断</b>${esc(p.relevance === "irrelevant" ? "这个行动与当前情况关系不大" : "这个行动和当前情况关系不太大")}。</p>`);
    return `<div class="action-preview" data-action-preview>
      <div class="action-preview-backdrop" data-preview-backdrop></div>
      <section class="action-preview-card" role="dialog" aria-modal="true" aria-label="行动预览">
        <header class="action-preview-head">
          <div><span class="eyebrow">ACTION PREVIEW / 行动预览</span><h2>${esc(p.label || "行动")}</h2></div>
          <button type="button" class="action-preview-close" data-hud="preview-cancel" aria-label="取消行动">×</button>
        </header>
        ${descText ? `<p class="action-preview-desc">${esc(descText)}</p>` : ""}
        ${inputText ? `<p class="action-preview-input"><span>你的描述</span>${esc(inputText)}</p>` : ""}
        ${hasHard ? `<div class="apv-hard"><span class="apv-label">角色行为限制（来自高级规则）</span>${(hard.must || []).length ? `<div><b>必须做到</b>${esc(hard.must.map(constraintEntryText).filter(Boolean).join(" · "))}</div>` : ""}${(hard.deny || []).length ? `<div><b>不能做</b>${esc(hard.deny.map(constraintEntryText).filter(Boolean).join(" · "))}</div>` : ""}${(hard.allow || []).length ? `<div><b>可以例外</b>${esc(hard.allow.map(constraintEntryText).filter(Boolean).join(" · "))}</div>` : ""}${hard.context ? `<p>${esc(String(hard.context).slice(0, 220))}</p>` : ""}</div>` : ""}
        ${stepPlan}
        <div class="apv-meta">
          <span><b>${esc(steps.length > 1 ? `连续动作 ${steps.length} 步 · 共 ${Number(p.totalTime) || 0} 分钟` : `${Number(p.time) || 0} 分钟`)}</b></span>
          <span>风险 ${esc(riskLabels[p.risk] || p.risk || "—")}</span>
          <span>${checkText}</span>
        </div>
        ${lines.join("")}
        <p class="apv-hint">确认执行后才会推进时间、掷骰并写入结果；取消不消耗时间、不改状态。</p>
        <div class="apv-actions">
          <button type="button" class="btn" data-hud="preview-cancel">取消</button>
          <button type="button" class="btn primary" data-hud="preview-confirm">${esc(p.primaryLabel || "执行")}</button>
        </div>
      </section>
    </div>`;
  }

  function busyHtml() {
    return `<div class="hud-busy" role="status" aria-live="polite"><div class="hud-busy-card"><span class="hud-spinner"></span><b data-busy-title>${esc(state.busyText || "正在处理…")}</b><small data-busy-detail>${esc(state.busyDetail || "AI 正在裁决与叙述，请稍候")}</small><div class="hud-busy-meta">已等待 <b data-busy-elapsed>${esc(busyElapsedSeconds())}s</b> · 响应来自 AI 提供方</div><button type="button" class="hud-busy-cancel" data-hud="cancel-action">取消本次行动</button></div></div>`;
  }

  function unreadInventoryCounts(actor) {
    const out = {};
    for (const [name, value] of Object.entries(actor?.inventory || {})) {
      const n = typeof value === "object" && value !== null ? (Number(value.count) || 1) : (Number(value) || 0);
      if (n > 0) out[name] = n;
    }
    return out;
  }
  // 红点不早不晚：新物品/终端消息按当前回合的 beat 文本定位；定位不到就落在最后一个叙事 beat（读完才亮）。
  function buildUnreadCues({ beforeWorld, afterWorld, beats, extras = {}, tickSummary = {} } = {}) {
    const actorBefore = (beforeWorld?.actors || []).find((item) => item.id === actorId) || {};
    const actorAfter = (afterWorld?.actors || []).find((item) => item.id === actorId) || {};
    const beforeInv = unreadInventoryCounts(actorBefore);
    const afterInv = unreadInventoryCounts(actorAfter);
    const newItems = Object.keys(afterInv).filter((name) => afterInv[name] > Number(beforeInv[name] || 0));
    const list = Array.isArray(beats) ? beats : [];
    const lastBeat = Math.max(0, list.length - 1);
    let lastNarration = lastBeat;
    for (let i = list.length - 1; i >= 0; i -= 1) { if (list[i]?.type === "narration") { lastNarration = i; break; } }
    const beatText = (i) => String(list[i]?.text || "").replace(/\s+/g, "");
    const findBeat = (needles, preferLast = false) => {
      let hit = -1;
      for (let i = 0; i < list.length; i += 1) {
        const text = beatText(i);
        if (!text) continue;
        if (needles.some((needle) => { const key = String(needle || "").replace(/\s+/g, ""); return key.length >= 2 && text.includes(key); })) {
          hit = i;
          if (!preferLast) return i;
        }
      }
      return hit;
    };
    const cues = [];
    for (const name of newItems) {
      const idx = findBeat([name], false);
      cues.push({ kind: "item", name, beatIndex: idx >= 0 ? idx : lastNarration });
    }
    const sources = [];
    const beforeTimeline = Array.isArray(beforeWorld?.timeline) ? beforeWorld.timeline : [];
    const afterTimeline = Array.isArray(afterWorld?.timeline) ? afterWorld.timeline : [];
    const beforeIds = new Set(beforeTimeline.map((entry) => entry?.id).filter(Boolean));
    for (const entry of afterTimeline) {
      if (!entry || beforeIds.has(entry.id) || entry.kind !== "terminal-chat") continue;
      if (entry.payload?.from === "me" || !(entry.participants || []).includes(actorId)) continue;
      const payload = entry.payload || {};
      sources.push({ text: payload.text || "", names: [payload.contactName], keywords: [payload.contactName, "终端", "消息", "通讯", "发来", "回复"] });
    }
    const beforeLogs = Array.isArray(beforeWorld?.log) ? beforeWorld.log : [];
    const terminalLogKinds = new Set(["terminal", "order", "supplier", "automation", "notice", "commitment", "terminal-chat"]);
    for (const entry of (Array.isArray(afterWorld?.log) ? afterWorld.log : []).slice(beforeLogs.length)) {
      if (entry?.kind && !terminalLogKinds.has(entry.kind)) continue;
      sources.push({ text: entry?.text || "", names: newItems, keywords: ["订单", "送达", "自动", "终端", "物品", "收货", "提醒"] });
    }
    const beforeNoticeIds = new Set((beforeWorld?.meta?.pendingNotices || []).map((notice) => notice?.id).filter(Boolean));
    for (const notice of (afterWorld?.meta?.pendingNotices || [])) {
      if (!notice || beforeNoticeIds.has(notice.id)) continue;
      sources.push({ text: notice.text || "", names: newItems, keywords: [notice.kind, "通知", "提示", "消息", "终端"] });
    }
    for (const delivery of (tickSummary?.delivered || [])) sources.push({ text: delivery.item || "", names: [delivery.item, ...newItems], keywords: [delivery.item, "送达", "订单", "包裹"] });
    for (const auto of (tickSummary?.automations || [])) sources.push({ text: auto.label || "", names: newItems, keywords: [auto.label, "自动", "提醒"] });
    const terminalBeats = new Set();
    for (const source of sources) {
      let idx = -1;
      const clean = String(source.text || "").replace(/\s+/g, "");
      for (const len of [14, 10, 8, 6]) {
        const snip = clean.slice(0, len);
        if (snip.length < 6) continue;
        idx = findBeat([snip], true);
        if (idx >= 0) break;
      }
      if (idx < 0) idx = findBeat(source.names.filter(Boolean), true);
      if (idx < 0) idx = findBeat(source.keywords.filter(Boolean), true);
      terminalBeats.add(idx >= 0 ? idx : lastNarration);
    }
    if (state.pendingTerminalAsync) { if (!terminalBeats.size) terminalBeats.add(lastNarration); state.pendingTerminalAsync = false; }
    for (const beatIndex of terminalBeats) cues.push({ kind: "terminal", beatIndex });
    return cues;
  }
  function applyUnreadCues(index) {
    const at = Number(index) || 0;
    const list = Array.isArray(state.pendingUnread) ? state.pendingUnread : [];
    if (list.length) {
      const rest = [];
      for (const cue of list) {
        if (Number(cue.beatIndex) <= at) {
          if (cue.kind === "item" && cue.name) {
            state.backpackUnread.add(cue.name);
            state.unreadPulse = { ...(state.unreadPulse || {}), backpack: Date.now() };
          } else if (cue.kind === "terminal") {
            state.terminalUnread = true;
            state.unreadPulse = { ...(state.unreadPulse || {}), terminal: Date.now() };
          }
        } else rest.push(cue);
      }
      state.pendingUnread = rest;
    }
    if (state.pendingTerminalAsync && (state.reader?.complete || at >= Math.max(0, (state.reader?.beats?.length || 1) - 1))) {
      state.pendingTerminalAsync = false;
      state.terminalUnread = true;
      state.unreadPulse = { ...(state.unreadPulse || {}), terminal: Date.now() };
    }
  }
  function syncInventoryUnread() {
    const now = unreadInventoryCounts(currentActor());
    if (!state.lastInventorySnapshot) { state.lastInventorySnapshot = now; return; }
    const previous = state.lastInventorySnapshot;
    const added = Object.keys(now).filter((name) => now[name] > Number(previous[name] || 0));
    state.lastInventorySnapshot = now;
    if (!added.length) return;
    const queued = new Set((state.pendingUnread || []).filter((cue) => cue.kind === "item").map((cue) => cue.name));
    const fresh = added.filter((name) => !queued.has(name));
    if (!fresh.length) return;
    if (state.reader && !state.reader.complete && state.reader.mode === "turn") {
      const last = Math.max(0, (state.reader.beats?.length || 1) - 1);
      for (const name of fresh) state.pendingUnread.push({ kind: "item", name, beatIndex: last });
      return;
    }
    for (const name of fresh) state.backpackUnread.add(name);
    state.unreadPulse = { ...(state.unreadPulse || {}), backpack: Date.now() };
  }
  function clearUnreadKind(kind) {
    if (kind === "backpack") {
      state.backpackUnread.clear();
      state.pendingUnread = (state.pendingUnread || []).filter((cue) => cue.kind !== "item");
      state.unreadPulse = { ...(state.unreadPulse || {}), backpack: 0 };
    } else {
      state.terminalUnread = false;
      state.pendingUnread = (state.pendingUnread || []).filter((cue) => cue.kind !== "terminal");
      state.pendingTerminalAsync = false;
      state.unreadPulse = { ...(state.unreadPulse || {}), terminal: 0 };
    }
  }

  function render() {
    if (destroyed || !world) return;
    // 红点：只在读到对应 beat 时亮起；读档/回看时清掉上一轮未处理的红点，按当前状态重新开始。
    const readerTurnId = state.reader?.turnId || "";
    if (state.unreadTurnId !== readerTurnId) {
      state.unreadTurnId = readerTurnId;
      state.pendingUnread = [];
      state.pendingTerminalAsync = false;
      state.deferTerminalUnread = false;
      state.lastInventorySnapshot = unreadInventoryCounts(currentActor());
    }
    if (!state.deferTerminalUnread) {
      syncInventoryUnread();
      applyUnreadCues(state.reader?.index || 0);
    }
    // 任何一次重绘时若已无输入焦点（例如发送行动后旧输入框被替换），立即清零键盘偏移，阅读带回到可视区底部。
    if (kbOffset !== 0 && !isEditableFocused()) kbOffset = 0;
    prepareReaderPlayback();
    const reading = !state.reader.complete;
    const actionLocked = reading || state.readerUI.typing;
    const actionUnlock = takeActionbarUnlock(actionLocked);
    if (actionUnlock) { try { playSfx("uiUnlock"); } catch (_) {} }
    const scene = sceneVisual();
    const stage = buildStageCast();
    const beatNow = state.reader.beats?.[state.reader.index] || { type: "narration", text: "" };
    // 场景背景切换：旧背景保留一层淡出，新背景淡入；不再硬切。
    const sceneImage = scene?.image || "";
    const previousSceneImage = state.lastSceneImage || "";
    const sceneChangedImage = Boolean(sceneImage && previousSceneImage && sceneImage !== previousSceneImage);
    const sceneEntering = Boolean(sceneImage) && (!previousSceneImage || sceneChangedImage);
    const showPrevScene = sceneChangedImage;
    state.lastSceneImage = sceneImage;
    const sceneStyle = sceneImage ? `style="background-image:url('${esc(sceneImage)}')"` : "";
    // 场景遮罩/事件：复用桌面 scene-effects.js 的纯检测，按“页”触发（同一页重绘不重复）。
    const sceneNameText = displayScene().name || "";
    const sceneDescText = displayScene().description || "";
    const sceneLocationText = displayLocation() || sceneNameText || "";
    const sceneFxKey = `${sceneNameText}|${sceneDescText}|${sceneLocationText}`;
    const pageKey = `${state.reader.turnId || ""}:${state.reader.index || 0}:${sceneFxKey}:${String(beatNow.text || "").slice(0, 48)}`;
    let sceneFx = state.sceneFx || { ambient: null, state: {}, pageKey: "" };
    let pendingFx = { events: [], sound: "", animateAmbient: false };
    if (sceneFx.pageKey !== pageKey) {
      const firstFxPage = !sceneFx.pageKey;
      const resolvedFx = resolveSceneFx({
        pageText: beatNow.text || "",
        sceneText: `${sceneNameText} ${sceneDescText} ${sceneLocationText}`,
        sceneKey: sceneFxKey,
        previous: sceneFx.state || {},
        beatSceneFx: beatNow.sceneFx
      });
      sceneFx = { ambient: resolvedFx.ambient || null, state: resolvedFx.state || {}, pageKey };
      state.sceneFx = sceneFx;
      pendingFx.events = resolvedFx.events || [];
      pendingFx.animateAmbient = Boolean(resolvedFx.ambientChanged || firstFxPage);
      const strongest = [...pendingFx.events].sort((a, b) => (Number(b.priority) || 0) - (Number(a.priority) || 0))[0];
      if (strongest?.sound) pendingFx.sound = strongest.sound;
      else if (resolvedFx.ambientChanged && resolvedFx.ambient?.sound) pendingFx.sound = resolvedFx.ambient.sound;
    }
    container.innerHTML = `<section class="game-view ${reading ? "is-reading" : "has-actions"} ${state.busy ? "is-busy" : ""}" style="--kb-offset:${kbOffset}px">
      ${showPrevScene ? `<div class="hud-scene is-prev" style="background-image:url('${esc(previousSceneImage)}')"></div>` : ""}
      <div class="hud-scene ${sceneEntering ? "is-entering" : ""}" ${sceneStyle}></div>
      <div class="hud-vignette"></div>
      <div class="hud-vignette-left"></div>
      ${stageHtml(stage)}
      ${sceneFxMarkup(sceneFx.ambient)}
      <div class="hud-top-left">
        <div class="hud-brand"><span class="hud-brand-cn">烃</span><span class="hud-brand-en">HYDROCARBON</span><span class="hud-brand-mode">GAME</span></div>
        <nav class="hud-system-rail" aria-label="系统与事件">
          ${dockButton("event", "事件", "major-event", false, "hud-event-btn is-event")}
          ${dockButton("menu", "菜单", "menu", false, "hud-menu-btn")}
          ${dockButton("history", "历史", "history", false, "hud-menu-btn is-ghost")}
        </nav>
      </div>
      <nav class="hud-game-rail" aria-label="游戏功能">
        ${dockButton("bag", "背包", "backpack", state.backpackUnread.size > 0, "hud-bag-btn", unreadPulseActive("backpack"))}
        ${dockButton("map", "地图", "map")}
      </nav>
      ${hudOrderStripHtml()}
      ${statusCard()}
      <div class="hud-bottom ${actionUnlock ? "is-unlocking" : ""}">${readerHtml()}${actionBarHtml(actionLocked)}<div class="hud-reader-status"><div class="hud-context-line">情境后执行：判定由 JS 结算，叙述由 AI 生成。</div><div class="hud-usage-line" data-hud-usage hidden></div></div></div>
      ${state.preview ? actionPreviewHtml() : ""}
      ${state.itemDetail ? itemDetailHtml() : ""}
      ${state.busy ? busyHtml() : ""}
      ${renderSheet()}
    </section>`;
    if (state.sheet?.type === "terminal") scrollTerminalBottom();
    try {
      const innerNow = container.querySelector(".hud-beat-inner");
      paintTypeReveal(innerNow, state.readerUI.revealed, state.readerUI.revealDone);
      syncBeatOverflow();
    } catch (_) {}
    updateUsageLine();
    try {
      const beatNow = state.reader.beats?.[state.reader.index] || {};
      observeScene({ name: displayScene().name || "", location: displayLocation() || displayScene().name || "" }, beatNow.text || "");
    } catch (_) {}
    try {
      applySceneFx(container.querySelector(".game-view"), {
        ambient: sceneFx.ambient,
        events: pendingFx.events,
        sound: pendingFx.sound,
        animateAmbient: pendingFx.animateAmbient,
        playSound: (name) => playSfx(name)
      });
    } catch (_) {}
    pruneLeavingActors();
    syncPortraitGeometry();
    syncReaderPlayback();
    maybeShowSceneIntro();
    maybeShowSystemPrompt();
  }

  function updateUsageLine() {
    const node = container.querySelector("[data-hud-usage]");
    if (!node) return;
    try {
      const line = hudUsageView(state.usageSettings);
      node.hidden = !line.visible;
      node.textContent = line.visible ? line.text : "";
      node.title = line.visible ? line.title : "";
    } catch (_) {
      node.hidden = true;
    }
  }

  // ---------- 等待遮罩：阶段 / 耗时 / 取消 / 超时 ----------
  function busyElapsedSeconds() {
    return state.busyStartedAt ? Math.max(0, Math.round((Date.now() - state.busyStartedAt) / 1000)) : 0;
  }

  function syncBusyDom() {
    if (!state.busy) return;
    const elapsed = busyElapsedSeconds();
    const title = container.querySelector("[data-busy-title]");
    const detail = container.querySelector("[data-busy-detail]");
    const elapsedNode = container.querySelector("[data-busy-elapsed]");
    if (title) title.textContent = state.busyText || "正在处理…";
    if (detail) detail.textContent = state.busyDetail || "AI 正在裁决与叙述，请稍候";
    if (elapsedNode) elapsedNode.textContent = `${elapsed}s`;
    if (elapsed >= 15 && state.busyDetail && !state.busyDetail.includes("响应较慢")) {
      state.busyDetail = "AI 响应较慢，仍在等待提供方；可继续等待，或取消本次行动（取消不会写入状态）";
      if (detail) detail.textContent = state.busyDetail;
    }
  }

  function startBusy(text = "正在处理…", detail = "AI 正在裁决与叙述，请稍候", { keepAbort = false } = {}) {
    state.busy = true;
    state.busyText = text;
    state.busyDetail = detail;
    state.busyStartedAt = Date.now();
    if (overallAbortTimer) { window.clearTimeout(overallAbortTimer); overallAbortTimer = 0; }
    if (!keepAbort || !activeAbort) {
      try { activeAbort = new AbortController(); } catch (_) { activeAbort = null; }
      activeAbortReason = "";
      overallAbortTimer = window.setTimeout(() => {
        if (activeAbort && !activeAbort.signal.aborted) { activeAbortReason = "timeout"; try { activeAbort.abort(); } catch (_) {} }
      }, 130000);
    }
    if (busyTimer) window.clearInterval(busyTimer);
    busyTimer = window.setInterval(syncBusyDom, 500);
  }

  function setBusyStage(text, detail) {
    if (!state.busy) return;
    state.busyText = text || state.busyText;
    state.busyDetail = detail || state.busyDetail;
    syncBusyDom();
  }

  function armStageTimeout(ms) {
    if (stageTimeoutTimer) { window.clearTimeout(stageTimeoutTimer); stageTimeoutTimer = 0; }
    stageTimeoutTimer = window.setTimeout(() => {
      if (activeAbort && !activeAbort.signal.aborted) { activeAbortReason = "timeout"; try { activeAbort.abort(); } catch (_) {} }
    }, ms);
  }

  function clearStageTimeout() {
    if (stageTimeoutTimer) { window.clearTimeout(stageTimeoutTimer); stageTimeoutTimer = 0; }
  }

  function stopBusy({ keepAbort = false } = {}) {
    if (busyTimer) { window.clearInterval(busyTimer); busyTimer = 0; }
    clearStageTimeout();
    if (!keepAbort) {
      if (overallAbortTimer) { window.clearTimeout(overallAbortTimer); overallAbortTimer = 0; }
      activeAbort = null;
      activeAbortReason = "";
    }
    state.busy = false;
    state.busyText = "";
    state.busyDetail = "";
    state.busyStartedAt = 0;
  }

  function cancelActiveAction() {
    if (!state.busy) return;
    if (!activeAbort || activeAbort.signal.aborted) { toast("正在取消本次行动…", "ok"); return; }
    activeAbortReason = "cancel";
    setBusyStage("正在取消本次行动…", "正在停止等待，并把时间/状态恢复到行动前");
    try { activeAbort.abort(); } catch (_) {}
  }

  function restoreSegmentState(seg) {
    if (!seg) return;
    world = clone(seg.worldBefore);
    transcript = clone(seg.transcriptBefore || []);
    saves = clone(seg.savesBefore || []);
    saveTree = seg.treeBefore ? clone(seg.treeBefore) : saveTree;
    actorId = seg.actorId || actorId;
    state.mode = validMode(seg.mode) || state.mode;
    world.meta = world.meta && typeof world.meta === "object" ? world.meta : {};
    world.meta.stateMode = state.mode;
    try { ensureRoster(); ensureWallet(currentActor()); } catch (_) {}
    const rb = seg.readerBefore && typeof seg.readerBefore === "object" ? seg.readerBefore : {};
    const turn = turnById(rb.turnId) || transcript[transcript.length - 1] || openingTurn();
    const beats = beatsForTurn(turn, currentActor().name || "角色", knownCharacterNames());
    let idx = Number.isInteger(Number(rb.index)) ? Number(rb.index) : Math.max(0, beats.length - 1);
    idx = Math.max(0, Math.min(beats.length - 1, idx));
    state.currentTurn = turn;
    state.reader = { beats, index: idx, complete: rb.complete === true || idx >= beats.length - 1, mode: rb.mode || (turn.kind === "opening" ? "opening" : "turn"), turnId: turn.id };
    state.draftInput = seg.draftBefore ?? "";
    state.selectedPreset = seg.presetBefore ?? "";
    state.sheet = null;
    state.error = "";
    if (seg.temperatureBefore !== undefined) state.temperature = clone(seg.temperatureBefore);
  }

  // ---------- 场景切换导语（顶部标题 + 描述） ----------
  function sceneIntroKey() {
    const scene = displayScene();
    return [displayLocation() || "", scene?.name || "", scene?.description || "", scene?.objective || ""].join("|");
  }

  function hideSceneIntro() {
    if (sceneIntroTimer) { window.clearTimeout(sceneIntroTimer); sceneIntroTimer = 0; }
    const node = sceneIntroEl;
    sceneIntroEl = null;
    document.documentElement.classList.remove("scene-intro-open");
    // 场记头收起后恢复自动/快进计时（若有）。
    try { if (!destroyed) syncReaderPlayback(); } catch (_) {}
    if (!node) return;
    node.classList.remove("show");
    node.classList.add("leaving");
    window.setTimeout(() => { try { node.remove(); } catch (_) {} }, 460);
  }

  function maybeShowSceneIntro() {
    if (destroyed || !world) return;
    // 场景导语出现时清掉残留 toast（例如“开局场景已生成”），避免盖住导语标题。
    try { document.querySelectorAll(".toast").forEach((node) => { try { node.remove(); } catch (_) {} }); } catch (_) {}
    if (suppressSceneIntroOnce) {
      suppressSceneIntroOnce = false;
      const beatsNow = state.reader?.beats || [];
      const changedAt = beatsNow.findIndex((item) => item?.sceneChanged === true);
      lastSceneIntroBaseKey = sceneIntroKey();
      if (changedAt >= 0) lastSceneIntroBoundaryKey = `${state.reader?.turnId || ""}:${changedAt}`;
      hideSceneIntro();
      return;
    }
    // 每个场景都要有“场记头”：若本段 beats 带 sceneChanged 标记，场记头不在回合开头提前放，
    // 而是等读者真正翻到新场景的第一个 beat 再放（对齐桌面端按 beat 切换场景导语）。
    const beatsNow = state.reader?.beats || [];
    const plan = planSceneSlate({
      sceneKey: sceneIntroKey(), beats: beatsNow, index: state.reader?.index || 0, turnId: state.reader?.turnId || "",
      lastBaseKey: lastSceneIntroBaseKey, lastBoundaryKey: lastSceneIntroBoundaryKey
    });
    if (!plan.show) return;
    lastSceneIntroBaseKey = plan.baseKey;
    lastSceneIntroBoundaryKey = plan.boundaryKey;
    const scene = currentScene();
    const actor = currentActor();
    const title = scene.name || actor.location || "当前场景";
    const desc = scene.description || scene.objective || "";
    hideSceneIntro();
    const node = document.createElement("div");
    node.className = "scene-intro";
    node.setAttribute("role", "status");
    node.setAttribute("data-scene-intro", "");
    node.innerHTML = `<span class="scene-intro-kicker">SCENE / 场景</span><h2>${esc(title)}</h2>${desc ? `<p>${esc(desc)}</p>` : ""}`;
    document.body.appendChild(node);
    sceneIntroEl = node;
    requestAnimationFrame(() => { if (sceneIntroEl === node) node.classList.add("show"); });
    node.addEventListener("click", () => hideSceneIntro());
    document.documentElement.classList.add("scene-intro-open");
    sceneIntroTimer = window.setTimeout(() => hideSceneIntro(), 5200);
  }

  // ---------- 系统广播：独立最高层级面板 ----------
  function currentReaderBeat() {
    const beats = state.reader?.beats || [];
    const idx = Math.max(0, Math.min(Math.max(0, beats.length - 1), state.reader?.index || 0));
    return { beat: beats[idx] || null, idx };
  }

  function systemBeatKey(beat, idx) {
    return `${state.reader?.turnId || "turn"}:${idx}:${String(beat?.text || "").slice(0, 80)}`;
  }

  function hideSystemPromptImmediate() {
    if (systemOverlay) { try { systemOverlay.remove(); } catch (_) {} }
    systemOverlay = null;
    systemOverlayKey = "";
  }

  function closeSystemPrompt() {
    if (!systemOverlay) return;
    const key = systemOverlayKey;
    if (key) dismissedSystemKeys.add(key);
    const node = systemOverlay;
    systemOverlay = null;
    systemOverlayKey = "";
    node.classList.remove("show");
    window.setTimeout(() => { try { node.remove(); } catch (_) {} }, 220);
    const { beat, idx } = currentReaderBeat();
    if (beat?.type === "system") {
      const beats = state.reader.beats || [];
      if (idx < beats.length - 1) {
        state.reader.index = idx + 1;
        if (state.reader.index >= beats.length - 1) state.reader.complete = true;
      } else {
        state.reader.complete = true;
      }
      render();
    }
  }

  function showSystemPrompt(beat, key) {
    if (systemOverlay || destroyed) return;
    systemOverlayKey = key;
    const title = String(beat?.title || "系统提示");
    const lines = String(beat?.text || "").split(/\n+/).map((line) => line.trim()).filter(Boolean).map((line) => `<p>${esc(line)}</p>`).join("") || `<p>${esc(beat?.text || "")}</p>`;
    const node = document.createElement("div");
    node.className = "system-broadcast";
    node.setAttribute("role", "dialog");
    node.setAttribute("aria-modal", "true");
    node.setAttribute("aria-label", title);
    node.setAttribute("data-system-broadcast", "");
    node.innerHTML = `<div class="system-broadcast-card">
      <div class="system-broadcast-head"><span class="eyebrow">SYSTEM BROADCAST</span><em>系统广播</em></div>
      <span class="system-broadcast-kicker">${esc(title)}</span>
      <h2>${esc(title)}</h2>
      <div class="system-broadcast-body">${lines}</div>
      <p class="system-broadcast-hint">点击空白处或 × 关闭${state.reader.complete ? "" : " · 关闭后继续阅读"}</p>
      <button type="button" class="system-broadcast-close" data-system-close aria-label="关闭系统提示">×</button>
    </div>`;
    document.body.appendChild(node);
    systemOverlay = node;
    requestAnimationFrame(() => { if (systemOverlay === node) node.classList.add("show"); });
    node.addEventListener("click", (event) => {
      if (event.target.closest("[data-system-close]") || !event.target.closest(".system-broadcast-card")) closeSystemPrompt();
    });
  }

  function maybeShowSystemPrompt() {
    if (destroyed || !world || systemOverlay || state.busy) return;
    const { beat, idx } = currentReaderBeat();
    if (!beat || beat.type !== "system") return;
    const key = systemBeatKey(beat, idx);
    if (dismissedSystemKeys.has(key)) return;
    showSystemPrompt(beat, key);
  }

  function scrollTerminalBottom() {
    const node = container.querySelector("[data-terminal-messages]");
    if (node) node.scrollTop = node.scrollHeight;
  }

  // ---------- 各面板 ----------
  function statusSheet() {
    const actor = currentActor();
    const scene = currentScene();
    const descriptors = actor.descriptors || {};
    const invCount = (value) => typeof value === "object" && value !== null ? (Number(value.count) || 1) : Number(value) || 0;
    const inventory = Object.entries(actor.inventory || {}).map(([name, value]) => [name, invCount(value)]).filter(([, count]) => count > 0);
    const injuries = Array.isArray(world.injuries) ? world.injuries.filter((item) => !item.actorId || item.actorId === actor.id) : [];
    const conditions = Array.isArray(actor.conditions) ? actor.conditions : [];
    const relations = Object.entries(actor.relations || {});
    const tags = Array.isArray(actor.tags) ? actor.tags.filter(Boolean) : [];
    const wallet = walletAmount(actor);
    const currency = currencyName();
    const conditionText = conditions.length ? conditions.join(" · ") : "正常";
    const statusRow = (label, value, tone = "neutral") => `<div class="status-desc-row"><i class="hud-dot ${esc(tone)}"></i><span>${esc(label)}</span><b>${esc(value || "—")}</b></div>`;
    const vitals = actor.vitals && typeof actor.vitals === "object" ? actor.vitals : {};
    const healthNow = Math.max(0, Number(vitals.health ?? 100) || 0);
    const healthMax = Math.max(1, Number(vitals.maxHealth ?? 100) || 100);
    const healthPct = Math.max(0, Math.min(100, Math.round(healthNow / healthMax * 100)));
    const injuryText = injuries.length ? injuries.map((item) => {
      const parts = [item.name || item.kind || "伤势"];
      if (item.severity) parts.push(String(item.severity));
      parts.push(item.stabilized ? "已固定" : "未固定", item.treated ? "已处理" : "未处理");
      const healAt = Number(item.healAt ?? item.recoveredAt ?? item.healingUntil ?? item.healsAt);
      if (Number.isFinite(healAt) && healAt > 0) parts.push("预计 " + formatWorldTime(healAt, { calendar: world.calendar }));
      return parts.join(" · ");
    }).join("；") : "无";
    return `<div class="status-sheet">
      <div class="status-hero">
        <div class="status-hero-text">
          <span class="status-name">${esc(actor.name || "角色")}</span>
          <span class="status-sub">${esc(actor.location || scene.name)} · ${esc(timeLine(world))} · 温度 ${esc(sceneTempText())}</span>
          <p>${esc(actor.description || "（暂无角色描述）")}</p>
          ${tags.length ? `<div class="status-tags">${tags.slice(0, 8).map((tag) => `<span>${esc(tag)}</span>`).join("")}</div>` : ""}
        </div>
      </div>
      <div class="status-cols">
        <div class="status-col">
          <h3>角色状态</h3>
          ${statusRow("健康", descriptors.health || "健康", toneFor(descriptors.health || "健康"))}
          ${statusRow("精神状态", descriptors.sanity || "稳定", toneFor(descriptors.sanity || "稳定"))}
          ${statusRow("饱食度", descriptors.satiety || "正常", toneFor(descriptors.satiety || "正常"))}
          ${statusRow("特殊状态", conditionText, toneFor(conditionText))}
          <div class="status-desc-row"><i class="hud-dot ${healthPct > 60 ? "good" : healthPct > 30 ? "warn" : "danger"}"></i><span>生命</span><b class="vital-inline"><span class="vital-bar" title="生命 ${esc(healthNow)} / ${esc(healthMax)}"><i style="width:${healthPct}%"></i></span>${esc(Math.round(healthNow))}/${esc(Math.round(healthMax))}</b></div>
          ${statusRow("伤势", injuryText, injuries.length ? "warn" : "good")}
          <div class="status-desc-row status-wallet-row"><i class="hud-coin" aria-hidden="true"></i><span>钱包</span><b>${esc(wallet)} ${esc(currency)}</b></div>
        </div>
        <div class="status-col">
          <h3>当前处境</h3>
          <div class="status-kv"><span>目标</span><b>${esc(scene.objective || "—")}</b></div>
          <div class="status-kv"><span>地点</span><b>${esc(actor.location || scene.name)} · 温度 ${esc(sceneTempText())}</b></div>
          <div class="status-kv"><span>随身</span><b>${esc(inventory.length ? inventory.map(([name, count]) => name + "×" + count).join(" · ") : "空")}</b></div>
          <div class="status-kv"><span>关系</span><b>${esc(relations.length ? relations.map(([name, value]) => name + " " + (typeof value === "object" ? JSON.stringify(value) : value)).join(" · ") : "—")}</b></div>
        </div>
      </div>
      <div class="status-scene"><span>场景</span><b>${esc(scene.name)}</b><p>${esc(scene.description || "")}</p></div>
    </div>`;
  }

  function menuSheet() {
    const commitments = Array.isArray(world.commitments) ? world.commitments.filter((item) => item.outcome?.active !== false) : [];
    return `<div class="menu-sheet">
      <button type="button" class="menu-item" data-hud="close-sheet"><span>继续游戏</span><small>回到当前阅读与行动</small></button>
      <button type="button" class="menu-item" data-hud="control"><span>高级规则</span><small>规则严格度、重新生成本段、角色行为限制、NPC 自动行动；不熟悉建议保持默认</small></button>
      <button type="button" class="menu-item" data-hud="plans"><span>约定 / 日程</span><small>${commitments.length ? `进行中约定 ${commitments.length} 项 · ` : ""}日程、未来 24 小时、订单与欠款</small></button>
      <button type="button" class="menu-item" data-hud="saves"><span>存档 / 读档</span><small>自动存档、手动存档与回退；读档会回到当时</small></button>
      <button type="button" class="menu-item" data-hud="history"><span>剧情回顾</span><small>回看本局已经发生的段落</small></button>
  <button type="button" class="menu-item" data-hud="codex"><span>图鉴</span><small>人物、世界、物品；查看已遇见角色与已获得的物品</small></button>
      <button type="button" class="menu-item" data-hud="settings"><span>设置</span><small>模型 Key、声音、花费估算、本机数据与更新</small></button>
      <button type="button" class="menu-item" data-hud="back-title"><span>保存并返回标题</span><small>会先自动存档；下次从标题或主屏继续</small></button>
    </div>`;
  }

  function activeOrdersForActor() {
    const actor = currentActor();
    return (Array.isArray(world?.orders) ? world.orders : []).filter((order) => order && order.actorId === (actor?.id || actorId) && ["ordered", "delivered"].includes(order.status));
  }

  function openDebtsForActor() {
    const actor = currentActor();
    return (Array.isArray(world?.debts) ? world.debts : []).filter((debt) => debt && debt.debtorId === (actor?.id || actorId) && debt.status === "open");
  }

  function activeMovementForActor() {
    const actor = currentActor();
    return (Array.isArray(world?.movements) ? world.movements : []).find((movement) => movement && movement.actorId === (actor?.id || actorId) && movement.status === "in-transit") || null;
  }

  function hudOrderStripHtml() {
    const orders = activeOrdersForActor();
    const delivered = orders.filter((order) => order.status === "delivered");
    const transit = orders.filter((order) => order.status === "ordered");
    const debts = openDebtsForActor();
    const movement = activeMovementForActor();
    const chips = [];
    if (delivered.length) chips.push(`<button type="button" class="order-chip is-action" data-hud="confirm-order" data-id="${esc(delivered[0].id)}">待收货 · ${esc(delivered[0].item)} ×${esc(delivered[0].quantity)} · 确认收货</button>`);
    else if (transit.length) chips.push(`<button type="button" class="order-chip" data-hud="plans-orders">配送中 · ${esc(transit[0].item)} ×${esc(transit[0].quantity)} · 预计 ${esc(formatClock(Number(transit[0].etaAt) || 0))}</button>`);
    if (delivered.length > 1) chips.push(`<button type="button" class="order-chip" data-hud="plans-orders">+${delivered.length - 1} 待收货</button>`);
    if (debts.length) chips.push(`<button type="button" class="order-chip" data-hud="plans-orders">${debts.length > 1 ? `欠款 ${debts.length} 笔` : `欠 ${esc(debts[0].creditorName || "债权人")} ${esc(debts[0].amount)} ${esc(debts[0].currency || currencyName())}`}</button>`);
    if (movement) chips.push(`<span class="order-chip is-move">移动中 ${esc(movement.from)}→${esc(movement.to)} · 预计 ${esc(formatClock(Number(movement.etaAt) || 0))}</span><button type="button" class="order-chip is-action" data-hud="interrupt-movement">中断</button>`);
    return chips.length ? `<div class="hud-order-strip" data-order-strip role="status" aria-label="订单与移动">${chips.join("")}</div>` : "";
  }

  function ordersSheet() {
    const orders = activeOrdersForActor();
    const debts = openDebtsForActor();
    const movement = activeMovementForActor();
    const orderRows = orders.length ? orders.map((order) => {
      const delivered = order.status === "delivered";
      return `<article class="order-card ${delivered ? "is-delivered" : ""}">
        <div class="order-main"><b>${esc(order.item || "商品")} ×${esc(order.quantity || 1)}</b><small>${delivered ? "已送达，待确认收货" : `配送中 · 预计 ${esc(formatClock(Number(order.etaAt) || 0))} 送达`}${order.paymentMethod === "credit" ? ` · 赊账 ${esc(order.creditAmount ?? order.total ?? "")} ${esc(order.currency || currencyName())}` : ""}</small></div>
        <div class="order-side"><span class="order-total">${esc(order.total ?? "")} ${esc(order.currency || currencyName())}</span>${delivered ? `<button type="button" class="btn small primary" data-hud="confirm-order" data-id="${esc(order.id)}">确认收货</button>` : `<span class="order-state">${esc(order.venueName || "配送中")}</span>`}</div>
      </article>`;
    }).join("") : `<p class="asset-empty">当前没有进行中的订单。到店购买或终端线上商店下单后会出现在这里。</p>`;
    const debtRows = debts.length ? debts.map((debt) => `<div class="debt-row"><span>欠 <b>${esc(debt.creditorName || "债权人")}</b> ${esc(debt.amount)} ${esc(debt.currency || currencyName())}</span><small>${esc(debt.reason || "赊账")}${debt.dueAt ? ` · 期限 ${esc(formatWorldTime(Number(debt.dueAt) || 0, { calendar: world.calendar }))}` : ""}</small></div>`).join("") : `<p class="asset-empty">没有未结债务。</p>`;
    const moveHtml = movement ? `<div class="move-row"><div><b>移动中：${esc(movement.from)} → ${esc(movement.to)}</b><small>预计 ${esc(formatWorldTime(Number(movement.etaAt) || 0, { calendar: world.calendar }))} 到达</small></div><button type="button" class="btn small" data-hud="interrupt-movement">中断移动</button></div>` : `<p class="asset-empty">当前没有进行中的移动。</p>`;
    return `<div class="orders-sheet">
      <section class="orders-section"><h3>订单 <small>${orders.length} 笔进行中 · 已送达可一键确认收货</small></h3>${orderRows}</section>
      <section class="orders-section"><h3>债务 <small>${debts.length} 笔未结</small></h3>${debtRows}</section>
      <section class="orders-section"><h3>移动中 <small>${movement ? "可中断返回来处" : "无"}</small></h3>${moveHtml}</section>
    </div>`;
  }

  function plansSheet() {
    const tab = ["commitments", "schedule", "orders"].includes(state.plansTab) ? state.plansTab : "commitments";
    return `<div class="plans-sheet">
      <div class="plans-tabs" role="tablist" aria-label="约定、日程与订单">
        <button type="button" class="plans-tab ${tab === "commitments" ? "on" : ""}" role="tab" aria-selected="${tab === "commitments"}" data-hud="plans-tab" data-tab="commitments">约定</button>
        <button type="button" class="plans-tab ${tab === "schedule" ? "on" : ""}" role="tab" aria-selected="${tab === "schedule"}" data-hud="plans-tab" data-tab="schedule">日程 / 未来</button>
        <button type="button" class="plans-tab ${tab === "orders" ? "on" : ""}" role="tab" aria-selected="${tab === "orders"}" data-hud="plans-tab" data-tab="orders">订单 / 债务</button>
      </div>
      <div class="plans-body">${tab === "schedule" ? scheduleSheet() : tab === "orders" ? ordersSheet() : commitmentsSheet()}</div>
    </div>`;
  }

  async function confirmOrderFromHud(orderId) {
    if (state.busy) return;
    const actor = currentActor();
    const order = (world.orders || []).find((item) => item.id === orderId) || activeOrdersForActor().find((item) => item.status === "delivered");
    if (!order) { toast("没有可确认收货的订单", "error"); return; }
    try {
      ensureWallet(actor);
      const result = confirmOrder({ world, actor, orderId: order.id, now: world.time });
      if (!result.ok) { toast("无法确认收货：" + (result.reasons || ["订单不可确认"]).join("；"), "error"); return; }
      try { transferOrderItemsToActor(world, result.order, actor, { at: world.time }); } catch (_) {}
      try { syncInventoryInstances(world, actor, { at: world.time }); syncObjectProjections(world); syncWorldCharacterStates(world); } catch (_) {}
      world.log = Array.isArray(world.log) ? world.log : [];
      world.log.push({ time: world.time, kind: "order", text: `已确认收货：${result.order.item} ×${result.order.quantity} 加入物品库。` });
      transcript.push({ role: "order", text: `已确认收货：${result.order.item} ×${result.order.quantity} 加入物品库。` });
      try { await pushSave("确认收货：" + result.order.item, "auto", { silent: true, readerOverride: readerSnapshot(), rerender: false }); } catch (_) {}
      toast("已确认收货；物品已加入物品库。", "ok");
      render();
    } catch (error) {
      toast("确认收货失败：" + (error?.message || error), "error");
    }
  }

  async function interruptMovementFromHud() {
    if (state.busy) return;
    const movement = activeMovementForActor();
    if (!movement) { toast("当前没有进行中的移动", "error"); return; }
    try {
      interruptMovement(world, movement.id, { at: world.time, reason: "player-cancel" });
      world.log = Array.isArray(world.log) ? world.log : [];
      world.log.push({ time: world.time, kind: "movement", text: `已中断移动：${movement.from} → ${movement.to}。` });
      try { await pushSave("中断移动", "auto", { silent: true, readerOverride: readerSnapshot(), rerender: false }); } catch (_) {}
      toast("已中断移动。", "ok");
      render();
    } catch (error) {
      toast("中断移动失败：" + (error?.message || error), "error");
    }
  }

  function savesSheet() {
    ensureSaveTree();
    const branches = saveTree?.branches && typeof saveTree.branches === "object" ? saveTree.branches : {};
    const snapshotByNode = new Map();
    for (const save of saves) {
      const nodeId = save.nodeId || save.id;
      if (!snapshotByNode.has(nodeId)) snapshotByNode.set(nodeId, save);
    }
    const ordered = [];
    const seen = new Set();
    const walk = (nodeId, depth) => {
      if (!nodeId || seen.has(nodeId) || !branches[nodeId]) return;
      seen.add(nodeId);
      const node = branches[nodeId];
      const snap = snapshotByNode.get(nodeId);
      if (snap) ordered.push({ node, snap, depth });
      const children = [...(node.children || [])].sort((a, b) => (Number(branches[a]?.forkAt) || 0) - (Number(branches[b]?.forkAt) || 0) || String(a).localeCompare(String(b)));
      for (const child of children) walk(child, depth + 1);
    };
    if (saveTree?.rootId) walk(saveTree.rootId, 0);
    for (const save of saves) {
      const nodeId = save.nodeId || save.id;
      if (!seen.has(nodeId)) { if (branches[nodeId]) walk(nodeId, 0); else ordered.push({ node: { id: nodeId, children: [], status: "inactive" }, snap: save, depth: 0 }); }
    }
    const rows = ordered.map(({ node, snap, depth }) => {
      const date = String(snap.savedAt || "").replace("T", " ").slice(5, 16);
      const isCurrent = node.id === saveTree?.currentId;
      const isRoot = node.id === saveTree?.rootId;
      const isBranch = (node.children || []).length > 1;
      const canDelete = !isCurrent && !isRoot;
      return `<div class="save-row ${isCurrent ? "is-latest is-current" : ""}" style="--tree-depth:${depth}" data-node-id="${esc(node.id)}">
        <div class="save-tree-mark" aria-hidden="true">${isCurrent ? "●" : (isBranch ? "⑂" : "○")}</div>
        <div class="save-info"><b>${esc(snap.label || "存档")}${isCurrent ? ' <em class="save-current-tag">当前</em>' : ""}${isBranch ? ' <em class="save-branch-tag">分支</em>' : ""}</b><small>${snap.kind === "manual" ? "手动" : "自动"} · ${esc(date)}${snap.world?.time != null ? " · " + esc(formatWorldTime(Number(snap.world.time) || 0, { calendar: snap.world.calendar || {} })) : ""}${depth ? ` · 分支深度 ${depth}` : ""}</small></div>
        <div class="save-actions"><button type="button" class="btn small primary" data-hud="load-save" data-id="${esc(snap.id)}" ${isCurrent ? "disabled" : ""}>${isCurrent ? "当前节点" : "回到此节点"}</button><button type="button" class="btn small" data-hud="delete-save" data-id="${esc(snap.id)}" ${canDelete ? "" : "disabled"}>删除</button></div>
      </div>`;
    }).join("");
    const nodeCount = Object.keys(branches).length || ordered.length;
    return `<div class="saves-sheet">
      <div class="saves-top">
        <button type="button" class="btn primary" data-hud="save-now">新建手动存档</button>
        <button type="button" class="btn" data-hud="restart">重新开始本局</button>
        <span class="status">存档树 · ${nodeCount} 个节点 / ${saves.length} 个快照 · 回退=从此节点长出新的未来，旧路线保留</span>
      </div>
      <div class="save-list">${rows || `<p class="asset-empty">还没有存档。每次行动后会自动保存；也可以点上方「新建手动存档」随时留档。</p>`}</div>
    </div>`;
  }

  function historySheet() {
    const all = [openingTurn(), ...transcript];
    return `<div class="history-sheet">${all.map((turn, index) => {
      const role = String(turn.role || "");
      const isOpening = turn.kind === "opening";
      const isTurn = !role && (turn.kind === "turn" || isOpening || turn.kind === "event" || !turn.kind);
      if (role) {
        const roleMeta = role === "shop"
          ? { head: `商店 · ${turn.venueName || "商店"}`, tone: "shop" }
          : role === "order"
            ? { head: "订单", tone: "order" }
            : role === "player"
              ? { head: "玩家行动", tone: "player" }
              : role === "automation"
                ? { head: "自动事件", tone: "automation" }
                : role === "supplier"
                  ? { head: "供货商", tone: "supplier" }
                  : { head: "旁白", tone: "narrator" };
        const bodyText = String(turn.text || turn.narration || "").trim();
        const items = Array.isArray(turn.items) && turn.items.length
          ? `<div class="history-shop-items">${turn.items.map((item) => `<span class="chip">${esc(item.name || item.item || "")}${item.price != null ? ` · ${esc(item.price)}` : ""}</span>`).join("")}</div>` : "";
        return `<article class="history-item history-role history-${esc(roleMeta.tone)}"><header><span class="history-num">${String(index + 1).padStart(2, "0")}</span><b>${esc(roleMeta.head)}</b></header>${items}<div class="history-text">${bodyText.split(/\n+/).filter(Boolean).map((line) => `<p>${esc(line)}</p>`).join("")}</div></article>`;
      }
      const head = isOpening ? "开局" : `${turn.action?.preset || "行动"} · ${turn.action?.input || turn.action?.label || ""}`;
      const readingNow = Boolean(state.reader && turn.id === state.reader.turnId && state.reader.complete !== true);
      const chips = isOpening || readingNow ? "" : `<div class="history-chips">${turn.success === true ? `<span class="chip ok">成功</span>` : turn.success === false ? `<span class="chip bad">失败</span>` : ""}${turn.check?.roll != null ? `<span class="chip">d${turn.check.type === "d12" ? 12 : 20} ${turn.check.roll} / ${turn.check.target}</span>` : ""}${turn.timeCost ? `<span class="chip">+${turn.timeCost} 分钟</span>` : ""}${turn.scene?.name ? `<span class="chip">${esc(turn.scene.name)}</span>` : ""}</div>`;
      // 当前回合还在逐拍阅读时，历史只显示已读部分，不能把整段未读正文提前剧透。
      const textValue = readingNow
        ? (state.reader.beats || []).slice(0, Math.max(0, state.reader.index) + 1).map((beat) => beat?.text || "").join("\n")
        : (turn.narration || turn.text || "");
      const readingNote = readingNow ? `<div class="history-reading-note">本段尚未读完，仅显示已读部分。</div>` : "";
      return `<article class="history-item"><header><span class="history-num">${String(index + 1).padStart(2, "0")}</span><b>${esc(head)}</b><button type="button" class="link-btn" data-hud="history-turn" data-id="${esc(turn.id)}">回到此段</button></header>${chips}<div class="history-text">${String(textValue).split(/\n+/).filter(Boolean).map((line) => `<p>${esc(line)}</p>`).join("")}</div>${readingNote}</article>`;
    }).join("")}</div>`;
  }

  function knownItemNames() {
    const actor = currentActor();
    const names = [
      ...Object.keys(actor?.inventory || {}),
      ...(Array.isArray(world.objects) ? world.objects : []).map((item) => item?.name),
      ...(Array.isArray(world.entities) ? world.entities : []).filter((item) => ["item", "weapon", "ability"].includes(item?.kind)).map((item) => item?.name),
      ...Object.values(world.objectInstances || {}).filter((item) => item && ["item", "object"].includes(item.kind)).map((item) => item?.name),
      ...(Array.isArray(scenario?.objects) ? scenario.objects : []).map((item) => item?.name),
      ...(Array.isArray(catalog?.itemIcons) ? catalog.itemIcons : []).map((item) => item?.name)
    ];
    return [...new Set(names.map((name) => String(name || "").trim()).filter((name) => name.length >= 2))];
  }

  function readerItemDescription(name) {
    const actor = currentActor();
    const instance = Object.values(world.objectInstances || {}).find((item) => item && item.kind === "item" && item.name === name && item.ownerId === actor?.id && item.destroyedAt == null);
    const scenarioObject = (scenario?.objects || []).find((item) => item?.name === name);
    const entity = (world.entities || []).find((item) => item?.name === name);
    const icon = (catalog?.itemIcons || []).find((item) => item?.name === name);
    const inv = actor?.inventory?.[name];
    const invDesc = inv && typeof inv === "object" ? inv.description || "" : "";
    const orderDesc = [...(Array.isArray(world.orders) ? world.orders : [])].reverse().find((order) => order?.item === name && order?.description)?.description || "";
    return String(instance?.description || instance?.profile?.description || instance?.state?.description || instance?.notes || scenarioObject?.description || entity?.description || invDesc || orderDesc || icon?.description || `${name}——随身物品。`);
  }

  function readerItemsHtml(textValue) {
    const raw = String(textValue || "");
    const mentioned = knownItemNames().filter((name) => raw.includes(name)).slice(0, 6);
    if (!mentioned.length) return "";
    return `<div class="beat-items">${mentioned.map((name) => {
      let visual = null;
      const instance = Object.values(world.objectInstances || {}).find((item) => item && item.kind === "item" && item.name === name && item.ownerId === actorId && item.destroyedAt == null);
      const instanceImage = String(instance?.image || instance?.visual?.image || instance?.visual?.file || "");
      if (instanceImage) visual = { image: instanceImage };
      else { try { visual = resolveItemVisual(catalog, name, readerItemDescription(name), { bundleId: currentBundleId() }); } catch (_) {} }
      return `<button type="button" class="beat-item" data-hud="reader-item" data-name="${esc(name)}" title="${esc(readerItemDescription(name))}">${visual?.image ? `<img src="${esc(visual.image)}" alt="" loading="lazy" draggable="false">` : ""}<small>${esc(name)}</small></button>`;
    }).join("")}</div>`;
  }

  function openItemDetail(name) {
    const itemName = String(name || "").trim();
    if (!itemName) return;
    const actor = currentActor();
    const inv = actor?.inventory?.[itemName];
    const count = inv && typeof inv === "object" ? (Number(inv.count) || 1) : (Number(inv) || 0);
    const instance = Object.values(world.objectInstances || {}).find((item) => item && item.kind === "item" && item.name === itemName && item.ownerId === actorId && item.destroyedAt == null);
    let image = String(instance?.image || instance?.visual?.image || instance?.visual?.file || "");
    if (!image) { try { image = resolveItemVisual(catalog, itemName, readerItemDescription(itemName), { bundleId: currentBundleId() })?.image || ""; } catch (_) {} }
    const stateObj = instance?.state || {};
    let containerSummary = ""; let components = ""; let machineLabel = "";
    try { containerSummary = containerStateSummary(itemName, stateObj || {}); } catch (_) {}
    try { components = containerComponentSummary(stateObj || {}); } catch (_) {}
    const machineType = stateObj?.machine?.type || stateObj?.machineType || stateObj?.machine?.kind || "";
    if (machineType) machineLabel = String(machineType);
    state.itemDetail = { name: itemName, description: readerItemDescription(itemName), count, image, containerSummary, components, machineLabel };
    render();
  }

  function itemDetailHtml() {
    const item = state.itemDetail;
    if (!item) return "";
    const meta = [item.containerSummary, item.components ? "内含：" + item.components : "", item.machineLabel ? "状态：" + item.machineLabel : ""].filter(Boolean).join(" · ");
    return `<div class="item-detail-modal" data-item-detail>
      <div class="item-detail-backdrop" data-item-backdrop></div>
      <section class="item-detail-card" role="dialog" aria-modal="true" aria-label="物品详情">
        <button type="button" class="item-detail-close" data-hud="item-detail-close" aria-label="关闭物品详情">×</button>
        <div class="item-detail-thumb">${item.image ? `<img src="${esc(item.image)}" alt="${esc(item.name)}" draggable="false">` : `<span>${esc(String(item.name).slice(0, 1))}</span>`}</div>
        <div class="item-detail-copy">
          <span class="eyebrow">ITEM / 物品详情</span>
          <h3>${esc(item.name)}</h3>
          <p>${esc(item.description || "暂无描述。")}</p>
          ${meta ? `<p class="item-detail-meta">${esc(meta)}</p>` : ""}
          <span class="item-detail-qty">${item.count > 0 ? `持有 ×${esc(item.count)}` : "未持有 · 场景/记录物品"}</span>
          <div class="item-detail-actions">
            ${item.count > 0 ? `<button type="button" class="btn primary small" data-hud="item-detail-use" data-name="${esc(item.name)}">用这个物品行动</button>` : ""}
            <button type="button" class="btn small" data-hud="item-detail-close">关闭</button>
          </div>
        </div>
      </section>
    </div>`;
  }

  function beginUseItem(name) {
    if (!state.reader.complete) { toast("先读完当前段落", "error"); return; }
    state.itemDetail = null;
    state.selectedPreset = "交互";
    state.draftInput = "使用 " + (name || "物品");
    state.sheet = null;
    render();
    scrollToInput();
  }

  function backpackSheet() {
    const actor = currentActor();
    const invCount = (value) => typeof value === "object" && value !== null ? (Number(value.count) || 1) : Number(value) || 0;
    const inventory = Object.entries(actor.inventory || {}).map(([name, value]) => [name, invCount(value), value && typeof value === "object" ? value.description || "" : ""]).filter(([, count]) => count > 0);
    const objects = Array.isArray(world.objects) ? world.objects : [];
    const instances = Object.values(world.objectInstances || {}).filter((item) => item && item.kind === "item" && item.ownerId === actorId && item.destroyedAt == null);
    const itemRow = (name, count, note, canUse, instance = null) => {
      let visual = null;
      let containerSummary = "";
      let components = "";
      let machineLabel = "";
      let instanceImage = "";
      if (instance) {
        try { instanceImage = String(instance.image || instance.visual?.image || instance.visual?.file || ""); } catch (_) {}
        let stateObj = null;
        try { stateObj = getItemMachineState(world, instance) || instance.state || {}; } catch (_) { stateObj = instance.state || {}; }
        try { containerSummary = containerStateSummary(name, stateObj || {}); } catch (_) {}
        try { components = containerComponentSummary(stateObj || {}); } catch (_) {}
        const machineType = stateObj?.machine?.type || stateObj?.machineType || stateObj?.machine?.kind || "";
        if (machineType) machineLabel = String(machineType);
      }
      if (instanceImage) visual = { image: instanceImage };
      else { try { visual = resolveItemVisual(catalog, name, note || "", { bundleId: currentBundleId() }); } catch (_) {} }
      const meta = [note || "", containerSummary, components ? "内含：" + components : "", machineLabel ? "状态：" + machineLabel : ""].filter(Boolean).join(" · ");
      const instanceId = instance?.id || "";
      return `<div class="item-row ${instanceId ? "has-instance" : ""}" ${instanceId ? `data-instance-id="${esc(instanceId)}"` : ""}>
        <div class="item-icon">${visual?.image ? `<img src="${esc(visual.image)}" alt="">` : `<span>${esc(String(name).slice(0, 1))}</span>`}</div>
        <div class="item-info"><b>${esc(name)}${count != null ? ` × ${esc(count)}` : ""}</b><small>${esc(meta || "随身物品")}</small>${containerSummary ? `<span class="item-container" data-container-summary>${esc(containerSummary)}</span>` : ""}${components ? `<span class="item-components">${esc(components)}</span>` : ""}</div>
        <button type="button" class="link-btn item-detail-btn" data-hud="item-detail" data-name="${esc(name)}">详情</button>
        ${canUse ? `<button type="button" class="btn small" data-hud="use-item" data-name="${esc(name)}">使用</button>` : `<span class="item-lock">场景物件</span>`}
      </div>`;
    };
    return `<div class="backpack-sheet">
      <h3>随身物品 <small>${inventory.length} 种 · 点「详情」看说明与容器状态</small></h3>
      <div class="item-list">${inventory.length ? inventory.map(([name, count, note]) => {
        const instance = instances.find((item) => item.name === name || item.itemName === name) || instances.find((item) => String(item.objectId || "").includes(name)) || null;
        return itemRow(name, count, note, true, instance);
      }).join("") : `<p class="asset-empty">身上还没有物品；在剧情里获得物品后会出现在这里。</p>`}</div>
      ${objects.length ? `<h3>当前场景物件</h3><div class="item-list">${objects.map((object) => itemRow(object.name || object.id, null, object.description || "", false, null)).join("")}</div>` : ""}
    </div>`;
  }

  function mapSheet() {
    const scene = currentScene();
    const actor = currentActor();
    const places = Array.isArray(world.places) ? world.places : [];
    const currentName = String(actor.location || scene.name || "").trim();
    let currentVisual = null;
    try { currentVisual = resolveSceneVisual(catalog, { sceneName: scene.name, location: currentName, title: scenario?.title || "", time: world.time }); } catch (_) {}
    const placeRows = places.map((place) => {
      const isCurrent = place.name === currentName || place.name === scene.name;
      let visual = null;
      try { visual = resolveSceneVisual(catalog, { sceneName: place.name, location: place.name, title: scenario?.title || "", time: world.time }); } catch (_) {}
      return `<button type="button" class="map-place ${isCurrent ? "is-current" : ""}" data-hud="goto-place" data-name="${esc(place.name || place.id)}">
        <span class="map-thumb">${visual?.image ? `<img src="${esc(visual.image)}" alt="">` : ""}</span>
        <span class="map-info"><b>${esc(place.name || place.id)}${isCurrent ? " · 当前" : ""}</b><small>${esc(String(place.description || "").slice(0, 90) || "尚未探索")}</small></span>
        <span class="map-go">${isCurrent ? "在此" : "前往"}</span>
      </button>`;
    }).join("");
    return `<div class="map-sheet">
      <div class="map-current">
        <div class="map-current-art">${currentVisual?.image ? `<img src="${esc(currentVisual.image)}" alt="">` : ""}</div>
        <div class="map-current-text"><span class="eyebrow">CURRENT LOCATION</span><h3>${esc(scene.name)}</h3><p>${esc(scene.description || "")}</p><p class="map-objective"><b>目标</b>${esc(scene.objective || "—")}</p></div>
      </div>
      <h3>已建立地点 <small>点击可填「前往」行动</small></h3>
      <div class="map-places">${placeRows || `<p class="asset-empty">地图上还没有其他地点；随剧情推进或移动到新地点后会逐步建立。</p>`}</div>
    </div>`;
  }

  function codexSheet() {
    const tab = state.codexTab || "characters";
    let body = "";
    if (tab === "characters") {
      const actor = currentActor();
      const bundleId = String(bootData?.bundle?.id || scenario?.bundleId || "").trim();
      const sorted = [...codexEntries].sort((a, b) => (a.isPlayer ? 0 : 1) - (b.isPlayer ? 0 : 1) || (Number(b.order) || 0) - (Number(a.order) || 0));
      const useDynamic = codexLoaded || sorted.length > 0;
      if (useDynamic) {
        body = sorted.length ? `<div class="codex-people">${sorted.map((person) => {
          let profile = null;
          try { profile = resolveCharacterProfile(catalog, { id: person.id, name: person.name, aliases: person.aliases || [] }, { bundleId }); } catch (_) {}
          const avatarFile = profile?.avatar?.type === "image" && profile.avatar.file ? profile.avatar.file : (profile?.avatar?.type === "silhouette" ? profile.avatar.file : "");
          const meta = [person.role, person.affiliation, person.occupation, person.species, person.gender, person.age].filter(Boolean).join(" · ");
          const sourceKey = person.introSource || (person.isPlayer ? "player" : "initial");
          const sourceLabel = sourceKey === "worldbook" ? "世界书提供" : sourceKey === "ai" ? "AI 初遇补写" : sourceKey === "player" ? "玩家角色" : "初始设定";
          const firstMet = person.firstMet && typeof person.firstMet === "object" ? person.firstMet : {};
          const firstMetText = [firstMet.timeLabel, firstMet.sceneName || firstMet.location, firstMet.excerpt].filter(Boolean).join(" · ");
          const pending = person.introStatus === "pending";
          return `<article class="codex-person ${person.id === actorId || person.isPlayer ? "is-self" : ""} ${pending ? "is-pending" : ""}">
            <div class="codex-avatar">${avatarFile ? `<img src="${esc(avatarFile)}" alt="">` : `<span>${esc(String(person.name || "?").slice(0, 1))}</span>`}</div>
            <div class="codex-text">
              <div class="codex-title"><b>${esc(person.name || person.id)}${person.id === actorId || person.isPlayer ? " · 当前角色" : ""}</b><span class="codex-source ${esc(sourceKey)}">${esc(sourceLabel)}</span></div>
              ${meta ? `<small>${esc(meta)}</small>` : ""}
              ${pending
                ? `<p class="codex-pending">AI 正在补写人物介绍…${person.introError ? `（${esc(String(person.introError).slice(0, 56))}）` : ""}</p><button type="button" class="btn small" data-hud="codex-retry">重试补写</button>`
                : `<p>${esc(String(person.intro || "（暂无介绍）").slice(0, 420))}</p>`}
              ${firstMetText ? `<div class="codex-firstmet">初遇：${esc(firstMetText)}</div>` : ""}
            </div>
          </article>`;
        }).join("")}</div>` : `<p class="asset-empty">还没有遇见其他角色；在剧情里和人物互动后会自动收录到这里，玩家角色始终排第一。</p>`;
      } else {
        // 书库人物图鉴尚未加载完成时的静态兜底（随后动态结果会替换）。
        const sources = Array.isArray(bootData?.characterSources) ? bootData.characterSources : [];
        const entities = (bootData?.entities || []).filter((item) => item.kind === "character");
        const seen = new Set();
        const list = [];
        for (const item of [...sources, ...entities]) {
          if (!item || seen.has(item.id)) continue;
          seen.add(item.id);
          list.push(item);
        }
        body = `<div class="codex-people">${list.map((person) => {
          let profile = null;
          try { profile = resolveCharacterProfile(catalog, { id: person.id, name: person.name, aliases: person.aliases || [] }, { bundleId }); } catch (_) {}
          const avatarFile = profile?.avatar?.type === "image" && profile.avatar.file ? profile.avatar.file : (profile?.avatar?.type === "silhouette" ? profile.avatar.file : "");
          return `<article class="codex-person ${person.id === actorId ? "is-self" : ""}">
            <div class="codex-avatar">${avatarFile ? `<img src="${esc(avatarFile)}" alt="">` : `<span>${esc(String(person.name || "?").slice(0, 1))}</span>`}</div>
            <div class="codex-text"><b>${esc(person.name || person.id)}${person.id === actorId ? " · 当前角色" : ""}</b><small>${esc([person.role, ...(person.tags || [])].filter(Boolean).join(" · "))}</small><p>${esc(String(person.description || person.summary || person.persona || "（暂无描述）").slice(0, 260))}</p></div>
          </article>`;
        }).join("") || `<p class="asset-empty">当前书库还没有人物条目。</p>`}</div>`;
      }
    } else if (tab === "world") {
      const places = (world.places || []).map((place) => `<article class="codex-entry"><b>${esc(place.name || place.id)}</b><span class="codex-kind">地点</span><p>${esc(String(place.description || "尚未探索").slice(0, 300))}</p></article>`).join("");
      const entries = [];
      for (const book of bootData?.worldbooks || []) {
        for (const entry of book.entries || []) {
          if (entry?.title || entry?.content) entries.push({ title: entry.title || entry.name || "条目", content: String(entry.content || "").slice(0, 420) });
        }
      }
      body = `<div class="codex-entries">${places}${entries.slice(0, 60).map((entry) => `<article class="codex-entry"><b>${esc(entry.title)}</b><span class="codex-kind">世界书</span><p>${esc(entry.content)}</p></article>`).join("")}${!places && !entries.length ? `<p class="asset-empty">当前书库还没有世界书条目。</p>` : ""}</div>`;
    } else {
      const actor = currentActor();
      const names = new Set([...Object.keys(actor.inventory || {}), ...(world.objects || []).map((item) => item.name || item.id)]);
      const rows = [...names].map((name) => {
        let visual = null;
        try { visual = resolveItemVisual(catalog, name, "", { bundleId: currentBundleId() }); } catch (_) {}
        return `<article class="codex-item"><div class="item-icon">${visual?.image ? `<img src="${esc(visual.image)}" alt="">` : `<span>${esc(String(name).slice(0, 1))}</span>`}</div><div class="codex-text"><b>${esc(name)}</b><small>${esc(actor.inventory?.[name] ? "随身物品 × " + actor.inventory[name] : "当前场景物件")}</small></div></article>`;
      }).join("");
      body = `<div class="codex-items">${rows || `<p class="asset-empty">还没有物品；在剧情里获得或使用物品后会出现在这里。</p>`}</div>`;
    }
    const charCount = codexLoaded ? ` ${codexEntries.length}` : "";
    return `<div class="codex-sheet">
      <div class="codex-tabs">
        <button type="button" class="codex-tab ${tab === "characters" ? "on" : ""}" data-hud="codex-tab" data-tab="characters">人物${charCount}</button>
        <button type="button" class="codex-tab ${tab === "world" ? "on" : ""}" data-hud="codex-tab" data-tab="world">世界</button>
        <button type="button" class="codex-tab ${tab === "items" ? "on" : ""}" data-hud="codex-tab" data-tab="items">物品</button>
      </div>
      ${codexError && tab === "characters" ? `<p class="data-note">人物图鉴同步失败：${esc(codexError)}（仍可查看书库静态资料）</p>` : ""}
      <div class="codex-body">${body}</div>
    </div>`;
  }

  function terminalSheet() {
    const list = contacts();
    const contact = currentContact();
    const history = contact ? ensureTerminalGreeting(contact) : [];
    const contactsHtml = list.map((item) => `<button type="button" class="terminal-contact ${contact?.id === item.id ? "on" : ""}" data-hud="terminal-contact" data-id="${esc(item.id)}"><span class="terminal-avatar">${esc(String(item.name || "?").slice(0, 1))}</span><span class="terminal-contact-info"><b>${esc(item.name)}</b><small>${esc(item.role || item.status || "消息在线")}</small></span></button>`).join("");
    const messagesHtml = history.map((message) => `<div class="terminal-msg is-${message.from === "me" ? "me" : message.from === "system" ? "system" : "them"}"><span class="terminal-bubble">${esc(message.text)}</span><small>${esc(message.time || "")}</small></div>`).join("");
    return `<div class="terminal-sheet">
      <div class="terminal-contacts">${contactsHtml || `<p class="asset-empty">当前书库没有可联系的角色。</p>`}</div>
      <div class="terminal-chat">
        <div class="terminal-head"><b>${esc(contact?.name || "终端")}</b><small>${esc(contact ? (contact.role || contact.status || "消息在线") : "无联系人")}</small></div>
        <div class="terminal-messages" data-terminal-messages>${messagesHtml || `<p class="asset-empty">还没有消息。</p>`}</div>
        <div class="terminal-input-row">
          <input id="hudTerminalInput" data-hud-input="terminal" type="text" enterkeyhint="send" autocomplete="off" placeholder="${contact ? "发消息给 " + esc(contact.name) + "…" : "没有联系人"}" value="${esc(state.terminalDraft)}" maxlength="500" ${contact ? "" : "disabled"}>
          <button type="button" class="btn small primary" data-hud="terminal-send" ${contact ? "" : "disabled"}>${state.terminalBusy ? "发送中…" : "发送"}</button>
        </div>
        <p class="terminal-note">终端用于聊天、商店与约定，不会代替行动结算；需要消耗时间或移动时，请用行动卡。</p>
      </div>
    </div>`;
  }

  function controlSheet() {
    const locked = !state.reader.complete || state.busy;
    const active = STATE_MODES[state.mode] || STATE_MODES.strict;
    const nextModeId = MODE_IDS[(MODE_IDS.indexOf(state.mode) + 1) % MODE_IDS.length];
    const modeSlider = `<button type="button" class="mode-slider" data-hud="cycle-mode" data-mode="${esc(state.mode)}" role="switch" aria-checked="${state.mode !== "strict"}" aria-label="状态机：${esc(active.label)}。点击切换到${esc(STATE_MODES[nextModeId].label)}" title="点击切换到${esc(STATE_MODES[nextModeId].label)}" ${locked ? "disabled" : ""}>
      <span class="mode-slider-track" aria-hidden="true"><span class="mode-slider-knob"></span></span>
      <span class="mode-slider-labels" aria-hidden="true">${MODE_IDS.map((id) => `<span class="${state.mode === id ? "is-active" : ""}" data-slide-label="${id}">${esc(STATE_MODES[id].shortLabel)}</span>`).join("")}</span>
    </button>`;
    const unlimited = state.mode === "unlimited";
    const actor = currentActor();
    const day = Math.floor((Number(world.time) || 0) / 1440) + 1;
    const clock = formatClock(Number(world.time) || 0);
    const recipients = candidateRecipients();
    const constraintTargets = world.actors || [];
    const constraints = actor.character?.constraints || {};
    const json = (value, fallback = {}) => esc(JSON.stringify(value ?? fallback, null, 0));
    const audioPrefs = getAudioPrefs();
    const musicState = getMusicState();
    const audioTracks = listMusicTracks();
    const currentAudioLabel = musicState.resolvedLabel || musicState.nowPlaying?.label || audioTrackLabel() || "—";
    const currentAudioSource = musicState.sourceLabel || "";
    const audioControls = `<details class="control-details control-audio-details">
      <summary>声音 <small>音效 / 音乐 / 曲目 · 当前：${esc(currentAudioLabel)}</small></summary>
      <div class="control-section">
        <div class="control-audio">
          <button type="button" class="btn small" data-hud="toggle-sfx">音效：${audioPrefs.sfx ? "开" : "关"}</button>
          <button type="button" class="btn small" data-hud="toggle-bgm">音乐：${audioPrefs.enabled ? "开" : "关"}</button>
          <label class="control-field control-audio-track"><span>音乐曲目</span><select id="gameBgmTrack" data-hud-select="game-bgm-track"><option value="auto" ${musicState.manual === "auto" ? "selected" : ""}>自动（场景 / 氛围绑定）</option>${audioTracks.map((track) => `<option value="${esc(track.key)}" ${musicState.manual === track.key ? "selected" : ""}>${esc(track.label)}${track.custom ? " · 自定义" : ""}</option>`).join("")}</select></label>
          <p class="control-hint">当前：${esc(currentAudioLabel)}${currentAudioSource ? ` · ${esc(currentAudioSource)}` : ""}。手动选曲优先于场景/氛围绑定；详细绑定与自定义曲库在设置 → 声音。</p>
        </div>
      </div>
    </details>`;
    const overrideHtml = unlimited ? `<div class="control-section">
      <h3>直接修改时间 / 位置 / 角色状态 <small>仅「自由」模式可用；会立刻改存档，改错可能影响剧情，谨慎使用</small></h3>
      <div class="control-grid">
        <label class="control-field"><span>天数</span><input id="ovDay" type="number" min="1" value="${esc(day)}"></label>
        <label class="control-field"><span>时间 HH:MM</span><input id="ovTime" type="text" value="${esc(clock)}" placeholder="08:00"></label>
        <label class="control-field"><span>位置</span><input id="ovLocation" type="text" value="${esc(actor.location || "")}" placeholder="例如：旧观测站"></label>
        <label class="control-field"><span>钱包（${esc(currencyName())}）</span><input id="ovMoney" type="number" step="0.01" min="0" value="${esc(walletAmount(actor))}"></label>
      </div>
      <div class="control-grid is-json">
        <label class="control-field"><span>属性 JSON（stats）</span><textarea id="ovStats" rows="2">${json(actor.stats)}</textarea></label>
        <label class="control-field"><span>背包 JSON（inventory）</span><textarea id="ovInventory" rows="2">${json(actor.inventory)}</textarea></label>
        <label class="control-field"><span>状态 JSON 数组（conditions）</span><textarea id="ovConditions" rows="2">${json(actor.conditions, [])}</textarea></label>
        <label class="control-field"><span>标记 JSON（flags）</span><textarea id="ovFlags" rows="2">${json(actor.flags)}</textarea></label>
        <label class="control-field"><span>声望 JSON（reputation）</span><textarea id="ovReputation" rows="2">${json(actor.reputation)}</textarea></label>
        <label class="control-field"><span>描述 JSON（descriptors）</span><textarea id="ovDescriptors" rows="2">${json(actor.descriptors)}</textarea></label>
      </div>
      <div class="control-actions"><button type="button" class="btn primary" data-hud="apply-override">应用状态覆盖</button><span class="control-hint">JSON 需为对象/数组；时间可回拨；只作用于当前角色。</span></div>
    </div>` : `<div class="control-section is-locked"><h3>直接修改时间 / 位置 / 角色状态 <small>仅「自由」模式可用</small></h3><p class="data-note">先切到「自由」模式，才能在这里直接改时间、位置、钱包、属性、背包、状态与描述。改错可能影响剧情，谨慎使用。</p></div>`;
    return `<div class="control-sheet">
      <div class="control-section">
        <h3>规则严格度 <small>${locked ? "请先读完当前内容，再切换模式" : "默认「严格」；点击滑块：严格 → 宽松 → 自由（自由=完全听你的）"}</small></h3>
        <div class="mode-slider-wrap">${modeSlider}</div>
        <p class="control-mode-note">当前：<b>${esc(active.label)}</b> · ${esc(active.note)}</p>
        <div class="control-actions"><button type="button" class="btn" data-hud="regenerate" ${(() => { if (!lastSegment) return "disabled"; return lastSegment.afterSignature && segmentSignature() !== lastSegment.afterSignature ? "disabled" : ""; })()}>重新生成本段</button><span class="control-hint">不满意上一回？点这里回到行动前重写；时间和状态不会翻倍。若之后用过终端、改过状态或有其他变更就不可用。</span></div>
        <label class="control-toggle"><input type="checkbox" id="toggleAiIntents" ${world.meta?.aiActorIntents !== false ? "checked" : ""}><span>NPC 会自己行动（角色生活模拟）</span><small>开启后，其他角色会按自己的目标和关系做事；关掉就只在你互动时出现。不熟悉可保持开启。</small></label>
      </div>
      ${overrideHtml}
      <details class="control-details">
        <summary>角色行为限制（高级）<small>给 AI 的「必须做到 / 不能做 / 可以例外」规则；不熟悉请保持为空</small></summary>
        <div class="control-section">
          <div class="control-grid">
            <label class="control-field"><span>作用角色</span><select id="constraintTarget" data-hud-select="constraint-target">${constraintTargets.map((item) => `<option value="${esc(item.id)}" ${item.id === actorId ? "selected" : ""}>${esc(item.name || item.id)}${item.id === actorId ? "（当前角色）" : ""}</option>`).join("")}<option value="__all__">全部角色（写入相同约束）</option></select></label>
          </div>
          <div class="control-grid is-json">
            <label class="control-field"><span>必须（JSON 数组 must）</span><textarea id="constraintMust" rows="2" spellcheck="false">${esc(JSON.stringify(constraints.must || [], null, 1))}</textarea></label>
            <label class="control-field"><span>允许（JSON 数组 allow）</span><textarea id="constraintAllow" rows="2" spellcheck="false">${esc(JSON.stringify(constraints.allow || [], null, 1))}</textarea></label>
            <label class="control-field"><span>禁止（JSON 数组 deny）</span><textarea id="constraintDeny" rows="2" spellcheck="false">${esc(JSON.stringify(constraints.deny || [], null, 1))}</textarea></label>
          </div>
          <div class="control-actions"><button type="button" class="btn" data-hud="apply-constraints">保存行为限制</button><span class="control-hint">每条写成对象，例如 [{"action":"打开保险箱","reason":"禁止"}]；「不能做」会在严格/宽松模式被规则拒绝，字符串条目会被忽略。</span></div>
        </div>
      </details>
      ${audioControls}
    </div>`;
  }

  function actionsSheet() {
    const presets = ACTION_PRESETS.map((preset) => `<button type="button" class="action-preset ${state.selectedPreset === preset.name ? "on" : ""}" data-hud="pick-preset" data-preset="${esc(preset.name)}">
      <b>${esc(preset.name)}</b><span>${esc(preset.hint || "")}</span>
    </button>`).join("");
    return `<div class="actions-sheet">
      <h3>选择行动卡 <small>先选行动卡，再描述你的行动；不同行动卡权重不同</small></h3>
      <div class="action-presets">${presets}</div>
      <p class="action-deck-note">行动卡决定判定属性与时间上限，并影响裁决权重；行动是否成立仍由规则与 AI 裁决。</p>
    </div>`;
  }

  // ---------- 交互 ----------
  function closeSheet() { state.sheet = null; render(); }
  function scrollToInput() {
    requestAnimationFrame(() => { const input = container.querySelector("#hudActionInput"); if (input) { try { input.focus({ preventScroll: true }); } catch (_) { input.focus(); } } });
  }

  function unreadPulseActive(kind) {
    return Date.now() - Number(state.unreadPulse?.[kind] || 0) < 1500;
  }
  function setTerminalUnread(flag) {
    if (flag && (state.deferTerminalUnread || (state.reader && !state.reader.complete && state.reader.mode === "turn"))) {
      state.pendingTerminalAsync = true;
      return;
    }
    state.terminalUnread = Boolean(flag);
    if (state.terminalUnread) {
      state.unreadPulse = { ...(state.unreadPulse || {}), terminal: Date.now() };
    } else {
      state.pendingUnread = (state.pendingUnread || []).filter((cue) => cue.kind !== "terminal");
      state.pendingTerminalAsync = false;
      state.unreadPulse = { ...(state.unreadPulse || {}), terminal: 0 };
    }
    container.querySelectorAll('[data-hud="terminal"]').forEach((button) => {
      button.classList.toggle("has-unread", state.terminalUnread);
      if (state.terminalUnread) {
        button.classList.add("is-pulse");
        if (!button.querySelector(".hud-dock-dot")) {
          const dot = document.createElement("i"); dot.className = "hud-dock-dot" + (button.classList.contains("hud-terminal") ? " hud-terminal-dot" : ""); dot.setAttribute("aria-hidden", "true"); button.appendChild(dot);
        }
        window.setTimeout(() => { if (!destroyed) button.classList.remove("is-pulse"); }, 1400);
      } else {
        button.classList.remove("is-pulse");
        button.querySelector(".hud-dock-dot")?.remove();
      }
    });
  }

  function commitmentTimeText(commitment) {
    const when = commitment?.when || {};
    const at = Number(when.at ?? when.dueAt ?? commitment?.at);
    if (Number.isFinite(at) && at > 0) return formatWorldTime(at, { calendar: world.calendar });
    return "未定时间";
  }

  function commitmentsSheet() {
    const list = Array.isArray(world.commitments) ? world.commitments : [];
    if (!list.length) return `<p class="data-note">还没有约定。当 AI 在行动中生成约定（例如约定见面、交付、赴约）后会记录在这里；到达检查点时会自动评估，并写入时间线与日志。</p>`;
    const cards = list.map((commitment) => {
      const active = commitment.outcome?.active !== false;
      const checkpoints = Array.isArray(commitment.checkpoints) ? commitment.checkpoints : [];
      const parties = (commitment.parties || []).map((party) => {
        const name = actorName(party.actorId) || party.actorId;
        const stateText = party.state === "fulfilled" ? "已履行" : party.state === "broken" ? "未履行" : party.state === "partial" ? "部分履行" : "待定";
        return `<span class="commit-party ${esc(party.state || "pending")}"><b>${esc(name)}</b><small>${esc(stateText)}${party.expected ? " · " + esc(String(party.expected).slice(0, 30)) : ""}</small></span>`;
      }).join("");
      const checkpointRows = checkpoints.map((checkpoint) => {
        const done = checkpoint.evaluatedAt !== undefined && checkpoint.evaluatedAt !== null;
        return `<div class="commit-check ${done ? "is-done" : "is-pending"}"><span>${esc(formatWorldTime(Number(checkpoint.at) || 0, { calendar: world.calendar }))}</span><small>${done ? "已评估" : "待评估"}${checkpoint.instruction ? " · " + esc(String(checkpoint.instruction).slice(0, 32)) : ""}${checkpoint.lastError ? " · " + esc(String(checkpoint.lastError).slice(0, 28)) : ""}</small></div>`;
      }).join("");
      return `<article class="commit-card ${active ? "" : "is-ended"}">
        <header><b>${esc(commitment.title || "约定")}</b><span class="commit-badge ${active ? "active" : "ended"}">${active ? "进行中" : "已结束"}</span></header>
        ${commitment.description ? `<p>${esc(String(commitment.description).slice(0, 220))}</p>` : ""}
        <div class="commit-meta"><span>时间：${esc(commitmentTimeText(commitment))}</span>${commitment.place ? `<span>地点：${esc(commitment.place)}</span>` : ""}</div>
        ${parties ? `<div class="commit-parties">${parties}</div>` : ""}
        ${checkpointRows ? `<div class="commit-checks">${checkpointRows}</div>` : ""}
        ${commitment.outcome?.summary ? `<div class="commit-outcome">${esc(String(commitment.outcome.summary).slice(0, 240))}</div>` : ""}
      </article>`;
    }).join("");
    return `<div class="commit-sheet">${cards}</div>`;
  }

  async function syncCommitments() {
    if (worldFlags.commitmentsBusy || !world) return;
    let due = [];
    try { due = dueCommitmentCheckpoints(world, world.time); } catch (_) { return; }
    if (!due.length) return;
    worldFlags.commitmentsBusy = true;
    let changed = false;
    try {
      for (const { commitment, checkpoint } of due) {
        try {
          const actorState = currentActor();
          const participantIds = new Set((commitment.parties || []).map((party) => party.actorId));
          const evaluationActors = (world.actors || []).map((item) => participantIds.has(item.id) ? item : { id: item.id, name: item.name, location: item.location });
          const response = await api("/api/commitment/evaluate", {
            method: "POST", headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              commitment, checkpointId: checkpoint.id, now: world.time,
              world: { time: world.time, actors: evaluationActors, places: world.places, objects: world.objects, objectInstances: world.objectInstances, flags: world.flags, commitments: world.commitments },
              recent: (world.log || []).slice(-8)
            })
          });
          try { recordUsage(response?.usage); } catch (_) {}
          if (!response || response.ok === false || !response.evaluation) throw new Error(response?.error || "约定评估失败");
          const result = applyCommitmentEvaluation(world, response.evaluation, { now: world.time, checkpointId: checkpoint.id });
          delete checkpoint.lastError;
          for (const effect of result.effects || []) { try { applyEffects(world, [effect], { self: actorState }); } catch (_) {} }
          try { syncObjectProjections(world); } catch (_) {}
          try { syncWorldCharacterStates(world, { entities: world.entities || [] }); } catch (_) {}
          setTerminalUnread(true);
          changed = true;
          try { toast(`约定评估：${commitment.title}`, "ok"); } catch (_) {}
        } catch (error) {
          checkpoint.attempts = (Number(checkpoint.attempts) || 0) + 1;
          checkpoint.lastError = error?.message || String(error);
          checkpoint.lastAttemptAt = world.time;
          world.log = Array.isArray(world.log) ? world.log : [];
          world.log.push({ time: world.time, kind: "error", text: `约定评估失败（第 ${checkpoint.attempts} 次）：${commitment.title} · ${checkpoint.lastError}` });
          changed = true;
        }
      }
    } finally {
      worldFlags.commitmentsBusy = false;
    }
    if (changed) {
      try { await pushSave("约定评估", "auto", { silent: true, readerOverride: readerSnapshot(), rerender: false }); } catch (_) {}
      try { render(); } catch (_) {}
    }
  }

  async function refreshActorIntents() {
    if (!world || world.meta?.aiActorIntents === false || worldFlags.intentsBusy) return;
    const now = Number(world.time) || 0;
    const meta = world.meta = world.meta && typeof world.meta === "object" ? world.meta : {};
    const lastRuns = meta.aiIntentAt = meta.aiIntentAt && typeof meta.aiIntentAt === "object" ? meta.aiIntentAt : {};
    const targets = (world.actors || []).filter((candidate) => {
      if (!candidate?.id || candidate.id === actorId || candidate.lifecycleState === "dead" || candidate.kind === "system") return false;
      const policy = String(candidate.intentPolicy || "ai").toLowerCase();
      if (["off", "none", "disabled", "rule"].includes(policy) || policy !== "ai") return false;
      const cooldown = Math.max(5, Number(candidate.intentEveryMinutes ?? 120) || 120);
      if (Number.isFinite(Number(lastRuns[candidate.id])) && now - Number(lastRuns[candidate.id]) < cooldown) return false;
      return !Array.isArray(candidate.intentTrigger) || !candidate.intentTrigger.length || intentConditionsPass(world, candidate, candidate.intentTrigger);
    }).slice(0, 2);
    if (!targets.length) return;
    worldFlags.intentsBusy = true;
    let added = 0;
    try {
      for (const target of targets) {
        try { materializeActorKnowledge(world, target.id); } catch (_) {}
        const knownIds = new Set(world.actorKnowledge?.[target.id]?.eventIds || []);
        const localRecent = (world.timeline || []).filter((event) => knownIds.has(event.id) && event.status !== "scheduled").slice(-8).map((event) => event?.payload?.label || event?.text || event?.kind || "").filter(Boolean);
        let data = null;
        try {
          data = await api("/api/actor/intents", {
            method: "POST", headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ actor: target, world, scenario, schedule: bootData?.schedule || [], recent: localRecent, promptProfile: "economy" })
          });
        } catch (_) { data = null; }
        try { recordUsage(data?.usage); } catch (_) {}
        if (!data || data.ok === false) continue;
        const proposals = data.intent && typeof data.intent === "object" ? [data.intent] : (Array.isArray(data.intents) ? data.intents.slice(0, 1) : []);
        for (const proposal of proposals) {
          const intent = addActorIntent(world, { ...proposal, actorId: target.id, source: "ai" }, { now: world.time, actor: target });
          if (intent) added += 1;
        }
        lastRuns[target.id] = now;
      }
    } catch (error) {
      console.warn("AI actor intents failed", error);
    } finally {
      worldFlags.intentsBusy = false;
    }
    if (added) {
      try { await pushSave("角色意图", "auto", { silent: true, readerOverride: readerSnapshot(), rerender: false }); } catch (_) {}
    }
  }

  function advanceIntents() {
    if (!world) return [];
    let events = [];
    try { events = advanceActorIntents(world, world.time) || []; } catch (error) { console.warn("actor intent advance failed", error); return []; }
    let added = 0;
    for (const event of events) {
      if (!event?.id || transcript.some((entry) => entry.eventId === event.id)) continue;
      const label = event.payload?.intersection ? "联合事件" : "角色行动";
      const line = `【${label}】${event.payload?.title || "角色行动"}${event.payload?.summary ? `：${String(event.payload.summary).slice(0, 160)}` : ""}`;
      transcript.push({
        id: "event-" + event.id, kind: "event", eventId: event.id, at: new Date().toISOString(),
        action: { preset: "事件", input: label, label: event.payload?.title || label },
        narration: line, text: line, beats: [{ type: "narration", text: line }],
        scene: clone(world.meta?.scene || {}), worldTime: world.time, generatedBy: "engine"
      });
      added += 1;
    }
    if (added) setTerminalUnread(true);
    return events;
  }

  function scheduleWorldTicks(delay = 450) {
    window.setTimeout(() => {
      if (destroyed) return;
      try { const events = advanceIntents(); if (events.length) render(); } catch (_) {}
      void syncCommitments();
      void refreshActorIntents();
      scheduleCodexSync(500);
    }, delay);
  }

  function initCodexClient() {
    const bundleId = String(scenario?.bundleId || bootData?.bundle?.id || bootData?.bundleId || "").trim();
    if (!bundleId || codexClient) return;
    import("/apps/web/features/character-codex-client.js").then(async (mod) => {
      if (!mod?.createCodexClient || destroyed) return;
      const characters = [...(bootData?.characterSources || []), ...((bootData?.entities || []).filter((entry) => entry?.kind === "character"))];
      codexClient = mod.createCodexClient({ bundleId, actorId, characters });
      codexClient.subscribe((snapshot) => {
        codexEntries = Array.isArray(snapshot.entries) ? snapshot.entries : [];
        codexLoaded = snapshot.loaded === true;
        codexError = snapshot.error || "";
        if (!destroyed && state.sheet?.type === "codex") render();
      });
      try { await codexClient.load(); } catch (_) {}
      codexEntries = codexClient.getSnapshot().entries || [];
      codexLoaded = true;
      scheduleCodexSync(350);
    }).catch((error) => { codexError = error?.message || String(error); console.warn("codex init failed", error); });
  }

  function scheduleCodexSync(delay = 380) {
    if (!codexClient || destroyed) return;
    if (codexSyncTimer) window.clearTimeout(codexSyncTimer);
    codexSyncTimer = window.setTimeout(() => {
      codexSyncTimer = 0;
      if (destroyed || !codexClient) return;
      try {
        const liveActor = currentActor();
        const presentIds = [...new Set([
          actorId,
          state.lastPartnerId || "",
          ...(world.actors || []).filter((item) => item?.id && item.id !== actorId && item.location && liveActor.location && locationsShareScene(item.location, liveActor.location)).map((item) => item.id)
        ].filter(Boolean))];
        codexClient.sync({
          transcript: transcript.map((turn) => ({ role: "narrator", text: turn.narration || turn.text || "" })),
          scene: world.meta?.scene || scenario.scene || null,
          opening: scenario.opening || "",
          timeline: Array.isArray(world.timeline) ? world.timeline.slice(-120) : [],
          presentIds,
          sceneName: currentScene().name || "",
          location: liveActor.location || currentScene().name || "",
          timeLabel: timeLine(world)
        }).catch(() => {});
      } catch (_) {}
    }, delay);
  }

  async function retryCodex() {
    if (!codexClient) { toast("人物图鉴尚未就绪", "error"); return; }
    try {
      toast("正在重试补写人物介绍…", "ok");
      const result = await codexClient.retryPending();
      if (result?.ok === false) toast("重试失败：" + (result.error || "未知错误"), "error");
      else toast("已更新人物图鉴", "ok");
    } catch (error) { toast("重试失败：" + (error?.message || error), "error"); }
  }

  async function openMajorEvent() {
    if (!state.reader.complete) { toast("请先读完当前内容，再插入自定义事件", "error"); return; }
    if (state.busy) return;
    state.sheet = null;
    render();
    try {
      const mod = await import("/events.js");
      if (!mod?.openCustomEventModal) throw new Error("自定义事件面板未就绪");
      mod.openCustomEventModal({
        getWorld: () => world,
        getScenario: () => scenario,
        getActorId: () => actorId,
        getBootData: () => bootData,
        getActors: () => candidateRecipients(),
        isReaderComplete: () => state.reader.complete,
        rerender: () => render(),
        toast: (text, tone) => toast(text, tone),
        onPublished: async (result) => {
          const title = String(result?.title || "自定义事件");
          const line = String(result?.line || "");
          const entry = {
            id: "event-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 5),
            kind: "event",
            at: new Date().toISOString(),
            action: { preset: "事件", input: title, label: title },
            narration: line,
            text: line,
            beats: [{ type: "narration", text: line }],
            scene: clone(world.meta?.scene || {}),
            worldTime: world.time,
            generatedBy: "player"
          };
          transcript.push(entry);
          await pushSave(`自定义事件：${title}`, "auto", { silent: true, readerOverride: readerSnapshot(), rerender: false });
          toast(`已插入自定义事件：${title}`, "ok");
          render();
          try { terminalController?.refresh?.(); } catch (_) {}
          scheduleCodexSync(500);
        }
      });
    } catch (error) {
      toast("打开自定义事件失败：" + (error?.message || error), "error");
    }
  }

  function readJsonField(id, label, { array = false, rawItems = false, required = false, fallback = null } = {}) {
    const raw = String(document.getElementById(id)?.value || "").trim();
    if (!raw) {
      if (required) throw new Error(`${label}不能为空`);
      return fallback;
    }
    let parsed;
    try { parsed = JSON.parse(raw); } catch (_) { throw new Error(`${label}不是合法 JSON`); }
    if (array) {
      if (!Array.isArray(parsed)) throw new Error(`${label}必须是 JSON 数组`);
      return rawItems ? parsed : parsed.map((item) => String(item));
    }
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error(`${label}必须是 JSON 对象`);
    return parsed;
  }

  async function applyOverride() {
    if (state.mode !== "unlimited") { toast("状态覆盖仅在无限制状态机可用", "error"); return; }
    if (state.busy) return;
    try {
      const dayRaw = Number(document.getElementById("ovDay")?.value);
      const day = Math.max(1, Math.floor(Number.isFinite(dayRaw) ? dayRaw : (Math.floor(world.time / 1440) + 1)));
      const timeText = String(document.getElementById("ovTime")?.value || "").trim();
      const timeMatch = /^(\d{1,2})[:：](\d{1,2})$/.exec(timeText);
      if (!timeMatch) throw new Error("时间格式应为 HH:MM。");
      const hours = Number(timeMatch[1]); const minutes = Number(timeMatch[2]);
      if (!Number.isFinite(hours) || hours < 0 || hours > 23 || !Number.isFinite(minutes) || minutes < 0 || minutes > 59) throw new Error("时间格式应为 HH:MM。");
      const stats = readJsonField("ovStats", "属性", { required: true });
      const inventory = readJsonField("ovInventory", "背包", { required: true });
      const conditions = readJsonField("ovConditions", "状态", { array: true, required: true });
      const flags = readJsonField("ovFlags", "标记", { required: true });
      const reputation = readJsonField("ovReputation", "声望", { required: true });
      const descriptors = readJsonField("ovDescriptors", "描述", { required: true });
      const actor = currentActor();
      const location = String(document.getElementById("ovLocation")?.value || "").trim();
      const moneyText = String(document.getElementById("ovMoney")?.value || "").trim();
      const moneyValue = moneyText === "" ? null : Number(moneyText);
      world.time = (day - 1) * 1440 + hours * 60 + minutes;
      actor.stats = stats; actor.inventory = inventory; actor.conditions = conditions; actor.flags = flags;
      actor.reputation = reputation; actor.descriptors = descriptors; actor.location = location;
      if (location) { const oldScene = currentScene(); world.meta = world.meta || {}; world.meta.scene = { name: location, description: oldScene.description || "", objective: oldScene.objective || "" }; }
      actor.resources = actor.resources || {};
      if (moneyValue !== null && Number.isFinite(moneyValue)) {
        actor.resources.money = Math.max(0, moneyValue);
        if (Object.prototype.hasOwnProperty.call(actor, "money")) actor.money = Math.max(0, moneyValue);
      }
      try { syncInventoryInstances(world, actor, { at: world.time }); } catch (_) {}
      try { syncObjectProjections(world); } catch (_) {}
      try { syncWorldCharacterStates(world, { entities: world.entities || [] }); } catch (_) {}
      try { syncTemporaryActors(world, { at: world.time }); } catch (_) {}
      try { advanceMovements(world, world.time); } catch (_) {}
      try { advanceInjuries(world, world.time); } catch (_) {}
      try { advanceVitals(world, world.time); } catch (_) {}
      try { advanceOrders(world, world.time); } catch (_) {}
      try { advanceTimeline(world, world.time); } catch (_) {}
      try { await terminalController?.tick?.(); } catch (_) {}
      try { advanceIntents(); } catch (_) {}
      state.temperature = null;
      updateTemperature(currentScene().description || "");
      state.sheet = null;
      render();
      toast("已应用状态覆盖。", "ok");
      await pushSave("操控：修改状态", "auto", { silent: true, readerOverride: readerSnapshot(), rerender: false });
      void syncCommitments();
      void refreshActorIntents();
    } catch (error) {
      toast("操控状态无效：" + (error?.message || error), "error");
    }
  }

  async function applyConstraints() {
    if (state.busy) return;
    try {
      const target = String(document.getElementById("constraintTarget")?.value || actorId);
      const must = readJsonField("constraintMust", "必须", { array: true, rawItems: true, fallback: [] });
      const allow = readJsonField("constraintAllow", "允许", { array: true, rawItems: true, fallback: [] });
      const deny = readJsonField("constraintDeny", "禁止", { array: true, rawItems: true, fallback: [] });
      const targets = target === "__all__" ? (world.actors || []) : (world.actors || []).filter((item) => item.id === target);
      if (!targets.length) throw new Error("目标角色不存在");
      for (const actor of targets) {
        actor.character = actor.character && typeof actor.character === "object" ? actor.character : {};
        actor.character.constraints = { ...(actor.character.constraints || {}), must, allow, deny, other: "ai-check" };
        actor.character.meta = { ...(actor.character.meta || {}), manualConstraints: true };
      }
      try { syncWorldCharacterStates(world, { entities: world.entities || [] }); } catch (_) {}
      toast(target === "__all__" ? "已修正全部角色约束" : "已修正角色约束", "ok");
      render();
      await pushSave(target === "__all__" ? "人工修正全部角色约束" : "人工修正角色约束", "auto", { silent: true, readerOverride: readerSnapshot(), rerender: false });
    } catch (error) {
      toast("约束无效：" + (error?.message || error), "error");
    }
  }

  function onChange(event) {
    const el = event.target;
    if (!(el instanceof HTMLElement)) return;
    if (el.id === "toggleAiIntents") {
      world.meta = world.meta || {};
      world.meta.aiActorIntents = el.checked !== false;
      toast(world.meta.aiActorIntents ? "已开启角色生活模拟" : "已关闭角色生活模拟", "ok");
      void pushSave("角色生活模拟", "auto", { silent: true, readerOverride: readerSnapshot(), rerender: false });
      if (world.meta.aiActorIntents) void refreshActorIntents();
      return;
    }
    if (el.getAttribute("data-hud-select") === "game-bgm-track") {
      try {
        setManualMusicTrack(el.value);
        toast(el.value === "auto" ? "音乐已切回自动（场景 / 氛围绑定）" : "已手动选择音乐曲目", "ok");
      } catch (error) {
        toast("切换曲目失败：" + (error?.message || error), "error");
      }
      render();
      return;
    }
    if (el.getAttribute("data-hud-select") === "constraint-target") {
      const actor = (world.actors || []).find((item) => item.id === el.value) || currentActor();
      const c = actor.character?.constraints || {};
      const set = (id, value) => { const node = document.getElementById(id); if (node) node.value = JSON.stringify(value, null, 1); };
      set("constraintMust", c.must || []); set("constraintAllow", c.allow || []); set("constraintDeny", c.deny || []);
    }
  }

  function onClick(event) {
    if (event.target?.closest?.("[data-preview-backdrop]")) { resolveActionPreview(false); return; }
    if (event.target?.closest?.("[data-item-backdrop]")) { state.itemDetail = null; render(); return; }
    const el = event.target.closest?.("[data-hud]");
    // 点击阅读：点正文或舞台/背景任意处都能补全文字或推进（按钮、输入框、面板除外）；HUD 始终保留。
    if (!state.reader?.complete && !state.busy && !state.sheet && !state.preview && !state.itemDetail) {
      const interactive = event.target?.closest?.("button, a, input, textarea, select, [data-hud], .hud-sheet, .mt-overlay, .action-preview, .coach-layer");
      if (!interactive) { tapReader(); return; }
    }
    if (!el) return;
    const action = el.dataset.hud;
    if (action === "preview-confirm") { resolveActionPreview(true); return; }
    if (action === "preview-cancel") { resolveActionPreview(false); return; }
    // 等待遮罩是唯一允许在 busy 期间点击的控件（取消本次行动）。
    if (action === "cancel-action") { cancelActiveAction(); return; }
    if (state.busy) return;
    if (action === "backdrop") { if (event.target === el) closeSheet(); return; }
    if (action === "reader") {
      if (!event.target.closest("button")) tapReader();
      return;
    }
    if (action === "advance") { tapReader(); return; }
    if (action === "skip") { skipReader(); return; }
    // 阅读工具只局部更新工具条/计时器，不整屏 render：避免打断正在播放的角色入场、轮转、情绪动效。
    if (action === "reader-auto") {
      state.readerUI.auto = !state.readerUI.auto;
      stopAutoTimer();
      playSfx("choice");
      syncReaderToolbar();
      syncReaderPlayback();
      return;
    }
    if (action === "reader-skipread") {
      state.readerUI.skipRead = !state.readerUI.skipRead;
      stopAutoTimer();
      playSfx("choice");
      syncReaderToolbar();
      if (state.readerUI.skipRead && beatWasRead && state.readerUI.typing) { completeReaderTyping(); return; }
      syncReaderPlayback();
      return;
    }
    if (action === "reader-speed") {
      const order = READER_SPEED_ORDER;
      const next = order[(order.indexOf(state.readerUI.speed) + 1) % order.length];
      state.readerUI.speed = next;
      readerPrefs.speed = next;
      saveReaderPrefs(readerPrefs);
      stopAutoTimer();
      if (next === "instant" && state.readerUI.typing) {
        playSfx("choice");
        completeReaderTyping();
        return;
      }
      if (typeTimer) { window.clearInterval(typeTimer); typeTimer = 0; }
      playSfx("choice");
      syncReaderToolbar();
      if (state.readerUI.typing) ensureTypeTimer(); else syncReaderPlayback();
      return;
    }
    if (action === "send") { void sendAction(); return; }
    if (action === "actions") { state.sheet = { type: "actions" }; render(); return; }
    if (action === "control") { state.sheet = { type: "control" }; render(); return; }
    if (action === "plans") { state.plansTab = ["commitments", "schedule", "orders"].includes(state.plansTab) ? state.plansTab : "commitments"; state.sheet = { type: "plans" }; render(); return; }
    if (action === "plans-tab") { state.plansTab = ["commitments", "schedule", "orders"].includes(el.dataset.tab) ? el.dataset.tab : "commitments"; render(); return; }
    if (action === "plans-orders") { state.plansTab = "orders"; state.sheet = { type: "plans" }; render(); return; }
    if (action === "confirm-order") { void confirmOrderFromHud(el.dataset.id || ""); return; }
    if (action === "interrupt-movement") { void interruptMovementFromHud(); return; }
    if (action === "commitments") { state.plansTab = "commitments"; state.sheet = { type: "plans" }; render(); return; }
    if (action === "schedule") { state.plansTab = "schedule"; state.sheet = { type: "plans" }; render(); return; }
    if (action === "cycle-mode") {
      const ids = Object.keys(STATE_MODES);
      const next = ids[(ids.indexOf(state.mode) + 1) % ids.length];
      setStateMode(next);
      return;
    }
    if (action === "major-event") { void openMajorEvent(); return; }
    if (action === "reader-item" || action === "item-detail") { openItemDetail(el.dataset.name || ""); return; }
    if (action === "item-detail-close") { state.itemDetail = null; render(); return; }
    if (action === "item-detail-use") { beginUseItem(el.dataset.name || state.itemDetail?.name || ""); return; }
    if (action === "toggle-sfx") {
      const next = setAudioPrefs({ sfx: !getAudioPrefs().sfx });
      if (next.sfx) playSfx("click");
      toast(next.sfx ? "操作音效已开启" : "操作音效已关闭", "ok");
      render();
      return;
    }
    if (action === "toggle-bgm") {
      const next = setAudioPrefs({ enabled: !getAudioPrefs().enabled });
      toast(next.enabled ? "背景音乐已开启" : "背景音乐已关闭", "ok");
      render();
      return;
    }
    if (action === "codex-retry") { void retryCodex(); return; }
    if (action === "regenerate") {
      if (el.disabled) { toast(lastSegment ? "上一段之后已有其他变更，无法重新生成本段" : "还没有可重新生成的行动段；完成一次行动后再试", "error"); return; }
      state.sheet = null; render(); void regenerateLastSegment(); return;
    }
    if (action === "set-mode") { setStateMode(el.dataset.mode || ""); return; }
    if (action === "apply-override") { void applyOverride(); return; }
    if (action === "apply-constraints") { void applyConstraints(); return; }
    if (action === "close-sheet") { closeSheet(); return; }
    if (action === "menu") { state.sheet = { type: "menu" }; render(); return; }
    if (action === "status") { state.sheet = { type: "status" }; render(); return; }
    if (action === "backpack") { clearUnreadKind("backpack"); state.sheet = { type: "backpack" }; render(); return; }
    if (action === "map") { state.sheet = { type: "map" }; render(); return; }
    if (action === "codex") { state.sheet = { type: "codex" }; render(); return; }
    if (action === "terminal") {
      clearUnreadKind("terminal");
      if (terminalController?.open) {
        state.sheet = null;
        render();
        try { terminalController.open(); terminalController.clearUnread?.(); } catch (error) { toast("终端打开失败：" + (error?.message || error), "error"); }
        return;
      }
      clearUnreadKind("terminal");
      state.sheet = { type: "terminal" };
      const contact = currentContact();
      if (contact) { state.terminalContactId = contact.id; ensureTerminalGreeting(contact); }
      render();
      return;
    }
    if (action === "saves") { state.sheet = { type: "saves" }; render(); return; }
    if (action === "history") { state.sheet = { type: "history" }; render(); return; }
    if (action === "pick-preset") { state.selectedPreset = el.dataset.preset || ""; state.sheet = null; render(); scrollToInput(); return; }
    if (action === "pick-auto") { state.selectedPreset = ""; state.sheet = null; render(); scrollToInput(); return; }
    if (action === "pick-suggestion") {
      const label = el.dataset.label || "";
      const desc = el.dataset.desc || "";
      state.selectedPreset = inferPreset(`${label} ${desc}`);
      state.draftInput = label;
      state.sheet = null;
      render();
      scrollToInput();
      return;
    }
    if (action === "save-now") { void manualSave(); return; }
    if (action === "load-save") { void restoreSaveById(el.dataset.id || ""); return; }
    if (action === "delete-save") { void deleteSaveById(el.dataset.id || ""); return; }
    if (action === "restart") {
      void (async () => {
        const ok = await confirmDialog("重新开始本局？将清除本局所有存档并回到开局。", { title: "重新开始本局", okText: "重新开始", danger: true });
        if (!ok) return;
        await resetGame();
        toast("已重新开始本局", "ok");
      })();
      return;
    }
    if (action === "back-title") { void returnToTitle(); return; }
    if (action === "settings") { void goSettings(); return; }
    if (action === "assets") { void goAssets(); return; }
    if (action === "history-turn") {
      const turn = turnById(el.dataset.id || "");
      if (turn) openTurn(turn, 0);
      return;
    }
    if (action === "use-item") { beginUseItem(el.dataset.name || "物品"); return; }
    if (action === "goto-place") {
      if (!state.reader.complete) { toast("先读完当前段落", "error"); return; }
      state.selectedPreset = "移动";
      state.draftInput = "前往 " + (el.dataset.name || "地点");
      state.sheet = null;
      render();
      scrollToInput();
      return;
    }
    if (action === "codex-tab") { state.codexTab = el.dataset.tab || "characters"; render(); return; }
    if (action === "terminal-contact") {
      state.terminalContactId = el.dataset.id || "";
      state.terminalDraft = "";
      const contact = currentContact();
      if (contact) ensureTerminalGreeting(contact);
      render();
      scrollTerminalBottom();
      return;
    }
    if (action === "terminal-send") { void sendTerminal(); return; }
  }

  function onInput(event) {
    const el = event.target;
    if (!(el instanceof HTMLElement)) return;
    const kind = el.getAttribute("data-hud-input");
    if (kind === "action") state.draftInput = el.value;
    else if (kind === "terminal") state.terminalDraft = el.value;
  }

  function onKeydown(event) {
    const el = event.target;
    if (!(el instanceof HTMLElement)) return;
    if (event.key !== "Enter") return;
    if (el.id === "hudActionInput") { event.preventDefault(); void sendAction(); }
    else if (el.id === "hudTerminalInput") { event.preventDefault(); void sendTerminal(); }
  }

  function isEditableFocused() {
    try {
      const el = document.activeElement;
      if (!el || el === document.body || el === document.documentElement) return false;
      const tag = String(el.tagName || "").toUpperCase();
      return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || el.isContentEditable === true;
    } catch (_) { return false; }
  }

  function onFocusIn(event) {
    const el = event.target;
    if (!(el instanceof HTMLElement)) return;
    const tag = String(el.tagName || "").toUpperCase();
    if (tag === "INPUT" || tag === "TEXTAREA" || el.isContentEditable) scheduleViewportSync();
  }
  function onFocusOut() {
    for (const delay of [80, 260, 620]) window.setTimeout(() => { if (!destroyed && !isEditableFocused()) syncGameViewport(); }, delay);
  }
  // 切出重进（回前台/从后台返回/bfcache）：清掉残留焦点与页面滚动，重算高度；避免整屏被顶上去。
  let resumeTimers = [];
  function resumeGameViewport() {
    if (destroyed) return;
    try { if (isEditableFocused()) document.activeElement.blur(); } catch (_) {}
    try { window.scrollTo(0, 0); } catch (_) {}
    syncGameViewport();
    for (const delay of [120, 320, 700, 1300]) {
      resumeTimers.push(window.setTimeout(() => {
        if (destroyed) return;
        try { window.scrollTo(0, 0); } catch (_) {}
        syncGameViewport();
      }, delay));
    }
  }
  function onVisibilityChange() {
    if (document.visibilityState === "visible") {
      resumeGameViewport();
      // 回前台不补走后台时间：清掉旧计时，按当前 beat 重新计时（自动/快进）。
      stopAutoTimer();
      if (state.reader && !state.reader.complete) syncReaderPlayback();
    } else {
      // 切后台/锁屏：暂停自动与快进，避免回来时已跳过多段；顺便把当前阅读位置写回存档节点。
      stopAutoTimer();
      flushReaderSavePosition();
    }
  }
  function onPageShow() { resumeGameViewport(); }

  // 键盘 / Safari 工具栏 / 旋转 / 切出重进适配：
  // 用 visualViewport.height 驱动游戏根高度（--game-vh），阅读带固定在可视区底部；
  // 回到前台时 iOS 可能仍报旧的（键盘/工具栏）视口高度，非输入状态用 innerHeight 兜底，避免整屏上移。
  function gameViewportState() {
    try {
      const vv = window.visualViewport;
      const innerHeight = Math.max(120, Math.round(window.innerHeight || document.documentElement.clientHeight || 0));
      const vvHeight = Math.max(0, Math.round((vv && vv.height) || 0));
      const focused = isEditableFocused();
      let iphone = false, land = false, screenH = 0;
      try {
        const ua = navigator.userAgent || "";
        iphone = /iPhone|iPod/.test(ua) || (/Macintosh/.test(ua) && (navigator.maxTouchPoints || 0) > 1);
        land = window.matchMedia?.("(orientation: landscape)")?.matches === true || window.innerWidth > window.innerHeight;
        screenH = Math.round((window.screen && window.screen.height) || 0);
      } catch (_) {}
      const iphoneLandscape = iphone && land && screenH > 0 && screenH <= 700;
      const state = resolveViewport({ focused, vvHeight, innerHeight, screenHeight: screenH, iphoneLandscape });
      return { ...state, offsetTop: Math.max(0, Math.round((vv && vv.offsetTop) || 0)) };
    } catch (_) { return { height: 0, keyboardOpen: false, offsetTop: 0 }; }
  }

  function syncGameViewport() {
    try {
      const state = gameViewportState();
      const visibleHeight = Math.max(120, state.height || 0);
      document.documentElement.style.setProperty("--game-vh", visibleHeight + "px");
      // 只有软键盘真的打开时才把固定根节点跟随 offsetTop；工具栏/重新进入后的 374px 陈旧高度不算键盘。
      const kbTop = state.keyboardOpen ? state.offsetTop : 0;
      document.documentElement.style.setProperty("--kb-top", kbTop + "px");
      if (!state.keyboardOpen) {
        if (window.scrollY || window.scrollX || (window.visualViewport && (window.visualViewport.offsetTop || 0) > 0)) { try { window.scrollTo(0, 0); } catch (_) {} }
      }
      if (kbOffset !== 0) kbOffset = 0;
      const node = container.querySelector(".game-view");
      if (node) node.style.setProperty("--kb-offset", "0px");
    } catch (_) {}
  }

  function onViewport() {
    syncGameViewport();
  }

  function scheduleViewportSync() {
    syncGameViewport();
    for (const delay of [60, 180, 380, 650]) window.setTimeout(() => { if (!destroyed) syncGameViewport(); }, delay);
  }

  let viewportWatchdog = 0;

  // ---------- 启动 ----------
  let onKeyGlobal = null;
  try {
    bootData = await api("/api/strict/bootstrap");
    scenario = bootData.scenario;
    if (!bootData.library || !bootData.bundle || !scenario) {
      container.innerHTML = `<section class="game-error"><div><span class="eyebrow">GAME / UNAVAILABLE</span><h1>还没有可进入的开局</h1><p>请先在标题页导入剧本并生成开局场景。</p><a class="btn primary" href="#/">返回标题</a></div></section>`;
      return { dispose() {} };
    }
    // 同时加载回退立绘清单：manifest 里是 Seedream 剪影 WebP；不加载会一直退回内置 SVG 兜底。
    await Promise.all([
      loadVisualCatalog({ force: true }).then((value) => { catalog = value; }).catch(() => {}),
      loadStageFallbackVariants().catch(() => null)
    ]);
    saveKey = ["vmodel.mobile.v2", scenario.sourceLibraryId || bootData.library?.id || "lib", scenario.id || "scenario", scenario.createdAt || scenario.title || "", scenario.actor?.id || "actor"].join("|");
    const resumed = await openExisting();
    try { syncMoodToNarration(latestNarrationForMood()); } catch (_) {}
    render();
    if (!resumed) {
      await pushSave("开局", "auto", { silent: true, readerOverride: { turnId: "opening", index: Math.max(0, opening.beats.length - 1), complete: true, mode: "opening" }, rerender: false });
    }
    try {
      const terminalModule = await import("/terminal.js");
      if (terminalModule?.createTerminal) {
        terminalController = terminalModule.createTerminal({
          host: document.body,
          getWorld: () => world,
          getActorId: () => actorId,
          getScenario: () => scenario,
          getBootData: () => bootData,
          getEconomy: () => economy,
          getMode: () => state.mode,
          isBusy: () => state.busy,
          getWorldbookText: () => (bootData?.worldbooks || []).flatMap((book) => (book.entries || []).map((entry) => `【${entry.title || ""}】${String(entry.content || "").slice(0, 700)}`)).join("\n\n").slice(0, 7000),
          save: async (label) => { try { await pushSave(label || "终端通讯", "auto", { silent: true, readerOverride: readerSnapshot(), rerender: false }); } catch (_) {} try { scheduleCodexSync(600); } catch (_) {} },
          rerender: () => { try { render(); } catch (_) {} },
          toast: (text, tone) => toast(text, tone),
          onUnreadChange: (flag) => setTerminalUnread(flag)
        });
        terminalController.attach?.();
        try { await terminalController.tick?.(); } catch (_) {}
      }
    } catch (error) { console.warn("terminal init failed", error); }
    try {
      const shopModule = await import("/shop.js");
      if (shopModule?.createShop) {
        shopController = shopModule.createShop({
          getWorld: () => world,
          getActorId: () => actorId,
          getScenario: () => scenario,
          getBootData: () => bootData,
          getEconomy: () => economy,
          getMode: () => state.mode,
          isBusy: () => state.busy,
          getTranscript: () => transcript,
          pushTranscript: (entry) => { if (entry) transcript.push(entry); },
          save: async (label) => { try { await pushSave(label || "商店交易", "auto", { silent: true, readerOverride: readerSnapshot(), rerender: false }); } catch (_) {} },
          rerender: () => { try { render(); } catch (_) {} },
          toast: (text, tone) => toast(text, tone),
          setUnread: (flag) => setTerminalUnread(flag),
          refreshTerminal: () => { try { terminalController?.refresh?.(); } catch (_) {} }
        });
      }
    } catch (error) { console.warn("shop init failed", error); }
    initCodexClient();
    scheduleWorldTicks(600);
    try {
      api("/api/settings").then((data) => {
        state.usageSettings = data?.settings?.aiUsage || null;
        updateUsageLine();
      }).catch(() => {});
    } catch (_) {}
    container.addEventListener("click", onClick);
    container.addEventListener("input", onInput);
    container.addEventListener("change", onChange);
    container.addEventListener("keydown", onKeydown);
    window.addEventListener("resize", onViewport);
    window.addEventListener("orientationchange", onViewport);
    window.visualViewport?.addEventListener("resize", onViewport);
    window.visualViewport?.addEventListener("scroll", onViewport);
    document.addEventListener("focusin", onFocusIn);
    document.addEventListener("focusout", onFocusOut);
    document.addEventListener("visibilitychange", onVisibilityChange);
  window.addEventListener("pagehide", flushReaderSavePosition);
  container.addEventListener("scroll", onReaderScroll, true);
    window.addEventListener("pageshow", onPageShow);
    onViewport();
    // 看门狗：iOS 偶发不派发 visualViewport resize 时，仍能把阅读带拉回可视区。
    viewportWatchdog = window.setInterval(() => { if (!destroyed) syncGameViewport(); }, 900);
    const GUIDE_GAME_KEY = "coal-e-mobile-guide-game-v2";
    function maybeShowGameGuide(attempt = 0) {
      try { if (localStorage.getItem(GUIDE_GAME_KEY) === "1") return; } catch (_) {}
      if (state.busy || state.preview || state.sheet || systemOverlay || document.querySelector(".coach-layer") || document.querySelector(".modal")) {
        if (attempt < 4) window.setTimeout(() => { if (!destroyed) maybeShowGameGuide(attempt + 1); }, 1400);
        return;
      }
      // 场景导语显示期间 HUD 按钮会隐藏，等导语结束再引导，避免高亮一个看不见的按钮。
      if (document.documentElement.classList.contains("scene-intro-open")) {
        if (attempt < 16) window.setTimeout(() => { if (!destroyed) maybeShowGameGuide(attempt + 1); }, 900);
        return;
      }
      const deck = document.querySelector(".hud-deck");
      const input = document.querySelector(".hud-input-wrap");
      const reader = document.querySelector(".hud-reader");
      const menu = document.querySelector('.hud-menu-btn[data-hud="menu"]');
      const eventBtn = document.querySelector(".hud-event-btn");
      if (!deck || !input || !reader || !menu || !eventBtn) {
        if (attempt < 16) window.setTimeout(() => { if (!destroyed) maybeShowGameGuide(attempt + 1); }, 900);
        return;
      }
      try { localStorage.setItem(GUIDE_GAME_KEY, "1"); } catch (_) {}
      startCoach([
        { target: ".hud-deck", kicker: "第 1 步 · 行动卡", title: "先选行动卡", text: "点左下「选择行动卡」，选最接近的动作；拿不准就选「观察」或「交互」。", placement: "above" },
        { target: ".hud-input-wrap", kicker: "第 2 步 · 描述", title: "写一句你想做的事", text: "例如「检查桌上的终端」，然后点右边「行动」；没选行动卡时，会先请你选一张卡。", placement: "above" },
        { target: ".hud-reader", kicker: "第 3 步 · 阅读", title: "正文会出现在这里", text: "剧情和行动结果会显示在这里；轻触继续或点「跳到末尾」。发送行动后 AI 会先弹出「行动预览」，点「执行」才会推进时间。", placement: "above", radius: 14 },
        { target: ".hud-event-btn", kicker: "第 4 步 · 插入事件", title: "想加点意外？自己插入事件", text: "点左上「事件」，可以把自定义事件或角色行动直接插进剧情：比如突然停电、有人敲门、临时收到消息。读完当前段后才能插入，插入后会作为新的一段出现在阅读器里。", placement: "right" },
        { target: '.hud-menu-btn[data-hud="menu"]', kicker: "第 5 步 · 菜单与功能", title: "存档、设置和高级规则在这", text: "左上「菜单」里有存档、设置、图鉴和高级规则，「事件」「历史」也在旁边；右边是背包、地图，终端在左下行动栏。高级规则第一遍先别改；正文里的物品按钮可点开详情。", placement: "right", doneLabel: "开始玩" }
      ], { kicker: "第一次玩 · 视觉引导", onDone: () => {}, onSkip: () => {} });
    }
    window.setTimeout(() => { if (!destroyed) maybeShowGameGuide(); }, 1100);

    onKeyGlobal = (event) => {
      const target = event.target;
      const editing = Boolean(target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable));
      // 场记头显示时：Esc / 空格 / 回车 / → 先收起场记头，不直接翻页。
      if (document.documentElement.classList.contains("scene-intro-open") && ["Escape", " ", "Enter", "ArrowRight"].includes(event.key)) {
        event.preventDefault();
        hideSceneIntro();
        return;
      }
      if (event.key === "Escape") {
        if (state.preview) { resolveActionPreview(false); return; }
        if (state.itemDetail) { state.itemDetail = null; render(); return; }
        if (systemOverlay) { closeSystemPrompt(); return; }
        if (state.busy) { cancelActiveAction(); return; }
        if (state.sheet) { state.sheet = null; render(); return; }
        return;
      }
      if (editing || state.busy || state.sheet || state.preview || state.itemDetail || systemOverlay || document.querySelector(".coach-layer")) return;
      if (event.key === " " || event.key === "Enter" || event.key === "ArrowRight") {
        if (target?.closest?.("button, a, [role='button']")) return;
        event.preventDefault();
        tapReader();
        return;
      }
    };
    document.addEventListener("keydown", onKeyGlobal);
  } catch (error) {
    container.innerHTML = `<section class="game-error"><div><span class="eyebrow">GAME / ERROR</span><h1>进入游戏失败</h1><p>${esc(error?.message || error)}</p><div class="game-error-actions"><button type="button" class="btn primary" data-hud="retry">重试</button><a class="btn" href="#/">返回标题</a></div></div></section>`;
    container.querySelector("[data-hud='retry']")?.addEventListener("click", () => { location.reload(); });
    return { dispose() {} };
  }

  return {
    dispose() {
      destroyed = true;
      try { stopReaderTimers(); } catch (_) {}
      try { resetSceneFx(); } catch (_) {}
      try { terminalController?.dispose?.(); } catch (_) {}
      try { shopController?.dispose?.(); } catch (_) {}
      terminalController = null;
      shopController = null;
      if (viewportWatchdog) { window.clearInterval(viewportWatchdog); viewportWatchdog = 0; }
      try { resolveActionPreview(false); } catch (_) {}
      try { closeCoach(); } catch (_) {}
      try { stopBusy(); } catch (_) {}
      try { hideSceneIntro(); } catch (_) {}
      try { hideSystemPromptImmediate(); } catch (_) {}
      window.removeEventListener("resize", onViewport);
      window.removeEventListener("orientationchange", onViewport);
      window.visualViewport?.removeEventListener("resize", onViewport);
      window.visualViewport?.removeEventListener("scroll", onViewport);
      document.removeEventListener("focusin", onFocusIn);
      document.removeEventListener("focusout", onFocusOut);
      document.removeEventListener("visibilitychange", onVisibilityChange);
      window.removeEventListener("pageshow", onPageShow);
      for (const timer of resumeTimers) window.clearTimeout(timer);
      resumeTimers = [];
      container.removeEventListener("click", onClick);
  container.removeEventListener("scroll", onReaderScroll, true);
      container.removeEventListener("input", onInput);
      container.removeEventListener("change", onChange);
      container.removeEventListener("keydown", onKeydown);
      window.removeEventListener("resize", onViewport);
      window.visualViewport?.removeEventListener("resize", onViewport);
      if (onKeyGlobal) document.removeEventListener("keydown", onKeyGlobal);
    }
  };
}
