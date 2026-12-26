// 烃 / 移动版终端 HUD 控制器。
// 复用桌面端终端 iframe（terminal-demo），本文件承担桌面 narrative-runtime.js 中与终端相关的父页面桥接：
// feed 下发、聊天落时间线、线上商店下单、供货商询价/还价/成交、订单确认、订单送达/自动事件 tick、
// 叙述 deliveries/notices、未读状态。联系人与聊天记录仍由 iframe 的 localStorage 缓存 + world.timeline 重建。
import {
  advanceAutomations,
  advanceOrders,
  appendTimelineEvent,
  confirmOrder,
  createOrder,
  createOrderItemInstances,
  findTemporaryEntity,
  formatClock,
  formatWorldTime,
  markOrderItemsDelivered,
  mergeTemporaryEntity,
  normalizeVenue,
  recordTerminalChatMessage,
  registerAutomation,
  syncInventoryInstances,
  syncObjectProjections,
  syncTemporaryObjectInstance,
  syncWorldCharacterStates,
  transferOrderItemsToActor
} from "/packages/framework/src/index.js";
import { normalizeSupplierRequest, onlineShopCatalog, onlineShopVenue } from "/packages/framework/src/terminal-shop.js";
import { resolveDefaultFriends } from "/packages/framework/src/terminal-friends.js";
import { defaultScenarioSchedule } from "/packages/framework/src/scenario-time.js";

const FRAME_DOC_PATH = "/apps/web/terminal-demo.html";
const FRAME_SRC = "/apps/web/terminal-demo.html?embed=1";
const SHIM_PATH = "/apps/web/offline/offline-shim.js";
const STATE_MODE_LABELS = { strict: "严格状态机", relaxed: "宽松状态机", unlimited: "无限制状态机" };
const SAVE_DEBOUNCE_MS = 700;

// 手机/独立版：iframe 里的 terminal-demo 也要接管本机 /api/*。优先让构建产物在 terminal-demo.html 注入
// offline-shim.js（此时 iframe 直接走 src）；未注入时退化为抓取 HTML 并以 srcdoc 内联同一份 shim。
const INLINE_OFFLINE_SHIM = `<script type="module">
import { handleOfflineApi } from "/apps/web/offline/offline-api.js";
window.__COAL_E_STANDALONE__ = true;
window.__COAL_MOBILE_V2__ = true;
const nativeFetch = window.fetch.bind(window);
const shimBase = (() => { try { return new URL(document.baseURI || location.href); } catch (_) { return null; } })();
window.fetch = async (input, init) => {
  let href = "";
  try { href = typeof input === "string" ? new URL(input, document.baseURI || location.href).href : (input && input.url ? input.url : ""); } catch (_) { href = ""; }
  if (href && shimBase) {
    try {
      const url = new URL(href, shimBase.href);
      if (url.origin === shimBase.origin && url.pathname.startsWith("/api/")) {
        let request;
        try {
          if (input instanceof Request) request = init ? new Request(input, init) : input;
          else request = new Request(href, init);
        } catch (_) {
          request = new Request(href, { method: (init && init.method) || "GET", headers: init && init.headers, body: init && init.body });
        }
        return handleOfflineApi(request, url);
      }
    } catch (_) {}
  }
  return nativeFetch(input, init);
};
</script>`;

function safeCall(fn, fallback = undefined) {
  try {
    return typeof fn === "function" ? fn() : fallback;
  } catch (_) {
    return fallback;
  }
}

function numberOr(value, fallback = 0) {
  const number = Number(value);
  return Number.isFinite(number) ? number : fallback;
}

