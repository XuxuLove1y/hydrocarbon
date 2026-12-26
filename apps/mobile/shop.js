// 烃 / 移动版 — 现场 AI 商店（shop_browse / shop_help / shop_buy）
// 对齐桌面 narrative-runtime.js：browseShop / shopBuy / confirmShopOrder / intentHandlers，
// 以及离线 /api/strict/shop/browse|quote、venue.js、orders.js。
// 本模块只拥有弹层、询价/预览状态与商店相关世界写入；存档/重绘/终端联动由 ctx 回调处理。
import {
  appendTimelineEvent,
  createOrder,
  createOrderItemInstances,
  findTemporaryEntity,
  formatClock,
  mergeTemporaryEntity,
  normalizeVenue,
  orderDeliveryMinutes,
  syncInventoryInstances,
  syncObjectProjections,
  syncShopOffers,
  syncTemporaryObjectInstance,
  syncWorldCharacterStates,
  transferOrderItemsToActor
} from "/packages/framework/src/index.js";

const SHOP_INTENTS = ["shop_browse", "shop_help", "shop_buy"];
const FOCUSABLE_SELECTOR = [
  "button:not([disabled])",
  "input:not([disabled])",
  "textarea:not([disabled])",
  "select:not([disabled])",
  "a[href]",
  "[tabindex]:not([tabindex='-1'])"
].join(",");
const CLASS_LABELS = {
  food: "食物",
  drink: "饮品",
  document: "文件",
  medical: "医疗",
  tool: "工具",
  material: "材料",
  weapon: "武器",
  equipment: "装备",
  service: "服务",
  other: "其他"
};
const TAG_LABELS = { new: "新", sale: "特价", limited: "限量", normal: "" };
const ESC_MAP = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };

function esc(value) {
  return String(value ?? "").replace(/[&<>"']/g, (char) => ESC_MAP[char] || char);
}

function text(value) {
  return String(value ?? "").trim();
}

function numberOr(value, fallback = 0) {
  const number = Number(value);
  return Number.isFinite(number) ? number : fallback;
}

function money(value) {
  const number = Number(value);
  return Number.isFinite(number) ? Math.round(number * 100) / 100 : 0;
}

function formatAmount(value) {
  const number = money(value);
  return Number.isInteger(number) ? String(number) : String(number);
}

function safeCall(ctx, name, fallback, ...args) {
  try {
    return typeof ctx?.[name] === "function" ? ctx[name](...args) : fallback;
  } catch (_) {
    return fallback;
  }
}

function focusElement(element) {
  if (!element || typeof element.focus !== "function") return;
  try {
    element.focus({ preventScroll: true });
  } catch (_) {
    try { element.focus(); } catch (_) {}
  }
}

function normalizeVenueText(value) {
  return String(value ?? "").replace(/\s+/g, "").replace(/[，,。.、:：;；()（）【】\[\]/-]/g, "").toLowerCase();
}

// 与桌面 narrative-runtime.js venueFuzzyScore 一致。
function venueFuzzyScore(venue, actorState, scenario, input) {
  const location = normalizeVenueText(actorState?.location);
  const scene = normalizeVenueText(scenario?.scene?.name);
  const query = normalizeVenueText(input);
  const fields = [venue?.id, venue?.name, venue?.location, venue?.profile?.description, venue?.profile?.alias, venue?.state?.address]
    .map(normalizeVenueText)
    .filter(Boolean);
  let score = 0;
  if (location && fields.some((field) => field === location || field === scene)) score += 20;
  if (location && fields.some((field) => field.includes(location) || location.includes(field))) score += 10;
  if (scene && fields.some((field) => field.includes(scene) || scene.includes(field))) score += 6;
  if (query && fields.some((field) => field.includes(query) || query.includes(field))) score += 4;
  return score;
}

// 与桌面 selectCurrentVenue 一致：优先室内/当前地点匹配的实体店，其次在线/已激活商店。
function selectCurrentVenue(world, scenario, actorState, input = "") {
  const venues = Array.isArray(world?.venues) ? world.venues : [];
  const activeVenue = venues.find((venue) => venue?.id === world?.activeShopId && venue.channel === "online") || null;
  const tempVenues = (Array.isArray(world?.tempWorldbook?.entries) ? world.tempWorldbook.entries : [])
    .filter((venue) => venue && (venue.kind === "shop" || venue.commerce));
  const candidates = [...venues, ...tempVenues];
  const ranked = candidates
    .map((venue) => ({ venue, score: venueFuzzyScore(venue, actorState, scenario, input) }))
    .filter((item) => item.score > 0)
    .sort((a, b) => b.score - a.score || numberOr(b.venue?.updatedAtWorldTime, 0) - numberOr(a.venue?.updatedAtWorldTime, 0));
  const locationMatched = ranked.find((item) => item.score >= 10)?.venue || null;
  return locationMatched || ranked[0]?.venue || activeVenue || null;
}

function shouldImmediatePurchase(venue, actorState, scenario, input = "") {
  if (!venue || venue.channel === "online") return false;
  return venueFuzzyScore(venue, actorState, scenario, input) >= 10;
}

function channelLabel(channel) {
  if (channel === "online") return "线上";
  if (channel === "both") return "线上 / 现场";
  return "现场";
}

function classLabel(itemClass) {
  const key = text(itemClass).toLowerCase();
  return CLASS_LABELS[key] || text(itemClass) || "其他";
}

function tagLabel(tag) {
  return TAG_LABELS[text(tag).toLowerCase()] || "";
}

// 与桌面 / 终端桥接一致：服装/商店动态实体合并进 world.tempWorldbook 并同步临时对象投影。
function storeVenue(world, venue, actor) {
  if (!world || !venue?.id) return;
  const venues = Array.isArray(world.venues) ? world.venues : [];
  world.venues = [...venues.filter((item) => item?.id !== venue.id), venue];
  world.activeShopId = venue.id;
  try {
    world.tempWorldbook = world.tempWorldbook && typeof world.tempWorldbook === "object"
      ? world.tempWorldbook
      : { schemaVersion: 1, entries: [] };
    let entries = Array.isArray(world.tempWorldbook.entries) ? world.tempWorldbook.entries : [];
    const previous = entries.find((item) => item?.id === venue.id)
      || findTemporaryEntity(entries, { id: venue.id, name: venue.name, location: venue.location });
    const targetId = previous?.id || venue.id;
    const at = numberOr(world.time, 0);
    const entry = mergeTemporaryEntity(previous, { ...venue, id: targetId }, at);
    entries = [...entries.filter((item) => item?.id !== entry.id), entry];
    world.tempWorldbook = { schemaVersion: 1, entries };
    syncTemporaryObjectInstance(world, entry, { at });
    if (!previous) {
      try {
        appendTimelineEvent(world, {
          id: `entity-discovered-${entry.id}`,
          kind: "entity-discovered",
          at,
          place: entry.location || "",
          participants: actor?.id ? [actor.id] : [],
          visibility: actor?.id ? [actor.id] : [],
          payload: { entityId: entry.id, kind: entry.kind || "shop", channel: entry.channel || "", name: entry.name || "" }
        });
      } catch (_) {}
    }
  } catch (_) {}
}

function adoptVenue(world, rawVenue, actor) {
  if (!rawVenue?.id) return null;
  const venue = normalizeVenue(rawVenue);
  storeVenue(world, venue, actor);
  return venue;
}

function sanitizeItems(rawItems) {
  return (Array.isArray(rawItems) ? rawItems : [])
    .map((item) => ({
      name: text(item?.name),
      itemClass: text(item?.itemClass),
      price: money(item?.price),
      note: text(item?.note),
      tag: ["new", "sale", "limited", "normal"].includes(text(item?.tag)) ? text(item?.tag) : "normal"
    }))
    .filter((item) => item.name);
}

function pushWorldLog(world, kind, textValue) {
  const body = text(textValue);
  if (!world || !body) return;
  world.log = Array.isArray(world.log) ? world.log : [];
  world.log.push({ time: numberOr(world.time, 0), kind: kind || "shop", text: body });
}

function buildTranscriptEntry(role, textValue, extra = {}) {
  const body = text(textValue);
  const at = new Date().toISOString();
  const worldTime = extra.worldTime !== undefined ? extra.worldTime : undefined;
  return {
    id: `${role || "shop"}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    role: role || "shop",
    kind: role || "shop",
    at,
    ...(worldTime !== undefined ? { worldTime } : {}),
    text: body,
    narration: body,
    beats: [{ type: "narration", text: body }],
    ...extra
  };
}

function previewActionPreset(role) {
  if (role === "shop") return "商店";
  if (role === "order") return "订单";
  if (role === "player") return "玩家";
  return "商店";
}

export function createShop(ctx = {}) {
  let overlay = null;
  let card = null;
  let lastFocus = null;
  let session = 0;
  let abortController = null;
  let disposed = false;
  let state = freshState();

  function freshState() {
    return {
      stage: "loading",
      intent: "",
      query: "",
      playerText: "",
      loadingText: "",
      draft: "",
      venue: null,
      browse: null,
      pending: null,
      error: "",
      reasons: [],
      retry: null,
      confirming: false,
      focusRequested: false
    };
  }

  // ---------- ctx 安全访问 ----------
  function getWorld() {
    const world = safeCall(ctx, "getWorld", null);
    return world && typeof world === "object" ? world : null;
  }

  function getScenario() {
    const scenario = safeCall(ctx, "getScenario", null);
    return scenario && typeof scenario === "object" ? scenario : {};
  }

  function getEconomy() {
    const economy = safeCall(ctx, "getEconomy", null);
    return economy && typeof economy === "object" ? economy : {};
  }

  function getActor(world = getWorld()) {
    if (!world || !Array.isArray(world.actors)) return null;
    const id = String(safeCall(ctx, "getActorId", "") || "");
    return world.actors.find((item) => item && item.id === id) || world.actors[0] || null;
  }

  function currentMode() {
    const mode = String(safeCall(ctx, "getMode", "strict") || "strict");
    return ["strict", "relaxed", "unlimited"].includes(mode) ? mode : "strict";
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

  function walletAmount(actor) {
    if (!actor) return 0;
    return numberOr(actor.money ?? actor.resources?.money ?? 0, 0);
  }

  function ensureWallet(world, actor) {
    if (!actor) return;
    actor.resources = actor.resources && typeof actor.resources === "object" ? actor.resources : {};
    if (actor.money === undefined && actor.resources.money === undefined) actor.resources.money = currencyInitial();
    if (world) {
      world.meta = world.meta && typeof world.meta === "object" ? world.meta : {};
      if (!world.meta.currencyApplied) {
        world.meta.currencyApplied = true;
        if (!world.meta.currency || typeof world.meta.currency !== "object") world.meta.currency = { name: currencyName(), initial: currencyInitial() };
      }
    }
  }

  function notify(message, tone = "") {
    if (!message) return;
    try { ctx.toast?.(String(message), tone); } catch (_) {}
  }

  async function persist(label) {
    try {
      await ctx.save?.(label);
    } catch (error) {
      notify("存档失败：" + (error?.message || error), "error");
    }
  }

  function refreshTerminal() {
    safeCall(ctx, "refreshTerminal", undefined);
  }

  function rerender() {
    safeCall(ctx, "rerender", undefined);
  }

  function setUnread(flag) {
    safeCall(ctx, "setUnread", undefined, Boolean(flag));
  }

  function pushTranscript(entry) {
    if (!entry) return null;
    try {
      if (typeof ctx.pushTranscript === "function") {
        ctx.pushTranscript(entry);
        return entry;
      }
      const list = safeCall(ctx, "getTranscript", null);
      if (Array.isArray(list)) list.push(entry);
    } catch (_) {}
    return entry;
  }

  function pushShopTranscript(role, textValue, extra = {}) {
    const world = getWorld();
    const entry = buildTranscriptEntry(role, textValue, {
      worldTime: numberOr(world?.time, 0),
      action: { preset: previewActionPreset(role), input: text(extra.actionInput || extra.venueName || extra.item || ""), label: text(extra.label || previewActionPreset(role)) },
      ...extra
    });
    return pushTranscript(entry);
  }

  // ---------- 请求体 ----------
  function baseWorldPayload(world) {
    return {
      time: numberOr(world.time, 0),
      timeLabel: formatClock(numberOr(world.time, 0)),
      calendar: world.calendar,
      flags: world.flags,
      places: world.places,
      objects: world.objects,
      objectInstances: world.objectInstances,
      venues: world.venues,
      tempWorldbook: world.tempWorldbook,
      entities: world.entities
    };
  }

  function buildBrowseBody(world, actor, query) {
    return {
      input: query,
      venue: selectCurrentVenue(world, getScenario(), actor, query),
      actor: {
        id: actor.id,
        name: actor.name,
        location: actor.location,
        inventory: actor.inventory,
        reputation: actor.reputation,
        flags: actor.flags
      },
      world: baseWorldPayload(world),
      recent: (Array.isArray(world.log) ? world.log : []).slice(-6)
    };
  }

  function buildQuoteBody(world, actor, venue, query) {
    return {
      input: query,
      venue,
      actor: {
        id: actor.id,
        name: actor.name,
        location: actor.location,
        money: walletAmount(actor),
        resources: actor.resources,
        inventory: actor.inventory,
        reputation: actor.reputation,
        flags: actor.flags
      },
      world: {
        ...baseWorldPayload(world),
        orders: world.orders,
        debts: world.debts
      },
      recent: (Array.isArray(world.log) ? world.log : []).slice(-6)
    };
  }

  function beginRequest() {
    try { abortController?.abort(); } catch (_) {}
    abortController = typeof AbortController !== "undefined" ? new AbortController() : null;
    return abortController?.signal;
  }

  async function fetchJson(url, payload, signal) {
    const response = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      ...(signal ? { signal } : {})
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok || data?.ok === false) throw new Error(data?.error || `请求失败（HTTP ${response.status}）`);
    return data;
  }

  async function requestShopBrowse(world, actor, query, signal) {
    const response = await fetch("/api/strict/shop/browse", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(buildBrowseBody(world, actor, query)),
      ...(signal ? { signal } : {})
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok || data?.ok === false) return null;
    return data;
  }

  // ---------- 弹层状态 ----------
  function openOverlay() {
    close();
    if (disposed) return;
    lastFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    session += 1;
    overlay = document.createElement("div");
    overlay.className = "m-shop-overlay";
    overlay.dataset.mShopOverlay = "";
    overlay.innerHTML = '<section class="m-shop-card" role="dialog" aria-modal="true" aria-labelledby="m-shop-title" data-stage="loading"></section>';
    card = overlay.querySelector(".m-shop-card");
    document.body.appendChild(overlay);
    overlay.addEventListener("click", onClick);
    overlay.addEventListener("submit", onSubmit);
    overlay.addEventListener("input", onInput);
    document.addEventListener("keydown", onKeydown, true);
  }

  function close() {
    session += 1;
    try { abortController?.abort(); } catch (_) {}
    abortController = null;
    if (overlay) {
      try { document.removeEventListener("keydown", onKeydown, true); } catch (_) {}
      try { overlay.removeEventListener("click", onClick); } catch (_) {}
      try { overlay.removeEventListener("submit", onSubmit); } catch (_) {}
      try { overlay.removeEventListener("input", onInput); } catch (_) {}
      try { overlay.remove(); } catch (_) {}
    }
    overlay = null;
    card = null;
    state = freshState();
    const focusTarget = lastFocus;
    lastFocus = null;
    if (focusTarget && focusTarget.isConnected) focusElement(focusTarget);
  }

  function closeIfAllowed() {
    if (state.confirming) return;
    close();
  }

  function isOpen() {
    return Boolean(overlay);
  }

  function focusAfterRender() {
    if (!state.focusRequested || !card) return;
    state.focusRequested = false;
    const selectors = state.stage === "preview"
      ? ["[data-m-shop-confirm]:not([disabled])", "[data-m-shop-cancel]"]
      : state.stage === "error"
        ? ["[data-m-shop-retry]", "[data-m-shop-input]", "[data-m-shop-close]"]
        : state.stage === "browse"
          ? ["[data-m-shop-buy-item]", "[data-m-shop-input]", "[data-m-shop-close]"]
          : ["[data-m-shop-cancel]", "[data-m-shop-close]"];
    for (const selector of selectors) {
      const target = card.querySelector(selector);
      if (target) {
        focusElement(target);
        return;
      }
    }
  }

  // ---------- 渲染 ----------
  function errorBannerHtml() {
    if (!state.error) return "";
    const reasons = Array.isArray(state.reasons) ? state.reasons.filter(Boolean) : [];
    return `<div class="m-shop-error" role="alert" data-m-shop-error><b>!</b><div><span>${esc(state.error)}</span>${reasons.length ? `<ul>${reasons.map((reason) => `<li>${esc(reason)}</li>`).join("")}</ul>` : ""}</div></div>`;
  }

  function itemCardHtml(item, index) {
    const currency = currencyName();
    const tag = tagLabel(item.tag);
    const tagHtml = tag ? `<span class="m-shop-tag is-${esc(item.tag)}">${esc(tag)}</span>` : "";
    return `<article class="m-shop-item">
      <div class="m-shop-item-top"><b>${esc(item.name)}</b>${tagHtml}</div>
      <div class="m-shop-item-meta"><span>${esc(classLabel(item.itemClass))}</span>${item.note ? `<small>${esc(item.note)}</small>` : ""}</div>
      <div class="m-shop-item-foot">
        <span class="m-shop-item-price">${esc(formatAmount(item.price))} <em>${esc(currency)}</em></span>
        <button type="button" class="m-shop-btn is-small is-primary" data-m-shop-buy-item="${index}" aria-label="购买 ${esc(item.name)}">购买</button>
      </div>
    </article>`;
  }

  function browseBodyHtml() {
    const browse = state.browse || {};
    const venue = browse.venue || state.venue || {};
    const venueName = browse.venueName || venue.name || "商店";
    const location = text(venue.location) || venueName;
    const items = Array.isArray(browse.items) ? browse.items : [];
    const description = text(browse.description);
    return `${errorBannerHtml()}
      <div class="m-shop-venue-meta">
        <span class="m-shop-chip ${venue.channel === "online" ? "is-online" : ""}">${esc(channelLabel(venue.channel))}</span>
        <span class="m-shop-venue-name">${esc(venueName)}</span>
        ${location && location !== venueName ? `<span class="m-shop-venue-loc">${esc(location)}</span>` : ""}
      </div>
      ${description ? `<p class="m-shop-desc">${esc(description)}</p>` : ""}
      ${items.length
        ? `<div class="m-shop-items">${items.map((item, index) => itemCardHtml(item, index)).join("")}</div>`
        : `<p class="m-shop-empty">当前货架没有可展示的商品。可以直接在下方说出想买的东西与出价，让店主帮你找。</p>`}
      <p class="m-shop-hint">点选商品直接询价；也可以在下方输入想买的东西、数量和出价。</p>`;
  }

  function previewBodyHtml() {
    const pending = state.pending;
    if (!pending) return "";
    const world = getWorld() || {};
    const venue = pending.venue || {};
    const proposal = pending.proposal || {};
    const validation = pending.validation || {};
    const currency = proposal.currency || currencyName();
    const item = text(proposal.item) || "商品";
    const quantity = Math.max(1, Math.floor(numberOr(proposal.quantity, 1)));
    const unitPrice = money(proposal.unitPrice);
    const total = money(validation.total !== undefined && validation.total !== null ? validation.total : unitPrice * quantity);
    const wallet = money(validation.money !== undefined && validation.money !== null ? validation.money : walletAmount(getActor(world)));
    const immediate = pending.immediate === true;
    const affordable = validation.affordable === true || wallet >= total;
    const creditAllowed = validation.creditAllowed === true || proposal.credit?.allowed === true;
    const shortfall = money(validation.shortfall !== undefined && validation.shortfall !== null ? validation.shortfall : Math.max(0, total - wallet));
    const paid = affordable ? total : Math.min(wallet, total);
    const creditAmount = affordable ? 0 : Math.max(0, total - paid);
    const canPurchase = validation.canPurchase !== undefined
      ? validation.canPurchase === true
      : validation.ok !== false && (affordable || creditAllowed);
    const reasons = Array.isArray(validation.reasons) ? validation.reasons.filter(Boolean) : [];
    const etaAt = numberOr(world.time, 0) + orderDeliveryMinutes(venue);
    const venueName = text(venue.name) || "商店";
    const location = text(venue.location) || venueName;
    const paymentHtml = affordable
      ? `现金支付 <b>${esc(formatAmount(total))} ${esc(currency)}</b>（钱包 ${esc(formatAmount(wallet))} ${esc(currency)}）`
      : creditAllowed
        ? `余额不足（差额 ${esc(formatAmount(shortfall))} ${esc(currency)}）：已付 <b>${esc(formatAmount(paid))} ${esc(currency)}</b>，赊账 <b>${esc(formatAmount(creditAmount))} ${esc(currency)}</b>；确认后形成债务。`
        : `余额不足，差额 ${esc(formatAmount(shortfall))} ${esc(currency)}；可以尝试讲价、赊账、借款、分期或抵押，不能直接现金下单。`;
    const fulfillmentHtml = immediate
      ? "当场取货 · 确认后立即扣款/记账，物品立即进入物品库"
      : `配送 · 预计 ${esc(formatClock(etaAt))} 送达；物品不会立即进入物品库，到货后需在终端「补给单」确认收货`;
    return `${errorBannerHtml()}
      <div class="m-shop-summary">
        <div class="m-shop-summary-main">
          <b>${esc(item)} <span>×${esc(quantity)}</span></b>
          <small>单价 ${esc(formatAmount(unitPrice))} ${esc(currency)}</small>
        </div>
        <div class="m-shop-total"><small>合计</small><b>${esc(formatAmount(total))} <em>${esc(currency)}</em></b></div>
      </div>
      <div class="m-shop-detail-grid">
        <div class="m-shop-detail"><span>商店</span><b>${esc(venueName)}${location && location !== venueName ? ` · ${esc(location)}` : ""}</b></div>
        <div class="m-shop-detail"><span>交付</span><b>${fulfillmentHtml}</b></div>
        <div class="m-shop-detail"><span>付款</span><b>${paymentHtml}</b></div>
      </div>
      ${creditAllowed && !affordable ? `<p class="m-shop-credit">商家允许赊账：${esc(proposal.credit?.reason || "确认后形成债务")}</p>` : ""}
      ${!affordable && !creditAllowed ? `<p class="m-shop-warn">当前报价不能直接下单；可以取消后尝试讲价、赊账、借款或分期。</p>` : ""}
      ${proposal.reason ? `<p class="m-shop-note">${esc(proposal.reason)}</p>` : ""}
      ${reasons.length ? `<ul class="m-shop-reasons">${reasons.map((reason) => `<li>${esc(reason)}</li>`).join("")}</ul>` : ""}
      <p class="m-shop-hint">${immediate
        ? `确认后${creditAllowed && !affordable ? "形成赊账" : "扣款"}并当场取货，物品立即进入物品库。`
        : `确认后${creditAllowed && !affordable ? "形成赊账" : "扣款"}并创建订单；物品不会立即进入物品库，配送完成后还需确认收货。`}</p>`;
  }

  function errorBodyHtml() {
    const retry = state.retry;
    const reasons = Array.isArray(state.reasons) ? state.reasons.filter(Boolean) : [];
    return `<div class="m-shop-error-panel" role="alert" data-m-shop-error>
        <span class="m-shop-error-icon" aria-hidden="true">!</span>
        <div class="m-shop-error-copy">
          <b>${esc(state.error || "操作未完成")}</b>
          ${reasons.length ? `<ul class="m-shop-reasons">${reasons.map((reason) => `<li>${esc(reason)}</li>`).join("")}</ul>` : ""}
          <p class="m-shop-hint">${retry?.type === "browse"
            ? "可以重新查看商店，或在下方直接输入想买的东西。"
            : "可以重试，或在下方修改说法/出价后重新询价。"}</p>
        </div>
      </div>
      ${retry ? `<div class="m-shop-error-actions"><button type="button" class="m-shop-btn is-primary" data-m-shop-retry>${retry.type === "browse" ? "重新查看商店" : "重试询价"}</button></div>` : ""}`;
  }

  function loadingBodyHtml() {
    const buying = state.intent === "shop_buy";
    return `<div class="m-shop-loading" role="status" aria-live="polite">
        <span class="m-shop-spinner" aria-hidden="true"></span>
        <b>${esc(state.loadingText || (buying ? "正在向商店询价…" : "正在查看商店…"))}</b>
        <small>${buying ? "店主正在确认货源与价格…" : "正在读取当前货架与商品…"}</small>
      </div>`;
  }

  function headerHtml() {
    let eyebrow = "SHOP / 现场交易";
    let title = "商店";
    let subtitle = "";
    if (state.stage === "loading") {
      eyebrow = "SHOP / 现场交易";
      title = state.intent === "shop_buy" ? "正在询价" : "正在查看商店";
      subtitle = "AI 商店状态机正在判断当前场景可访问的商店";
    } else if (state.stage === "browse") {
      const browse = state.browse || {};
      eyebrow = "SHOP / 现场交易";
      title = browse.venueName || browse.venue?.name || "商店";
      subtitle = `${channelLabel(browse.venue?.channel)} · 当前货架`;
    } else if (state.stage === "preview") {
      const pending = state.pending || {};
      eyebrow = "SHOP / 购买确认";
      title = pending.immediate ? "确认购买" : "确认下单";
      subtitle = `${pending.venue?.name || "商店"} · ${pending.immediate ? "当场取货" : "配送"}`;
    } else {
      eyebrow = "SHOP / 未能成交";
      title = "购买未完成";
      subtitle = "查看原因后重试，或关闭面板继续游戏";
    }
    return `<header class="m-shop-head">
      <div class="m-shop-head-copy">
        <span class="m-shop-eyebrow">${esc(eyebrow)}</span>
        <h2 id="m-shop-title">${esc(title)}</h2>
        <p>${esc(subtitle)}</p>
      </div>
      <button type="button" class="m-shop-close" data-m-shop-close aria-label="关闭商店" ${state.confirming ? "disabled" : ""}>×</button>
    </header>`;
  }

  function footerHtml() {
    if (state.stage === "preview") {
      const pending = state.pending || {};
      const validation = pending.validation || {};
      const affordable = validation.affordable === true;
      const creditAllowed = validation.creditAllowed === true || pending.proposal?.credit?.allowed === true;
      const canPurchase = validation.canPurchase !== undefined
        ? validation.canPurchase === true
        : validation.ok !== false && (affordable || creditAllowed);
      const immediate = pending.immediate === true;
      const label = state.confirming
        ? "下单中…"
        : (!canPurchase ? "需要协商支付" : (immediate ? "确认购买" : "确认下单"));
      return `<div class="m-shop-actions">
          ${pending.browse ? `<button type="button" class="m-shop-btn is-ghost" data-m-shop-back ${state.confirming ? "disabled" : ""}>返回货架</button>` : ""}
          <button type="button" class="m-shop-btn is-ghost" data-m-shop-cancel ${state.confirming ? "disabled" : ""}>取消</button>
          <button type="button" class="m-shop-btn is-primary" data-m-shop-confirm ${state.confirming || !canPurchase ? "disabled" : ""}>${esc(label)}</button>
        </div>
        <p class="m-shop-foot-hint">${canPurchase
          ? (immediate ? "确认后立即结算并入库。" : "确认后创建订单，到货后在终端「补给单」确认收货。")
          : "当前报价不可直接下单；可取消后重新讲价或尝试赊账。"}</p>`;
    }
    if (state.stage === "loading") {
      return `<div class="m-shop-actions is-end">
          <button type="button" class="m-shop-btn is-ghost" data-m-shop-cancel>取消</button>
        </div>`;
    }
    const browsing = state.stage === "browse";
    const placeholder = browsing ? "想买什么？几件？出价多少？" : "换个说法，或补充商品/数量/出价…";
    return `<form class="m-shop-composer" data-m-shop-form autocomplete="off">
        <input type="text" data-m-shop-input maxlength="300" autocomplete="off" enterkeyhint="send" placeholder="${esc(placeholder)}" aria-label="想买什么" value="${esc(state.draft)}">
        <button type="submit" class="m-shop-btn is-primary" data-m-shop-quote>询价</button>
      </form>`;
  }

  function render() {
    if (!card) return;
    card.dataset.stage = state.stage;
    card.setAttribute("aria-busy", state.stage === "loading" || state.confirming ? "true" : "false");
    card.innerHTML = `${headerHtml()}
      <div class="m-shop-body" data-m-shop-body>${state.stage === "loading" ? loadingBodyHtml() : state.stage === "browse" ? browseBodyHtml() : state.stage === "preview" ? previewBodyHtml() : errorBodyHtml()}</div>
      <footer class="m-shop-foot">${footerHtml()}</footer>`;
    focusAfterRender();
  }

  // ---------- 异步流程 ----------
  function showError(message, retry = null, reasons = []) {
    state.stage = "error";
    state.pending = null;
    state.browse = null;
    state.confirming = false;
    state.error = text(message) || "操作未完成";
    state.reasons = Array.isArray(reasons) ? reasons.filter(Boolean) : [];
    state.retry = retry || null;
    state.draft = "";
    state.focusRequested = true;
    render();
    notify(state.error, "error");
  }

  function showBrowseError(message, reasons = []) {
    if (state.browse) {
      state.browse.error = text(message) || "操作未完成";
      state.browse.reasons = Array.isArray(reasons) ? reasons.filter(Boolean) : [];
      state.stage = "browse";
      state.pending = null;
      state.confirming = false;
      state.error = state.browse.error;
      state.reasons = state.browse.reasons;
      state.focusRequested = true;
      render();
      notify(state.error, "error");
      return;
    }
    showError(message, state.retry, reasons);
  }

  async function runBrowse({ query, playerText, sessionToken }) {
    if (disposed || !overlay || sessionToken !== session) return;
    const mySession = sessionToken;
    state.stage = "loading";
    state.loadingText = "正在查看商店…";
    state.error = "";
    state.reasons = [];
    state.retry = null;
    state.pending = null;
    state.browse = null;
    state.confirming = false;
    state.focusRequested = true;
    render();

    const world = getWorld();
    const actor = getActor(world);
    if (!world || !actor) {
      if (mySession === session && overlay) showError("当前没有可用角色", { type: "browse", query, playerText });
      return;
    }
    ensureWallet(world, actor);
    const signal = beginRequest();
    try {
      const data = await fetchJson("/api/strict/shop/browse", buildBrowseBody(world, actor, query), signal);
      if (mySession !== session || !overlay) return;
      const adopted = data.venue?.id ? adoptVenue(world, data.venue, actor) : null;
      const baseVenue = adopted || selectCurrentVenue(world, getScenario(), actor, query) || normalizeVenue(data.venue || {});
      const items = sanitizeItems(data.items);
      const description = text(data.description);
      const venueName = text(data.venue?.name || baseVenue?.name) || "商店";
      try {
        if (baseVenue?.id) syncShopOffers(world, baseVenue, items, { at: numberOr(world.time, 0) });
      } catch (_) {}
      pushShopTranscript("shop", description || "商店当前展示", {
        items,
        venueName,
        venueId: baseVenue?.id || data.venue?.id || "",
        description,
        actionInput: venueName,
        label: "查看商店"
      });
      pushWorldLog(world, "shop", `查看商店：${venueName}${items.length ? `（${items.length} 件展示）` : ""}`);
      await persist(`查看商店：${venueName}`);
      if (mySession !== session || !overlay) return;
      state.browse = {
        query,
        playerText,
        venue: baseVenue || null,
        venueName,
        description,
        items,
        error: "",
        reasons: []
      };
      state.venue = baseVenue || null;
      state.error = "";
      state.reasons = [];
      state.retry = null;
      state.draft = "";
      state.stage = "browse";
      state.focusRequested = true;
      render();
      refreshTerminal();
    } catch (error) {
      if (mySession !== session || !overlay || error?.name === "AbortError") return;
      showError("无法查看商店：" + (error?.message || "未知错误"), { type: "browse", query, playerText });
    }
  }

  async function runQuote({ query, playerText, item = null, fromBrowse = false, sessionToken }) {
    if (disposed || !overlay || sessionToken !== session) return;
    const mySession = sessionToken;
    state.stage = "loading";
    state.loadingText = "正在向商店询价…";
    state.error = "";
    state.reasons = [];
    state.retry = null;
    state.pending = null;
    state.confirming = false;
    if (state.browse) {
      state.browse.error = "";
      state.browse.reasons = [];
    }
    state.focusRequested = true;
    render();

    const world = getWorld();
    const actor = getActor(world);
    if (!world || !actor) {
      if (mySession === session && overlay) {
        if (fromBrowse && state.browse) showBrowseError("当前没有可用角色");
        else showError("当前没有可用角色", { type: "quote", query, playerText, item, fromBrowse: false });
      }
      return;
    }
    ensureWallet(world, actor);
    const signal = beginRequest();
    try {
      let baseVenue = fromBrowse && state.browse?.venue?.id
        ? normalizeVenue(state.browse.venue)
        : selectCurrentVenue(world, getScenario(), actor, query);
      if (!baseVenue) {
        const discovered = await requestShopBrowse(world, actor, query, signal);
        if (mySession !== session || !overlay) return;
        if (discovered && discovered.ok !== false && discovered.venue?.id) baseVenue = adoptVenue(world, discovered.venue, actor);
      }
      if (!baseVenue) {
        const message = "AI 判断当前场景没有可访问的商店。";
        if (fromBrowse && state.browse) showBrowseError(message);
        else showError(message, { type: "quote", query, playerText, item, fromBrowse: false });
        return;
      }
      const data = await fetchJson("/api/strict/shop/quote", buildQuoteBody(world, actor, baseVenue, query), signal);
      if (mySession !== session || !overlay) return;
      const validation = data.validation && typeof data.validation === "object"
        ? data.validation
        : { ok: false, reasons: ["商店没有返回有效交易"] };
      if (validation.ok !== true) {
        const reasons = Array.isArray(validation.reasons) ? validation.reasons.filter(Boolean) : [];
        const message = "无法购买：" + (reasons.length ? reasons.join("；") : (text(data.proposal?.reason) || "当前不可成交"));
        if (fromBrowse && state.browse) showBrowseError(message, reasons);
        else showError(message, { type: "quote", query, playerText, item, fromBrowse: false }, reasons);
        return;
      }
      const rawProposal = data.proposal && typeof data.proposal === "object" ? data.proposal : {};
      const proposal = { ...rawProposal, currency: currencyName() };
      const venue = normalizeVenue(data.venue || baseVenue);
      const immediate = shouldImmediatePurchase(baseVenue, actor, getScenario(), query);
      const browseSnapshot = fromBrowse && state.browse
        ? { ...state.browse, error: "", reasons: [] }
        : null;
      state.venue = venue;
      state.pending = {
        input: query,
        playerText: playerText || query,
        venue,
        proposal,
        validation,
        immediate,
        fromBrowse: Boolean(fromBrowse),
        browse: browseSnapshot
      };
      state.error = "";
      state.reasons = [];
      state.retry = null;
      state.draft = "";
      state.stage = "preview";
      state.focusRequested = true;
      render();
      refreshTerminal();
    } catch (error) {
      if (mySession !== session || !overlay || error?.name === "AbortError") return;
      const message = "购买失败：" + (error?.message || "未知错误");
      if (fromBrowse && state.browse) showBrowseError(message);
      else showError(message, { type: "quote", query, playerText, item, fromBrowse: false });
    }
  }

  function backToBrowse() {
    if (state.confirming) return;
    const snapshot = state.pending?.browse;
    if (!snapshot) return;
    state.browse = { ...snapshot, error: "", reasons: [] };
    state.venue = snapshot.venue || null;
    state.pending = null;
    state.stage = "browse";
    state.error = "";
    state.reasons = [];
    state.retry = null;
    state.focusRequested = true;
    render();
  }

  async function confirmPurchase() {
    if (state.confirming || state.stage !== "preview" || !state.pending) return;
    if (safeCall(ctx, "isBusy", false)) {
      state.error = "当前正在处理行动，请稍候再下单。";
      state.reasons = [];
      render();
      notify(state.error, "error");
      return;
    }
    const pending = state.pending;
    const world = getWorld();
    const actor = getActor(world);
    if (!world || !actor) {
      state.error = "当前没有可用角色";
      state.reasons = [];
      render();
      notify(state.error, "error");
      return;
    }
    state.confirming = true;
    state.error = "";
    state.reasons = [];
    state.focusRequested = true;
    render();

    let result;
    try {
      ensureWallet(world, actor);
      const venue = normalizeVenue(pending.venue);
      const immediate = pending.immediate === true;
      result = createOrder({
        world,
        actor,
        venue,
        proposal: pending.proposal,
        now: world.time,
        fulfillment: immediate ? "immediate" : "delivery"
      });
      if (!result || result.ok !== true) {
        state.confirming = false;
        state.error = "无法下单：" + ((result?.reasons || ["订单创建失败"]).join("；"));
        state.reasons = [];
        state.focusRequested = true;
        render();
        notify(state.error, "error");
        return;
      }
      const order = result.order;
      const immediateOrder = immediate === true;
      try { createOrderItemInstances(world, order, { at: world.time }); } catch (_) {}
      if (immediateOrder) {
        try { transferOrderItemsToActor(world, order, actor, { at: world.time }); } catch (_) {}
      }
      storeVenue(world, venue, actor);
      if (immediateOrder) {
        try { syncInventoryInstances(world, actor, { at: world.time }); } catch (_) {}
        try { syncObjectProjections(world); } catch (_) {}
        try { syncWorldCharacterStates(world, { entities: world.entities || [] }); } catch (_) {}
      }
      const orderText = immediateOrder
        ? `已当场购买：${order.item} ×${order.quantity}，支付 ${order.total} ${order.currency}；物品已加入物品库。`
        : `订单已创建：${order.item} ×${order.quantity}，支付 ${order.total} ${order.currency}；预计 ${formatClock(order.etaAt)} 送达。物品尚未加入物品库。`;
      pushShopTranscript("player", pending.playerText || pending.input, {
        actionInput: "",
        label: "玩家"
      });
      pushShopTranscript("order", orderText, {
        actionInput: `${order.item} ×${order.quantity}`,
        label: immediateOrder ? "当场购买" : "下单",
        orderId: order.id,
        order,
        immediate: immediateOrder,
        paymentMethod: order.paymentMethod,
        paid: order.paid,
        creditAmount: order.creditAmount,
        currency: order.currency,
        venueName: venue.name || "商店",
        item: order.item,
        quantity: order.quantity,
        total: order.total,
        debtId: order.debtId || null
      });
      pushWorldLog(world, "order", orderText);
      const statusText = immediateOrder
        ? (order.paymentMethod === "credit" ? "已当场取餐并记账；物品已加入物品库。" : "已当场购买；物品已加入物品库。")
        : (order.paymentMethod === "credit"
          ? "订单已创建（赊账）。配送完成前不会加入物品库；到货后需要确认收货。"
          : "订单已创建。配送完成前不会加入物品库；到货后需要确认收货。");
      const saveLabel = immediateOrder ? "购买：" + order.item : "下单：" + order.item;
      // 成功：关闭弹层后存档/刷新 HUD/终端，确保概览与钱包立即反映本次交易。
      close();
      await persist(saveLabel);
      setUnread(true);
      refreshTerminal();
      rerender();
      notify(statusText, "ok");
    } catch (error) {
      if (!overlay) return;
      state.confirming = false;
      state.error = "下单失败：" + (error?.message || "未知错误");
      state.reasons = [];
      state.focusRequested = true;
      render();
      notify(state.error, "error");
    }
  }

  // ---------- 事件 ----------
  function onClick(event) {
    const target = event.target instanceof Element ? event.target : null;
    if (!target || !overlay) return;
    if (target.closest("[data-m-shop-close], [data-m-shop-cancel]")) {
      closeIfAllowed();
      return;
    }
    if (target.closest("[data-m-shop-confirm]")) {
      void confirmPurchase();
      return;
    }
    if (target.closest("[data-m-shop-back]")) {
      backToBrowse();
      return;
    }
    const itemButton = target.closest("[data-m-shop-buy-item]");
    if (itemButton) {
      if (state.confirming || state.stage !== "browse") return;
      const index = Number(itemButton.getAttribute("data-m-shop-buy-item"));
      const item = state.browse?.items?.[index];
      if (!item) return;
      const query = `购买 ${item.name} ×1`;
      state.draft = "";
      void runQuote({ query, playerText: query, item, fromBrowse: true, sessionToken: session });
      return;
    }
    if (target.closest("[data-m-shop-retry]")) {
      const retry = state.retry;
      if (!retry || state.confirming) return;
      if (retry.type === "browse") {
        void runBrowse({ query: retry.query, playerText: retry.playerText, sessionToken: session });
      } else {
        void runQuote({
          query: retry.query,
          playerText: retry.playerText,
          item: retry.item || null,
          fromBrowse: retry.fromBrowse === true && Boolean(state.browse),
          sessionToken: session
        });
      }
      return;
    }
  }

  function onSubmit(event) {
    const form = event.target instanceof Element ? event.target.closest("[data-m-shop-form]") : null;
    if (!form || !overlay) return;
    event.preventDefault();
    if (state.confirming) return;
    const input = form.querySelector("[data-m-shop-input]");
    const query = text(input?.value ?? state.draft);
    if (!query) {
      state.error = "先说说你想买什么、要多少、出价多少。";
      state.reasons = [];
      state.focusRequested = true;
      render();
      return;
    }
    state.draft = "";
    const fromBrowse = state.stage === "browse" && Boolean(state.browse);
    void runQuote({ query, playerText: query, item: null, fromBrowse, sessionToken: session });
  }

  function onInput(event) {
    const target = event.target;
    if (target instanceof HTMLElement && target.matches("[data-m-shop-input]")) {
      state.draft = target.value;
    }
  }

  function onKeydown(event) {
    if (!overlay) return;
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      closeIfAllowed();
      return;
    }
    if (event.key !== "Tab" || !card) return;
    const focusables = [...card.querySelectorAll(FOCUSABLE_SELECTOR)]
      .filter((element) => !element.hidden && element.getClientRects().length > 0);
    if (!focusables.length) return;
    const first = focusables[0];
    const last = focusables[focusables.length - 1];
    const active = document.activeElement;
    if (event.shiftKey) {
      if (active === first || !card.contains(active)) {
        event.preventDefault();
        focusElement(last);
      }
    } else if (active === last || !card.contains(active)) {
      event.preventDefault();
      focusElement(first);
    }
  }

  // ---------- 对外 ----------
  async function handleIntent({ judged, input, mode } = {}) {
    const intent = String(judged?.intent || "");
    if (!SHOP_INTENTS.includes(intent)) return false;
    if (String(mode || currentMode()) === "unlimited") return false;
    // 与桌面一致：因果冲突先走「承担反噬」确认，不在这里触发商店。
    const causality = judged?.causality && typeof judged.causality === "object" ? judged.causality : {};
    if (causality.violation === true || causality.assessment === "negative") return false;
    if (disposed) return false;

    const rawInput = text(input);
    const query = text(judged?.shopQuery) || rawInput || text(judged?.action?.label) || "看看商店";
    const playerText = rawInput || query;
    close();
    openOverlay();
    state.intent = intent;
    state.query = query;
    state.playerText = playerText;
    state.stage = "loading";
    state.loadingText = intent === "shop_buy" ? "正在向商店询价…" : "正在查看商店…";
    state.focusRequested = true;
    render();
    const mySession = session;
    // 立即打开带 loading 的弹层并返回 true；game.js 清除 busy/输入后，弹层继续异步完成询价/浏览。
    if (intent === "shop_buy") {
      void runQuote({ query, playerText, item: null, fromBrowse: false, sessionToken: mySession });
    } else {
      void runBrowse({ query, playerText, sessionToken: mySession });
    }
    return true;
  }

  function dispose() {
    if (disposed) return;
    close();
    disposed = true;
  }

  return {
    handleIntent,
    isOpen,
    close,
    dispose
  };
}

export default createShop;