function escapeHtmlAttr(value) {
  return String(value ?? "").replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

export function createTerminal(ctx = {}) {
  const host = ctx.host || null;
  let overlay = null;
  let shell = null;
  let frame = null;
  let closeButton = null;
  let attached = false;
  let disposed = false;
  let frameLoaded = false;
  let frameMode = "";
  let openState = false;
  let unread = false;
  let baseline = null;
  let saveTimer = 0;
  let pendingSaveLabel = "终端通讯";
  let feedTimers = [];
  let cssHrefCache = "";
  let worldbookCache = { source: null, text: "" };
  let scheduleCache = { source: null, list: [] };
  let defaultFriendsCache = { bootData: null, scenario: null, list: [] };

  // ---------- 基础读取 ----------
  function getWorld() {
    const world = safeCall(ctx.getWorld, null);
    return world && typeof world === "object" ? world : null;
  }

  function getActorId() {
    return String(safeCall(ctx.getActorId, "") || "");
  }

  function getScenario() {
    const scenario = safeCall(ctx.getScenario, null);
    return scenario && typeof scenario === "object" ? scenario : {};
  }

  function getBootData() {
    const bootData = safeCall(ctx.getBootData, null);
    return bootData && typeof bootData === "object" ? bootData : {};
  }

  function getEconomy() {
    const economy = safeCall(ctx.getEconomy, null);
    return economy && typeof economy === "object" ? economy : {};
  }

  function resolveActor(world = getWorld()) {
    if (!world || !Array.isArray(world.actors)) return null;
    const id = getActorId();
    return world.actors.find((item) => item && item.id === id) || world.actors[0] || null;
  }

  function currencyName() {
    const world = getWorld();
    const economy = getEconomy();
    return String(world?.meta?.currency?.name || economy?.currency?.name || "通用币");
  }

  function currencyInitial() {
    const economy = getEconomy();
    if (economy?.currency?.initial !== undefined && economy?.currency?.initial !== null) return numberOr(economy.currency.initial, 100);
    const world = getWorld();
    if (world?.meta?.currency?.initial !== undefined && world?.meta?.currency?.initial !== null) return numberOr(world.meta.currency.initial, 100);
    return 100;
  }

  function getMode() {
    const raw = String(safeCall(ctx.getMode, "strict") || "strict");
    return ["strict", "relaxed", "unlimited"].includes(raw) ? raw : "strict";
  }

  function supplierMode() {
    const mode = getMode();
    return mode === "unlimited" ? "free" : mode === "relaxed" ? "relaxed" : "strict";
  }

  function modeLabel() {
    return STATE_MODE_LABELS[getMode()] || STATE_MODE_LABELS.strict;
  }

  function isBusy() {
    try {
      return Boolean(typeof ctx.isBusy === "function" ? ctx.isBusy() : false);
    } catch (_) {
      return false;
    }
  }

  function ensureWallet(actor) {
    if (!actor) return;
    actor.resources = actor.resources && typeof actor.resources === "object" ? actor.resources : {};
    if (actor.money === undefined && actor.resources.money === undefined) actor.resources.money = currencyInitial();
    const world = getWorld();
    if (world) {
      world.meta = world.meta && typeof world.meta === "object" ? world.meta : {};
      if (!world.meta.currencyApplied) {
        world.meta.currencyApplied = true;
        if (!world.meta.currency || typeof world.meta.currency !== "object") world.meta.currency = { name: currencyName(), initial: currencyInitial() };
      }
    }
  }

  function walletOf(actor) {
    if (!actor) return 0;
    return numberOr(actor.money ?? actor.resources?.money ?? 0, 0);
  }

  // ---------- 日程 / 默认好友 / 世界书 ----------
  function buildSchedule() {
    const scenario = getScenario();
    const base = Array.isArray(scenario.schedule) ? scenario.schedule : null;
    const source = base && base.length ? base : defaultScenarioSchedule();
    if (scheduleCache.source === source) return scheduleCache.list;
    const list = source.map((entry) => {
      const minute = Number(entry?.minute ?? (String(entry?.time || "").split(":").reduce((total, part) => total * 60 + Number(part), 0)));
      if (!Number.isFinite(minute)) return null;
      return {
        minute,
        time: String(entry?.time || ""),
        title: String(entry?.title || "日程"),
        note: String(entry?.note || ""),
        ...(entry?.obligation ? { obligation: true } : {})
      };
    }).filter(Boolean);
    scheduleCache = { source, list };
    return list;
  }

  function getDefaultFriends() {
    const bootData = getBootData();
    const scenario = getScenario();
    if (defaultFriendsCache.bootData === bootData && defaultFriendsCache.scenario === scenario) return defaultFriendsCache.list;
    let list = Array.isArray(bootData.defaultFriends) ? bootData.defaultFriends : [];
    if (!list.length && Array.isArray(bootData.characterSources) && bootData.characterSources.length) {
      try {
        list = resolveDefaultFriends({
          actor: scenario.actor || bootData.actor || {},
          characters: bootData.characterSources,
          relations: Array.isArray(bootData.relations) ? bootData.relations : [],
          affiliations: Array.isArray(bootData.affiliations) ? bootData.affiliations : [],
          worldbooks: Array.isArray(bootData.worldbooks) ? bootData.worldbooks : []
        });
      } catch (_) {
        list = [];
      }
    }
    defaultFriendsCache = { bootData, scenario, list };
    return list;
  }

  function worldbookText() {
    const bootData = getBootData();
    if (worldbookCache.source === bootData) return worldbookCache.text;
    let text = "";
    try {
      if (typeof ctx.getWorldbookText === "function") {
        text = String(ctx.getWorldbookText() || "");
      } else {
        text = (Array.isArray(bootData.worldbooks) ? bootData.worldbooks : [])
          .flatMap((book) => (book.entries || []).map((entry) => `【${entry.title || entry.name || ""}】${String(entry.content || "").slice(0, 900)}`))
          .join("\n");
      }
    } catch (_) {
      text = "";
    }
    text = text.slice(0, 7000);
    worldbookCache = { source: bootData, text };
    return text;
  }

  // ---------- 终端 feed（对应 narrative-runtime.js sendTerminalFeed） ----------
  function buildFeed() {
    const world = getWorld();
    if (!world || !Array.isArray(world.actors)) return null;
    const actor = resolveActor(world);
    if (!actor) return null;
    const scenario = getScenario();
    const time = numberOr(world.time, 0);
    const minute = ((time % 1440) + 1440) % 1440;
    const defaultFriends = getDefaultFriends();
    const schedule = buildSchedule();
    const log = Array.isArray(world.log) ? world.log : [];
    const feed = log.slice(-12).filter((entry) => entry && entry.text).map((entry) => ({
      text: String(entry.text),
      kind: String(entry.kind || ""),
      time: formatClock(entry.time ?? time)
    }));
    const timeline = Array.isArray(world.timeline) ? world.timeline : [];
    const chatMessages = timeline
      .filter((entry) => entry && entry.kind === "terminal-chat" && Array.isArray(entry.participants) && entry.participants.includes(actor.id))
      .slice(-200)
      .map((entry) => ({ ...(entry.payload || {}), eventId: entry.id, at: entry.at, time: formatClock(entry.at) }));
    const itemNames = [...new Set([
      ...Object.keys(actor.inventory || {}),
      ...(Array.isArray(scenario.objects) ? scenario.objects : []).map((item) => item?.name),
      ...(Array.isArray(world.entities) ? world.entities : []).filter((item) => ["item", "weapon", "ability"].includes(item?.kind)).map((item) => item?.name),
      ...Object.values(world.objectInstances || {}).filter((item) => item && ["item", "object"].includes(item.kind)).map((item) => item.name)
    ].map((name) => String(name || "").trim()).filter((name) => name.length >= 2))].slice(0, 160);
    const items = itemNames.map((name) => ({ name, image: "" }));
    const actors = (world.actors || []).map((item) => ({
      id: item.id,
      name: item.name,
      location: item.location,
      conditions: Array.isArray(item.conditions) ? item.conditions : [],
      descriptors: item.descriptors || {}
    }));
    // 把完整角色资料（年龄/性别/描述等）带给终端 iframe：终端好友头像与舞台立绘用同一套 traits 推断，
    // 避免“舞台是男剪影、终端头像却是长发女剪影”（终端此前只拿到名字）。
    const characterSources = (Array.isArray(getBootData().characterSources) ? getBootData().characterSources : []).map((item) => ({
      id: item.id, name: item.name, aliases: Array.isArray(item.aliases) ? item.aliases : [],
      description: item.description || "", appearance: item.appearance || "", role: item.role || "",
      age: item.age ?? "", visualAge: item.visualAge ?? "", gender: item.gender ?? "",
      tags: Array.isArray(item.tags) ? item.tags : [], keywords: Array.isArray(item.keywords) ? item.keywords : []
    }));
    const location = actor.location || scenario.scene?.name || "";
    const flags = world.flags && typeof world.flags === "object" ? world.flags : {};
    const checkedIn = Boolean(flags[`checkin:${Math.floor(time / 1440) + 1}`]);
    return {
      type: "vm-terminal-feed",
      feed,
      items,
      chatMessages,
      clock: formatClock(time),
      minute,
      checkedIn,
      timeLabel: formatWorldTime(time, { calendar: world.calendar || {} }),
      location,
      defaultFriends,
      terminalData: {
        orders: Array.isArray(world.orders) ? world.orders : [],
        venues: Array.isArray(world.venues) ? world.venues : [],
        actor: {
          id: actor.id,
          name: actor.name,
          location: actor.location,
          inventory: actor.inventory || {},
          descriptors: actor.descriptors || {},
          conditions: Array.isArray(actor.conditions) ? actor.conditions : [],
          wallet: walletOf(actor)
        },
        schedule,
        currency: currencyName(),
        onlineShop: onlineShopCatalog(),
        supplierEnabled: true,
        mode: getMode(),
        modeLabel: modeLabel(),
        defaultFriends,
        characterSources,
        scenario: {
          id: String(scenario.id || ""),
          createdAt: String(scenario.createdAt || ""),
          title: String(scenario.title || "")
        },
        actors
      }
    };
  }

  function postToFrame(payload) {
    if (!frame || !frame.contentWindow) return;
    try {
      frame.contentWindow.postMessage(payload, "*");
    } catch (_) {}
  }

  function sendFeed() {
    if (!frameLoaded) return;
    const payload = buildFeed();
    if (payload) postToFrame(payload);
  }

  function scheduleFeed() {
    for (const timer of feedTimers) window.clearTimeout(timer);
    feedTimers = [];
    feedTimers.push(window.setTimeout(() => { if (!disposed) sendFeed(); }, 120));
    feedTimers.push(window.setTimeout(() => { if (!disposed) sendFeed(); }, 520));
  }

  // ---------- 未读 ----------
  function currentCounts() {
    const world = getWorld();
    if (!world) return { incoming: 0, log: 0, automation: 0 };
    const actorId = getActorId();
    const timeline = Array.isArray(world.timeline) ? world.timeline : [];
    const incoming = timeline.filter((entry) => entry && entry.kind === "terminal-chat" && Array.isArray(entry.participants) && entry.participants.includes(actorId) && entry.payload?.from !== "me").length;
    const log = (Array.isArray(world.log) ? world.log : []).filter((entry) => ["message", "notice", "order", "terminal", "automation"].includes(String(entry?.kind || ""))).length;
    const automation = timeline.filter((entry) => entry && entry.kind === "automation").length;
    return { incoming, log, automation };
  }

  function ensureBaseline() {
    if (!baseline && getWorld()) baseline = currentCounts();
  }

  function setUnread(next) {
    const value = Boolean(next);
    if (value === unread) return;
    unread = value;
    try {
      ctx.onUnreadChange?.(unread);
    } catch (_) {}
  }

  function markUnread() {
    if (!openState) setUnread(true);
  }

  // 对比上次基线；打开终端期间只推进基线，不亮未读点。
  function syncUnread(forceIfClosed = false) {
    if (!getWorld()) return;
    if (!baseline) baseline = currentCounts();
    const next = currentCounts();
    const grew = next.incoming > baseline.incoming || next.log > baseline.log || next.automation > baseline.automation;
    baseline = next;
    if (openState) return;
    if (forceIfClosed || grew) setUnread(true);
  }

  // ---------- 存档 ----------
  async function persist(label) {
    try {
      await ctx.save?.(label);
    } catch (error) {
      try { ctx.toast?.("存档失败：" + (error?.message || error)); } catch (_) {}
    }
  }

  function scheduleSave(label) {
    pendingSaveLabel = label || "终端通讯";
    if (saveTimer) window.clearTimeout(saveTimer);
    saveTimer = window.setTimeout(() => {
      saveTimer = 0;
      if (!disposed) void persist(pendingSaveLabel);
    }, SAVE_DEBOUNCE_MS);
  }

  function flushSave() {
    if (!saveTimer) return;
    window.clearTimeout(saveTimer);
    saveTimer = 0;
    void persist(pendingSaveLabel);
  }

  // ---------- 世界写入辅助 ----------
  function pushLog(world, kind, text) {
    if (!world || !text) return;
    world.log = Array.isArray(world.log) ? world.log : [];
    world.log.push({ time: numberOr(world.time, 0), kind: String(kind || "notice"), text: String(text) });
  }

  function persistVenue(world, venue, actor) {
    if (!world || !venue?.id) return;
    world.venues = [...(Array.isArray(world.venues) ? world.venues : []).filter((item) => item?.id !== venue.id), venue];
    world.activeShopId = venue.id;
    // 与桌面 upsertTempVenue 对齐：写入临时世界书并同步临时对象投影；移动端随 world 快照持久化。
    try {
      world.tempWorldbook = world.tempWorldbook && typeof world.tempWorldbook === "object" ? world.tempWorldbook : { schemaVersion: 1, entries: [] };
      let entries = Array.isArray(world.tempWorldbook.entries) ? world.tempWorldbook.entries : [];
      let previous = entries.find((item) => item?.id === venue.id) || findTemporaryEntity(entries, { id: venue.id, name: venue.name, location: venue.location });
      const targetId = previous?.id || venue.id;
      const entry = mergeTemporaryEntity(previous, { ...venue, id: targetId }, numberOr(world.time, 0));
      entries = [...entries.filter((item) => item?.id !== entry.id), entry];
      world.tempWorldbook = { schemaVersion: 1, entries };
      syncTemporaryObjectInstance(world, entry, { at: numberOr(world.time, 0) });
      if (!previous) {
        try {
          appendTimelineEvent(world, {
            id: `entity-discovered-${entry.id}`,
            kind: "entity-discovered",
            at: numberOr(world.time, 0),
            place: entry.location || "",
            participants: [actor?.id || getActorId()].filter(Boolean),
            visibility: [actor?.id || getActorId()].filter(Boolean),
            payload: { entityId: entry.id, kind: entry.kind || "shop", channel: entry.channel || "", name: entry.name || "" }
          });
        } catch (_) {}
      }
    } catch (_) {}
  }

  function supplierNoticeText(payload = {}) {
    const item = payload.item || payload.request?.item || "物品";
    const quantity = Math.max(1, Number(payload.quantity || payload.request?.quantity || 1));
    const currency = payload.currency || currencyName();
    if (payload.available === false) return `你刚在终端联系了线上供货商，询问「${item}」；对方表示暂时没有可靠货源。`;
    const unit = Number(payload.unitPrice ?? payload.quote?.unitPrice ?? 0);
    const total = Number(payload.total ?? payload.quote?.total ?? 0);
    if (unit > 0 && total > 0) return `你刚在终端联系了线上供货商，询问 ${item} ×${quantity}；对方报价 ${unit} ${currency}/件，合计 ${total} ${currency}。`;
    return `你刚在终端联系了线上供货商，询问「${item}」；对方正在确认货源。`;
  }

  function setSupplierPendingNotice(text, data = {}) {
    const world = getWorld();
    if (!world || !text) return;
    world.meta = world.meta && typeof world.meta === "object" ? world.meta : {};
    const previous = Array.isArray(world.meta.pendingNotices) ? world.meta.pendingNotices : [];
    const kept = previous.filter((notice) => notice?.kind !== "supplier-contact" && notice?.kind !== "supplier-order");
    const timeline = Array.isArray(world.timeline) ? world.timeline : [];
    kept.push({
      id: `supplier-notice-${numberOr(world.time, 0)}-${timeline.length}`,
      kind: data.kind || "supplier-contact",
      text,
      at: numberOr(world.time, 0),
      ...data
    });
    world.meta.pendingNotices = kept.slice(-8);
  }

  function recordSupplierContact(payload = {}) {
    const world = getWorld();
    if (!world) return;
    const actorId = getActorId();
    try {
      appendTimelineEvent(world, {
        id: `supplier-contact-${numberOr(world.time, 0)}-${(Array.isArray(world.timeline) ? world.timeline : []).length}`,
        kind: "supplier-contact",
        at: numberOr(world.time, 0),
        place: "线上",
        participants: [actorId].filter(Boolean),
        visibility: [actorId].filter(Boolean),
        payload: {
          channel: "terminal-online-shop",
          phase: payload.phase || "inquiry",
          message: payload.message || "",
          reply: payload.reply || "",
          item: payload.item || "",
          quantity: payload.quantity || 0,
          unitPrice: payload.unitPrice ?? null,
          total: payload.total ?? null,
          currency: payload.currency || currencyName(),
          mode: payload.mode || getMode(),
          available: payload.available !== false,
          accepted: payload.accepted === true
        }
      });
    } catch (_) {}
  }

  // ---------- 线上商店 / 供货商下单 ----------
  async function terminalBuyCommon(name, category, quantity, unitPrice, extra = {}) {
    const world = getWorld();
    if (!world) return { ok: false, error: "当前没有可用世界" };
    const actorState = resolveActor(world);
    if (!actorState) return { ok: false, error: "当前没有可用角色" };
    ensureWallet(actorState);
    const currency = currencyName();
    const qty = Math.max(1, Math.min(20, Math.floor(Number(quantity) || 1)));
    const unit = Math.max(0.01, Number(unitPrice) || 0);
    const total = Math.round(unit * qty * 100) / 100;
    if (walletOf(actorState) < total) {
      return { ok: false, error: `余额不足：还差 ${Math.round((total - walletOf(actorState)) * 100) / 100} ${currency}` };
    }
    const venue = normalizeVenue(onlineShopVenue(currency));
    const proposal = {
      available: true,
      item: name,
      itemClass: category || "other",
      quantity: qty,
      unitPrice: unit,
      offeredPrice: unit,
      currency,
      reason: "",
      credit: { allowed: false },
      memoryPatch: { soldOut: [], priceAnchors: {}, stockPressureDelta: 0 }
    };
    const result = createOrder({ world, actor: actorState, venue, proposal, now: world.time, fulfillment: "delivery" });
    if (!result.ok) return { ok: false, error: (result.reasons || ["下单失败"]).join("；") };
    createOrderItemInstances(world, result.order, { at: world.time });
    persistVenue(world, venue, actorState);
    if (extra.supplierText) pushLog(world, "supplier", extra.supplierText);
    pushLog(world, "order", `订单已创建：${name} ×${qty}，支付 ${result.order.total} ${result.order.currency}；预计 ${formatClock(result.order.etaAt)} 送达。物品尚未加入物品库。`);
    try {
      await extra.afterOrder?.(result.order);
    } catch (_) {}
    await persist("线上下单：" + name);
    syncUnread();
    refresh();
    return { ok: true, order: result.order };
  }

  async function handleShopBuy(data = {}) {
    if (isBusy()) {
      postToFrame({ type: "vm-terminal-shop-result", ok: false, error: "当前正在处理行动，请稍候再下单" });
      return;
    }
    const product = onlineShopCatalog().find((item) => item.id === data.productId || item.name === data.productName);
    if (!product) {
      postToFrame({ type: "vm-terminal-shop-result", ok: false, error: "线上商店没有这件商品" });
      return;
    }
    const quantity = Math.max(1, Math.min(20, Math.floor(Number(data.quantity) || 1)));
    const result = await terminalBuyCommon(product.name, product.category, quantity, product.price, {
      playerText: `线上购买 ${product.name} ×${quantity}`
    });
    postToFrame({ type: "vm-terminal-shop-result", ok: result.ok, ...(result.ok ? { order: result.order } : { error: result.error }), action: "buy" });
  }

  async function handleSupplierOffer(data = {}) {
    if (isBusy()) {
      postToFrame({ type: "vm-terminal-supplier-reply", ok: false, requestId: data.requestId || "", error: "当前正在处理行动，请稍候再联系供货商" });
      return;
    }
    const world = getWorld();
    const actorState = resolveActor(world);
    const message = String(data.message || "").trim().slice(0, 500);
    const legacyRequest = normalizeSupplierRequest({ item: data.item, quantity: data.quantity, playerOffer: data.playerOffer, currency: currencyName() });
    if (!message && !legacyRequest.item) {
      postToFrame({ type: "vm-terminal-supplier-reply", ok: false, requestId: data.requestId || "", error: "先说你想找什么" });
      return;
    }
    const mode = supplierMode();
    const history = Array.isArray(data.history) ? data.history.slice(-6) : [];
    try {
      const response = await fetch("/api/terminal/supplier/offer", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          message,
          ...(legacyRequest.item ? { item: legacyRequest.item, quantity: legacyRequest.quantity, playerOffer: legacyRequest.playerOffer } : {}),
          mode,
          history,
          currency: currencyName(),
          actorName: actorState?.name || "",
          worldbook: worldbookText()
        })
      });
      const payload = await response.json().catch(() => ({}));
      if (payload && payload.ok && !payload.clarify) {
        const request = payload.request && typeof payload.request === "object" ? payload.request : {};
        const itemName = String(payload.item || request.item || legacyRequest.item || "").trim();
        if (itemName && payload.available !== false) {
          const quantity = Math.max(1, Number(payload.quantity || request.quantity || 1));
          const currency = payload.currency || currencyName();
          recordSupplierContact({
            phase: "inquiry",
            message: message || `询问 ${itemName} ×${quantity}`,
            reply: payload.reply || "",
            item: itemName,
            quantity,
            unitPrice: payload.unitPrice,
            total: payload.total,
            currency,
            mode,
            available: true,
            accepted: payload.accepted === true
          });
          setSupplierPendingNotice(supplierNoticeText({ item: itemName, quantity, unitPrice: payload.unitPrice, total: payload.total, currency, available: true }), {
            kind: "supplier-contact",
            item: itemName,
            quantity,
            unitPrice: payload.unitPrice ?? null,
            total: payload.total ?? null,
            currency,
            mode
          });
          scheduleSave("终端通讯");
        } else if (itemName) {
          recordSupplierContact({
            phase: "inquiry",
            message: message || `询问 ${itemName}`,
            reply: payload.reply || "",
            item: itemName,
            quantity: Number(request.quantity || 1),
            currency: payload.currency || currencyName(),
            mode,
            available: false,
            accepted: false
          });
          setSupplierPendingNotice(supplierNoticeText({ item: itemName, quantity: request.quantity || 1, available: false, currency: payload.currency || currencyName() }), {
            kind: "supplier-contact",
            item: itemName,
            available: false
          });
          scheduleSave("终端通讯");
        }
      }
      postToFrame({ type: "vm-terminal-supplier-reply", requestId: data.requestId || "", ...(payload && typeof payload === "object" ? payload : { ok: false, error: "供货商没有回应" }) });
      syncUnread();
      refresh();
    } catch (error) {
      postToFrame({ type: "vm-terminal-supplier-reply", ok: false, requestId: data.requestId || "", error: "供货商暂时联系不上：" + (error?.message || error) });
    }
  }

  async function handleSupplierAccept(data = {}) {
    if (isBusy()) {
      postToFrame({ type: "vm-terminal-shop-result", ok: false, error: "当前正在处理行动，请稍候再下单" });
      return;
    }
    const item = String(data.item || "").trim().slice(0, 60);
    const qty = Math.max(1, Math.min(20, Math.floor(Number(data.quantity) || 1)));
    const unitPrice = Number(data.unitPrice);
    if (!item || !(unitPrice > 0)) {
      postToFrame({ type: "vm-terminal-shop-result", ok: false, error: "报价无效，请重新联系供货商" });
      return;
    }
    const currency = currencyName();
    const total = Math.round(unitPrice * qty * 100) / 100;
    const mode = data.mode || supplierMode();
    const reply = String(data.reply || "").trim().slice(0, 300);
    const playerMessage = String(data.playerMessage || "").trim().slice(0, 400);
    const result = await terminalBuyCommon(item, "other", qty, unitPrice, {
      playerText: `联系线上供货商，谈妥 ${item} ×${qty}（${unitPrice} ${currency}/件，合计 ${total} ${currency}）`,
      supplierText: reply ? `线上供货商：${reply}` : "",
      afterOrder: (order) => {
        recordSupplierContact({
          phase: "deal",
          message: playerMessage || `购买 ${item} ×${qty}`,
          reply,
          item,
          quantity: qty,
          unitPrice,
          total,
          currency,
          mode,
          available: true,
          accepted: true
        });
        setSupplierPendingNotice(`你刚在终端与线上供货商谈妥：${item} ×${qty}，${unitPrice} ${currency}/件，合计 ${total} ${currency}；订单已创建，配送时会送到你当前所在的位置，预计 ${formatClock(order.etaAt)} 送达。`, {
          kind: "supplier-order",
          item,
          quantity: qty,
          unitPrice,
          total,
          currency,
          mode,
          orderId: order.id
        });
      }
    });
    postToFrame({ type: "vm-terminal-shop-result", ok: result.ok, ...(result.ok ? { order: result.order } : { error: result.error }), action: "supplier" });
  }

  // 确认收货的硬状态变更；终端「确认收货」与行动 intent=order_confirm 共用。
  function confirmReceipt(orderId) {
    const world = getWorld();
    const actorState = resolveActor(world);
    if (!world || !actorState) return { ok: false, reasons: ["当前没有可用角色"] };
    ensureWallet(actorState);
    const result = confirmOrder({ world, actor: actorState, orderId, now: world.time });
    if (!result.ok) return { ok: false, reasons: result.reasons || ["无法确认收货"] };
    transferOrderItemsToActor(world, result.order, actorState, { at: world.time });
    try {
      syncInventoryInstances(world, actorState, { at: world.time });
      syncObjectProjections(world);
      syncWorldCharacterStates(world);
    } catch (_) {}
    pushLog(world, "order", `已确认收货：${result.order.item} ×${result.order.quantity} 加入物品库。`);
    return { ok: true, order: result.order };
  }

  async function handleOrderConfirm(data = {}) {
    if (isBusy()) {
      postToFrame({ type: "vm-terminal-order-result", ok: false, error: "当前正在处理行动，请稍候再确认收货" });
      return;
    }
    const result = confirmReceipt(String(data.orderId || ""));
    if (!result.ok) {
      postToFrame({ type: "vm-terminal-order-result", ok: false, error: (result.reasons || ["无法确认收货"]).join("；") });
      return;
    }
    await persist("确认收货：" + result.order.item);
    syncUnread();
    refresh();
    postToFrame({ type: "vm-terminal-order-result", ok: true, order: result.order });
  }

  // 行动裁决 intent 路由（game.js 在 resolveAction 前调用）：
  // 目前只接管 order_confirm（与桌面一致：终端可直接确认已送达订单）；
  // shop_browse / shop_buy / shop_help 的桌面预览/赊账面板尚未在移动 HUD 重建，返回 false 交回普通行动流程。
  async function handleIntent({ judged, input, mode } = {}) {
    const intent = String(judged?.intent || "");
    if (intent !== "order_confirm") return false;
    if (String(mode || getMode()) === "unlimited") return false;
    // 与桌面一致：因果冲突先走「承担反噬」确认；不在这里直接确认收货。
    const causality = judged?.causality && typeof judged.causality === "object" ? judged.causality : {};
    if (causality.violation === true || causality.assessment === "negative") return false;
    const world = getWorld();
    const actorState = resolveActor(world);
    if (!world || !actorState) return false;
    let orderId = String(judged?.orderId || "").trim();
    if (!orderId) {
      const delivered = (Array.isArray(world.orders) ? world.orders : []).find((order) => order && order.actorId === actorState.id && order.status === "delivered");
      orderId = delivered?.id || "";
    }
    if (!orderId) {
      try { ctx.toast?.("当前没有等待确认的已送达订单。", "error"); } catch (_) {}
      refresh();
      return true;
    }
    const result = confirmReceipt(orderId);
    if (!result.ok) {
      try { ctx.toast?.("无法确认收货：" + (result.reasons || []).join("；"), "error"); } catch (_) {}
      refresh();
      return true;
    }
    await persist("确认收货：" + result.order.item);
    syncUnread();
    refresh();
    try { ctx.toast?.("已确认收货；物品已加入物品库。", "ok"); } catch (_) {}
    return true;
  }

  // ---------- 聊天记录 ----------
  async function handleChatMessage(data = {}) {
    const world = getWorld();
    if (!world) return;
    const message = data?.message && typeof data.message === "object" ? data.message : null;
    const contact = data?.contact && typeof data.contact === "object" ? data.contact : null;
    if (!message || !contact) return;
    const requestedActorId = String(data?.actor?.id || "");
    const actorState = (Array.isArray(world.actors) ? world.actors : []).find((item) => item?.id === requestedActorId) || resolveActor(world) || null;
    if (!actorState?.id) return;
    try {
      const recorded = recordTerminalChatMessage(world, {
        actor: actorState,
        contact,
        message,
        at: world.time,
        timeLabel: formatClock(numberOr(world.time, 0))
      });
      if (recorded && !recorded.duplicate) {
        if (message.from !== "me" && !openState) setUnread(true);
        scheduleSave("终端通讯");
        refresh();
      }
    } catch (error) {
      console.warn("terminal chat record failed", error);
    }
  }

  // ---------- tick：订单送达 / 自动事件 / 待叙述事项 ----------
  function ensureSalaryAutomation(world, actor) {
    if (ctx.autoSalary === false || !world || !actor?.id) return null;
    const economy = getEconomy();
    const salary = economy?.salary;
    if (!salary || !(Number(salary.amount) > 0)) return null;
    world.automations = Array.isArray(world.automations) ? world.automations : [];
    const id = `auto-salary-${actor.id}`;
    const existing = world.automations.find((item) => item?.id === id);
    if (existing) return existing;
    const schedule = buildSchedule();
    const payEntry = schedule.find((entry) => /下班|收工|放工|结束工作/.test(entry.title)) || schedule[schedule.length - 1] || null;
    const payMinute = Number.isFinite(Number(payEntry?.minute)) ? Number(payEntry.minute) : 18 * 60;
    const now = numberOr(world.time, 0);
    const dayStart = Math.floor(now / 1440) * 1440;
    let firstAt = dayStart + payMinute;
    if (firstAt <= now) firstAt += 1440;
    try {
      return registerAutomation(world, {
        id,
        kind: "salary",
        label: `${salary.label || "日薪"} +${salary.amount} ${currencyName()}`.replace(/\s+/g, " ").trim(),
        ownerId: actor.id,
        participants: [actor.id],
        place: actor.location || "",
        recurrence: { everyMinutes: 1440, startAt: firstAt },
        effects: [{ op: "resource", who: "self", key: "money", delta: Number(salary.amount) }],
        payload: { automationKind: "salary", currency: currencyName(), amount: Number(salary.amount), note: "按世界书日薪规则在下班时自动结算" }
      }, now);
    } catch (_) {
      return null;
    }
  }

  function dueDeliveredOrders(world, now) {
    const list = [];
    const seen = new Set();
    const add = (order) => {
      if (!order || seen.has(order.id)) return;
      seen.add(order.id);
      list.push(order);
    };
    try {
      for (const order of advanceOrders(world, now) || []) add(order);
    } catch (error) {
      console.warn("terminal advanceOrders failed", error);
    }
    // 移动端 game.js 在校验结算后可能先调用 advanceTimeline(world, time)，把 order-delivered 事件标成 occurred；
    // advanceOrders 随后不会再取到该事件，这里补投递一次，避免订单永远停在 ordered。
    for (const order of Array.isArray(world.orders) ? world.orders : []) {
      if (!order || order.status !== "ordered" || seen.has(order.id)) continue;
      if (Number(order.etaAt) > Number(now)) continue;
      const event = (Array.isArray(world.timeline) ? world.timeline : []).find((item) => item && item.id === `order-delivered-${order.id}`);
      if (event && event.status === "cancelled") continue;
      if (event && event.status === "occurred") {
        order.status = "delivered";
        order.deliveredAt = numberOr(event.at, numberOr(order.etaAt, now));
        add(order);
        continue;
      }
      if (!event && !order.deliveryEventId) {
        order.status = "delivered";
        order.deliveredAt = numberOr(order.etaAt, now);
        add(order);
      }
    }
    return list;
  }

  function syncDeliveries(world, actor) {
    const notified = [];
    const processed = new Set();
    const now = numberOr(world.time, 0);
    const timeline = Array.isArray(world.timeline) ? world.timeline : [];
    const findEvent = (order) => timeline.find((item) => item && item.id === `order-delivered-${order.id}`);
    const process = (order, notify) => {
      if (!order || processed.has(order.id)) return;
      if (order.status !== "delivered") return;
      processed.add(order.id);
      const event = findEvent(order);
      if (notify && order.channel === "online") {
        // 线上订单配送到玩家到货/同步时的当前位置；与桌面 syncOrderDeliveries 一致。
        order.deliveryLocation = actor?.location || order.deliveryLocation || "";
        if (event) event.place = order.deliveryLocation;
      }
      try {
        markOrderItemsDelivered(world, order, { at: order.deliveredAt ?? now });
      } catch (_) {}
      order.terminalDeliverySyncedAt = now;
      if (!notify) return;
      pushLog(world, "order", `订单 ${order.item} ×${order.quantity} 已在 ${formatClock(order.deliveredAt ?? order.etaAt)} 送达，等待确认收货。`);
      notified.push({ id: order.id, item: order.item, quantity: order.quantity, deliveryLocation: order.deliveryLocation || "" });
    };
    try {
      // 1) 本 tick 新送达（advanceOrders 走时间线；或时间线已被先行推进后的补投递）。
      for (const order of dueDeliveredOrders(world, now)) process(order, true);
      // 2) 已经被 game.js restoreSnapshot/advanceOrders 置为 delivered、但尚未做过送达同步的订单：
      //    刚刚在当期送达的（事件 processedAt === 当前时间）仍通知；旧存档里早已送达的只静默补物品实例。
      for (const order of Array.isArray(world.orders) ? world.orders : []) {
        if (!order || order.status !== "delivered" || order.terminalDeliverySyncedAt != null || processed.has(order.id)) continue;
        const event = findEvent(order);
        const justNow = Number(event?.processedAt) === Number(now)
          || (order.deliveredAt != null && Number(order.deliveredAt) === Number(now));
        const pendingOnlineNarration = order.channel === "online" && !order.deliveryNarratedAt;
        process(order, justNow || pendingOnlineNarration);
      }
    } catch (error) {
      console.warn("terminal order tick failed", error);
    }
    return notified;
  }

  function tick() {
    const world = getWorld();
    if (!world) return { delivered: [], automations: [] };
    const actor = resolveActor(world);
    ensureBaseline();
    const summary = { delivered: [], automations: [] };
    summary.delivered = syncDeliveries(world, actor);
    const automationEvents = [];
    try {
      ensureSalaryAutomation(world, actor);
      for (const event of advanceAutomations(world, world.time) || []) {
        automationEvents.push(event);
        const kind = event?.payload?.automationKind || "scheduled";
        const label = event?.payload?.label || "自动事件";
        pushLog(world, "automation", `【自动】${label}${kind === "reminder" ? "（提醒）" : ""}`);
        const plain = { id: event.id, kind, label };
        summary.automations.push(plain);
      }
    } catch (error) {
      console.warn("terminal automation tick failed", error);
    }
    if (!openState && (summary.delivered.length || summary.automations.length)) setUnread(true);
    syncUnread(undefined);
    refresh();
    return summary;
  }

  function narrationExtras() {
    const world = getWorld();
    if (!world) return { deliveries: [], notices: [] };
    const actor = resolveActor(world);
    const deliveries = (Array.isArray(world.orders) ? world.orders : [])
      .filter((order) => order && order.channel === "online" && order.status === "delivered" && !order.deliveryNarratedAt)
      .map((order) => ({
        id: order.id,
        item: order.item,
        quantity: order.quantity,
        total: order.total,
        currency: order.currency || currencyName(),
        shopName: order.shopName || "终端线上商店",
        location: order.deliveryLocation || actor?.location || "",
        etaAt: order.etaAt,
        deliveredAt: order.deliveredAt,
        orderedAt: order.orderedAt
      }));
    const notices = (Array.isArray(world.meta?.pendingNotices) ? world.meta.pendingNotices : [])
      .map((notice) => ({ id: notice.id, kind: notice.kind, text: notice.text, at: notice.at }));
    return { deliveries, notices };
  }

  function afterNarration(result = {}) {
    const generatedBy = String(result?.generatedBy || "");
    const text = String(result?.text || "").trim();
    // 桌面语义：只有叙述成功（非 fallback、且严格模式审计未降级）才消费配送/待叙述事项；失败时保留到下一次。
    // 若 game.js 传入 auditNote（审计降级说明），这里同样视为未成功消费。
    if (generatedBy === "fallback" || !text || String(result?.auditNote || "").trim()) return { deliveries: 0, notices: 0 };
    const world = getWorld();
    if (!world) return { deliveries: 0, notices: 0 };
    const extras = narrationExtras();
    let deliveriesConsumed = 0;
    let noticesConsumed = 0;
    for (const delivery of extras.deliveries) {
      const order = (Array.isArray(world.orders) ? world.orders : []).find((item) => item?.id === delivery.id);
      if (!order) continue;
      order.deliveryNarratedAt = world.time;
      order.deliveryLocation = delivery.location || order.deliveryLocation;
      deliveriesConsumed += 1;
    }
    if (extras.notices.length) {
      const consumed = new Set(extras.notices.map((notice) => notice.id));
      world.meta = { ...(world.meta || {}), pendingNotices: (Array.isArray(world.meta?.pendingNotices) ? world.meta.pendingNotices : []).filter((notice) => !consumed.has(notice.id)) };
      noticesConsumed = extras.notices.length;
    }
    if (deliveriesConsumed || noticesConsumed) refresh();
    return { deliveries: deliveriesConsumed, notices: noticesConsumed };
  }

  // ---------- 未读 / 面板 ----------
  function clearUnread() {
    baseline = currentCounts();
    if (unread) setUnread(false);
    // 若宿主在 onUnreadChange 里重绘整块 HUD 并把 overlay 冲掉，这里立即挂回；隐藏/重载的 iframe 会在 load 后重新收 feed。
    reattachIfDetached();
  }

  function hasUnread() {
    return unread;
  }

  function refresh() {
    reattachIfDetached();
    ensureBaseline();
    // 轻量补一次到期订单同步：restoreSaveById 等路径可能只 refresh 不 tick（restoreSnapshot 里已先 advanceOrders）。
    // 无到期/未同步订单时无副作用；已同步订单靠 order.terminalDeliverySyncedAt 去重。
    const world = getWorld();
    if (world) {
      try {
        const actor = resolveActor(world);
        const hasWork = actor && (Array.isArray(world.orders) ? world.orders : []).some((order) => order && (
          (order.status === "ordered" && Number(order.etaAt) <= Number(world.time))
          || (order.status === "delivered" && order.terminalDeliverySyncedAt == null)
        ));
        if (hasWork) {
          const delivered = syncDeliveries(world, actor);
          if (delivered.length && !openState) setUnread(true);
        }
      } catch (_) {}
    }
    syncUnread();
    sendFeed();
  }

  // ---------- iframe / 样式 ----------
  function terminalCssHref() {
    if (!cssHrefCache) {
      try {
        cssHrefCache = new URL("./terminal.css", import.meta.url).href;
      } catch (_) {
        cssHrefCache = "/terminal.css";
      }
    }
    return cssHrefCache;
  }

  function ensureParentCss() {
    if (typeof document === "undefined") return;
    if (document.querySelector('link[data-mt-terminal-css="1"], link[href$="/terminal.css"], link[href="terminal.css"]')) return;
    const link = document.createElement("link");
    link.rel = "stylesheet";
    link.href = terminalCssHref();
    link.dataset.mtTerminalCss = "1";
    (document.head || document.documentElement).appendChild(link);
  }

  function injectFrameCss(doc) {
    if (!doc) return;
    try {
      if (doc.querySelector('link[data-mt-terminal-css="1"]')) return;
      const link = doc.createElement("link");
      link.rel = "stylesheet";
      link.href = terminalCssHref();
      link.dataset.mtTerminalCss = "1";
      (doc.head || doc.documentElement).appendChild(link);
    } catch (_) {}
  }

  function buildSrcdoc(html) {
    let out = String(html || "");
    // 构建产物若已注入 shim/boot，在 srcdoc 回退路径中移除，避免缺文件 404 或重复接管。
    out = out.replace(/<script\b[^>]*\bsrc\s*=\s*["'][^"']*offline-(?:shim|boot)\.js[^"']*["'][^>]*>\s*<\/script>\s*/gi, "");
    out = out.replace(/<html\b([^>]*)>/i, (match, attrs) => {
      let next = attrs || "";
      const classMatch = next.match(/\bclass\s*=\s*(["'])([^"']*)\1/i);
      if (classMatch) {
        const classes = [...new Set([...classMatch[2].split(/\s+/).filter(Boolean), "embed", "compact", "mt-mobile"])].join(" ");
        next = next.replace(classMatch[0], `class=${classMatch[1]}${classes}${classMatch[1]}`);
      } else {
        next += ' class="embed compact mt-mobile"';
      }
      return `<html${next}>`;
    });
    if (!/<base\b/i.test(out)) out = out.replace(/<head\b([^>]*)>/i, `<head$1>\n<base href="/apps/web/">`);
    const inject = `<link rel="stylesheet" href="${escapeHtmlAttr(terminalCssHref())}" data-mt-terminal-css="1">\n${INLINE_OFFLINE_SHIM}\n`;
    if (/<\/head>/i.test(out)) out = out.replace(/<\/head>/i, `${inject}</head>`);
    else out = inject + out;
    return out;
  }

  async function prepareFrame() {
    if (!frame || disposed) return;
    let html = "";
    try {
      const response = await fetch(FRAME_DOC_PATH, { cache: "no-store" });
      if (response.ok) html = await response.text();
    } catch (_) {
      html = "";
    }
    if (disposed || !frame) return;
    // 优先使用构建注入 offline-shim 的原页面（iframe src 指向 /apps/web/terminal-demo.html?embed=1）；
    // 否则抓取同一 HTML，通过 srcdoc 内联离线 shim 后再运行，保证未改构建也能工作。
    let shimAvailable = false;
    if (html && /offline-shim\.js/.test(html)) {
      try {
        const shimResponse = await fetch(SHIM_PATH, { cache: "force-cache" });
        shimAvailable = Boolean(shimResponse && shimResponse.ok);
      } catch (_) {
        shimAvailable = false;
      }
    }
    if (disposed || !frame) return;
    if (html && !shimAvailable) {
      frameMode = "srcdoc";
      frameLoaded = false;
      frame.srcdoc = buildSrcdoc(html);
    } else {
      frameMode = "src";
      frameLoaded = false;
      frame.src = FRAME_SRC;
    }
  }

  // compact 布局下 terminal-demo 的商品点击只打开详情弹层，弹层的「加入补给单」原本只弹 toast 而不发下单消息；
  // 手机端始终是 compact，因此在 iframe 内做最小补丁：捕获该按钮点击并改发 vm-terminal-shop-buy（按商品名）。
  function installFramePatch(doc) {
    if (!doc || doc.__mtFramePatched) return;
    doc.__mtFramePatched = true;
    try {
      const script = doc.createElement("script");
      script.textContent = `(() => {
        if (window.__mtTerminalPatched) return;
        window.__mtTerminalPatched = true;
        document.addEventListener("click", (event) => {
          const target = event.target;
          const button = target && target.closest ? target.closest("[data-terminal-modal-buy]") : null;
          if (!button) return;
          event.preventDefault();
          event.stopImmediatePropagation();
          const name = button.getAttribute("data-terminal-modal-buy") || "";
          const modal = document.getElementById("terminalModal");
          if (modal) modal.hidden = true;
          const toast = document.getElementById("terminalToast");
          if (toast) {
            toast.textContent = "正在向线上商店下单…";
            toast.classList.add("show");
            clearTimeout(window.__mtToastTimer);
            window.__mtToastTimer = setTimeout(() => toast.classList.remove("show"), 2300);
          }
          try { window.parent.postMessage({ type: "vm-terminal-shop-buy", productName: name, quantity: 1 }, "*"); } catch (_) {}
        }, true);
      })();`;
      (doc.head || doc.documentElement).appendChild(script);
    } catch (_) {}
  }

  function onFrameLoad() {
    let doc = null;
    try {
      doc = frame?.contentDocument || null;
    } catch (_) {
      doc = null;
    }
    // 初始 about:blank 的 load 事件忽略；真实页面包含 .terminal-window。
    if (!doc || !doc.querySelector || !doc.querySelector(".terminal-window")) return;
    frameLoaded = true;
    try {
      const rootEl = doc.documentElement;
      if (rootEl) rootEl.classList.add("embed", "compact", "mt-mobile");
      injectFrameCss(doc);
      installFramePatch(doc);
    } catch (_) {}
    sendFeed();
    scheduleFeed();
  }

  // ---------- iframe 消息 ----------
  function onMessage(event) {
    if (!frame || event.source !== frame.contentWindow) return;
    const data = event.data && typeof event.data === "object" ? event.data : {};
    const type = data.type;
    if (type === "vm-terminal-chat") {
      void handleChatMessage(data);
      return;
    }
    if (type === "vm-terminal-shop-buy") {
      void handleShopBuy(data);
      return;
    }
    if (type === "vm-terminal-supplier-offer") {
      void handleSupplierOffer(data);
      return;
    }
    if (type === "vm-terminal-supplier-accept") {
      void handleSupplierAccept(data);
      return;
    }
    if (type === "vm-terminal-order-confirm") {
      void handleOrderConfirm(data);
      return;
    }
  }

  function onKeydown(event) {
    if (!openState || event.key !== "Escape") return;
    event.preventDefault();
    close();
  }

  // ---------- DOM / 生命周期 ----------
  function attach() {
    if (attached) return;
    if (!host) throw new Error("createTerminal: ctx.host is required");
    disposed = false;
    attached = true;
    ensureParentCss();
    overlay = document.createElement("div");
    overlay.className = "mt-overlay";
    overlay.setAttribute("role", "dialog");
    overlay.setAttribute("aria-modal", "true");
    overlay.setAttribute("aria-label", "终端");
    overlay.hidden = true;
    overlay.innerHTML = `<div class="mt-shell"><iframe class="mt-frame" title="终端" data-src="${escapeHtmlAttr(FRAME_SRC)}" allow="autoplay"></iframe><button type="button" class="mt-close" aria-label="返回游戏" title="返回游戏"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M14.5 5 7.5 12l7 7"/></svg></button></div>`;
    host.appendChild(overlay);
    shell = overlay.querySelector(".mt-shell");
    frame = overlay.querySelector(".mt-frame");
    closeButton = overlay.querySelector(".mt-close");
    closeButton?.addEventListener("click", close);
    overlay.addEventListener("click", (event) => {
      if (event.target === overlay) close();
    });
    frame?.addEventListener("load", onFrameLoad);
    window.addEventListener("message", onMessage);
    window.addEventListener("keydown", onKeydown);
    void prepareFrame();
  }

  function reattachIfDetached() {
    if (!overlay || !host) return;
    if (overlay.parentNode !== host) {
      frameLoaded = false;
      try {
        host.appendChild(overlay);
      } catch (_) {}
    }
  }

  function open() {
    if (!attached) attach();
    if (!overlay || !frame) return;
    reattachIfDetached();
    openState = true;
    overlay.hidden = false;
    overlay.classList.add("is-open");
    ensureBaseline();
    refresh();
    clearUnread();
    scheduleFeed();
    window.setTimeout(() => {
      if (!disposed && openState) {
        try { frame.focus({ preventScroll: true }); } catch (_) {}
      }
    }, 80);
  }

  function close() {
    if (!openState && (!overlay || overlay.hidden)) return;
    openState = false;
    if (overlay) {
      overlay.classList.remove("is-open");
      overlay.hidden = true;
    }
    flushSave();
    syncUnread();
    try {
      ctx.rerender?.();
    } catch (error) {
      console.warn("terminal rerender failed", error);
    }
    // 若 ctx.rerender 替换了 host.innerHTML，把 overlay 重新挂回；隐藏 iframe 会重新加载并在下次打开时恢复 feed。
    reattachIfDetached();
  }

  function isOpen() {
    return openState;
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    attached = false;
    openState = false;
    flushSave();
    for (const timer of feedTimers) window.clearTimeout(timer);
    feedTimers = [];
    if (saveTimer) {
      window.clearTimeout(saveTimer);
      saveTimer = 0;
    }
    window.removeEventListener("message", onMessage);
    window.removeEventListener("keydown", onKeydown);
    try {
      frame?.removeEventListener("load", onFrameLoad);
      overlay?.remove();
    } catch (_) {}
    overlay = null;
    shell = null;
    frame = null;
    closeButton = null;
    frameLoaded = false;
    frameMode = "";
    baseline = null;
    unread = false;
    defaultFriendsCache = { bootData: null, scenario: null, list: [] };
    worldbookCache = { source: null, text: "" };
    scheduleCache = { source: null, list: [] };
  }

  return {
    attach,
    dispose,
    open,
    close,
    isOpen,
    hasUnread,
    clearUnread,
    tick,
    narrationExtras,
    afterNarration,
    refresh,
    handleIntent
  };
}

export default createTerminal;
