import { loadVisualCatalog, resolveItemVisual } from "./visual-assets.js";
import { avatarImageMarkup } from "./avatar-directory.js";
import { initSoundEffects, sfx } from "./sound-effects.js";
import { terminalFriendsStorageKey, clearLegacyTerminalLocalState } from "./terminal-storage.js";
import { buildDefaultFriendContacts } from "/packages/framework/src/terminal-friends.js";
import { ONLINE_SHOP_PRODUCTS, supplierGreeting } from "/packages/framework/src/terminal-shop.js";
initSoundEffects();
const terminalItemCatalog = await loadVisualCatalog().catch(() => ({ characters: [], packs: [], itemIcons: [] }));
const terminalItemImage = (name) => resolveItemVisual(terminalItemCatalog, name);
const terminalIdentity = (identity = {}) => {
  const found = characterDirectory.find((item) => (identity.id && item.id === identity.id) || (identity.name && item.name === identity.name)) || {};
  // 实时模式：优先合并父页面发来的完整角色资料（与舞台立绘同一套 traits），终端头像才不会与舞台性别/年龄不一致。
  const liveFound = (Array.isArray(terminalData?.characterSources) ? terminalData.characterSources : [])
    .find((item) => (identity.id && item.id === identity.id) || (identity.name && item.name === identity.name)) || {};
  return { ...found, ...liveFound, ...identity };
};
const terminalAvatar = (identity, opts = {}) => avatarImageMarkup(terminalItemCatalog, terminalIdentity(identity), opts);
const TERMINAL_ITEM_ALIASES = [];
const terminalItemNames = [...new Set([
  ...(terminalItemCatalog.itemIcons || []).map((item) => String(item.name || "").trim()),
  ...(terminalItemCatalog.packs || []).flatMap((pack) => (pack.assets || []).map((asset) => String(asset.entityName || asset.label || asset.name || "").trim())),
  ...TERMINAL_ITEM_ALIASES
])].filter(Boolean).sort((a, b) => b.length - a.length);
const terminalNoticeItem = (textValue) => {
  const text = String(textValue || "");
  const liveName = [...liveItems].map((item) => item.name).sort((a, b) => String(b).length - String(a).length).find((itemName) => text.includes(itemName));
  if (liveName) {
    const live = liveItems.find((item) => item.name === liveName);
    if (live?.image) return `<img class="notice-item-thumb" src="${esc(live.image)}" alt="">`;
  }
  const name = terminalItemNames.find((itemName) => text.includes(itemName));
  if (!name) return "";
  return `<img class="notice-item-thumb" src="${terminalItemImage(name).image}" alt="">`;
};
if (new URLSearchParams(location.search).get("embed") === "1") document.documentElement.classList.add("embed");
if (window.innerWidth <= 1000 && window.innerHeight <= 600) document.documentElement.classList.add("compact");
const $ = (id) => document.getElementById(id);
const esc = (value) => String(value ?? "").replace(/[&<>"]/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[char]));

const CATEGORY_ICON_ROOT = "/apps/web/assets/terminal-hud-v1/category_icons_512/";
const CATEGORIES = [
  { id: "all", label: "全部", icon: "" },
  { id: "food", label: "食物", icon: "category_food_v1_256.png" },
  { id: "document", label: "文件", icon: "category_document_v1_256.png" },
  { id: "medical", label: "医疗", icon: "category_medical_v1_256.png" },
  { id: "tool", label: "工具", icon: "category_tool_v1_256.png" },
  { id: "material", label: "材料", icon: "category_material_v1_256.png" },
  { id: "other", label: "其他", icon: "category_other_v1_256.png" }
];

const PRODUCTS = ONLINE_SHOP_PRODUCTS;
const terminalCurrency = () => terminalData?.currency || "通用币";
const terminalMode = () => terminalData?.mode || "strict";
const terminalModeLabel = () => terminalData?.modeLabel || (terminalMode() === "unlimited" ? "无限制状态机" : terminalMode() === "relaxed" ? "宽松状态机" : "严格状态机");

let CONTACTS = [];

const state = { view: "home", selectedProduct: "water", category: "all", demoOrders: [], activeContact: null, chatBusy: false, verifyCharacterId: null, verifyMessage: "", friendBusy: false, friendReview: null, supplier: { open: false, messages: [], history: [], quote: null, busy: false, error: "", requestId: 0, draft: "", lastPlayerText: "" } };
const EMOJIS = ["😀", "😅", "😂", "🙂", "😉", "🥺", "😳", "🤔", "😌", "😴", "😤", "😭", "👍", "👌", "🙏", "✨", "🎉", "🍜", "☕", "🛠️", "🐱", "❤️", "👀", "🫡"];
let liveFeed = [];
let liveItems = [];
let terminalClock = { clock: "--:--", minute: 0, checkedIn: false, timeLabel: "第 1 天", location: "" };
let terminalData = null;
let liveMode = false;
let characterDirectory = [];
let defaultFriends = [];
let friendSearch = "";
let DAILY_SCHEDULE = [];
const formatClock = (minutes) => {
  const total = Math.max(0, Math.floor(Number(minutes) || 0));
  return String(Math.floor(total / 60) % 24).padStart(2, "0") + ":" + String(total % 60).padStart(2, "0");
};
const formatCountdown = (from, to) => {
  const diff = Math.max(0, to - from);
  const hours = Math.floor(diff / 60);
  const minutes = diff % 60;
  return hours ? `${hours} 小时 ${minutes} 分` : `${minutes} 分钟`;
};
const nextSchedule = () => DAILY_SCHEDULE.find((entry) => entry.minute > terminalClock.minute) || DAILY_SCHEDULE[0] || null;
// v3：key 含场景身份（scenario.id + scenario.createdAt），重新生成/切换场景不再继承旧会话。
const friendStorageKey = () => terminalFriendsStorageKey({ actor: terminalData?.actor || {}, scenario: terminalData?.scenario || {} });
const friendSeededKey = () => friendStorageKey() + "|seeded";
const loadFriends = () => {
  if (!liveMode) return CONTACTS;
  try { return JSON.parse(localStorage.getItem(friendStorageKey()) || "[]"); } catch (_) { return []; }
};
const saveFriends = () => {
  if (!liveMode) return;
  try {
    localStorage.setItem(friendStorageKey(), JSON.stringify(CONTACTS));
    localStorage.setItem(friendSeededKey(), "1");
  } catch (_) {}
};
// 开局默认好友：从世界书高亲密度角色生成；已有会话/用户主动删空后不重复自动添加。
const seedDefaultFriends = () => {
  if (!liveMode || !Array.isArray(defaultFriends) || !defaultFriends.length) return false;
  let raw = null;
  let seeded = false;
  try { raw = localStorage.getItem(friendStorageKey()); seeded = localStorage.getItem(friendSeededKey()) === "1"; } catch (_) {}
  let existing = [];
  if (raw !== null) { try { existing = JSON.parse(raw) || []; } catch (_) { existing = []; } }
  if (existing.length > 0 || seeded) return false;
  CONTACTS = buildDefaultFriendContacts(defaultFriends, terminalData?.actor || {}, terminalClock.minute || 480);
  saveFriends();
  return CONTACTS.length > 0;
};
const EMOJI_RE = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u;
const livelyContact = (contact) => /活泼|开朗|元气|话多|热情|爱笑|跳脱|俏皮|嘴甜|外向|絮叨|呀|呢|啦|呗|哦|！|!/.test(`${contact?.persona || ""} ${contact?.name || ""}`);
const ensureEmoji = (textValue, contact) => {
  const raw = String(textValue || "").trim();
  if (!raw || EMOJI_RE.test(raw)) return raw;
  const pool = livelyContact(contact) ? ["✨", "😊", "🎉", "👍", "😂"] : ["🙂", "😊", "✨"];
  return `${raw} ${pool[Math.floor(Math.random() * pool.length)]}`;
};

function chatMessageId() {
  return "chat-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 8);
}

function postParent(payload) {
  try { window.parent?.postMessage(payload, "*"); } catch (_) {}
}

function notifyParentChat(contact, message) {
  if (!liveMode || !contact || !message) return;
  try {
    window.parent?.postMessage({
      type: "vm-terminal-chat",
      actor: terminalData?.actor || null,
      contact: {
        id: contact.id || "",
        name: contact.name || "",
        status: contact.status || "",
        persona: contact.persona || ""
      },
      message: {
        id: message.id || "",
        from: message.from || "",
        text: message.text || "",
        time: message.time || "",
        at: Number.isFinite(Number(message.at)) ? Number(message.at) : undefined,
        read: message.read !== false
      }
    }, "*");
  } catch (_) {}
}

function syncWorldChat(messages) {
  if (!Array.isArray(messages) || !messages.length) return;
  const currentActorId = String(terminalData?.actor?.id || "");
  for (const payload of messages) {
    if (!payload || !payload.text) continue;
    const contactId = String(payload.contactId || "").trim();
    const contactName = String(payload.contactName || "").trim();
    if (!contactName && !contactId) continue;
    let contact = CONTACTS.find((item) => contactId && item.id === contactId) || CONTACTS.find((item) => item.name === contactName);
    if (!contact) {
      contact = {
        id: contactId || contactName,
        name: contactName || contactId,
        status: payload.contactStatus || "消息在线",
        persona: payload.contactPersona || "",
        avatar: (contactName || contactId || "?").slice(0, 1),
        avatarClass: "a1",
        messages: [],
        unread: false,
        readOnly: false,
        noReply: false
      };
      CONTACTS.push(contact);
    }
    contact.status = contact.status || payload.contactStatus || "消息在线";
    if (!contact.persona && payload.contactPersona) contact.persona = payload.contactPersona;
    if (!Array.isArray(contact.messages)) contact.messages = [];
    const id = String(payload.messageId || payload.eventId || "").trim();
    if (id && contact.messages.some((message) => message.id === id)) continue;
    const incoming = payload.from !== "me";
    contact.messages.push({
      id,
      from: incoming ? "them" : "me",
      text: String(payload.text || ""),
      time: payload.time || "",
      at: Number.isFinite(Number(payload.at)) ? Number(payload.at) : undefined,
      read: payload.read !== false
    });
    if (incoming && state.activeContact !== contact.id) contact.unread = true;
  }
  for (const contact of CONTACTS) {
    if (!Array.isArray(contact.messages) || !contact.messages.length) continue;
    if (contact.messages.every((message) => Number.isFinite(Number(message.at)))) {
      contact.messages.sort((a, b) => Number(a.at) - Number(b.at));
    }
  }
  saveFriends();
}
const normalizeSearch = (value) => String(value || "").toLowerCase().replace(/\s+/g, "");
const fuzzyText = (text, query) => {
  const haystack = normalizeSearch(text);
  const needle = normalizeSearch(query);
  if (!needle) return false;
  if (haystack.includes(needle)) return true;
  let index = 0;
  for (const char of haystack) {
    if (char === needle[index]) index += 1;
    if (index === needle.length) return true;
  }
  return false;
};
const searchCharacters = (query) => {
  if (!normalizeSearch(query)) return [];
  const currentName = terminalData?.actor?.name || "";
  const friendIds = new Set(CONTACTS.map((contact) => contact.id));
  return characterDirectory
    .filter((character) => character.name !== currentName && !friendIds.has(character.id))
    .filter((character) => [character.name, ...(character.aliases || []), character.description || "", character.role || ""].some((field) => fuzzyText(field, query)))
    .slice(0, 8);
};
const loadCharacterDirectory = async () => {
  try {
    const response = await fetch("/api/strict/bootstrap", { cache: "no-store" });
    const data = await response.json();
    if (Array.isArray(data.defaultFriends)) defaultFriends = data.defaultFriends;
    characterDirectory = (Array.isArray(data.entities) ? data.entities : []).filter((entity) => entity?.kind === "character").map((entity) => ({
      id: entity.id,
      name: entity.name,
      aliases: Array.isArray(entity.aliases) ? entity.aliases : [],
      description: entity.description || entity.role || "",
      appearance: entity.appearance || "",
      role: entity.role || "",
      age: entity.age || "",
      visualAge: entity.visualAge || "",
      gender: entity.gender || "",
      tags: Array.isArray(entity.tags) ? entity.tags : []
    }));
    seedDefaultFriends();
    if (state.view === "messages") render();
  } catch (_) {}
};


let toastTimer = 0;
function showToast(text) {
  const toast = $("terminalToast");
  toast.textContent = text;
  toast.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.remove("show"), 2300);
}

function head(kicker, title, subtitle, time = terminalClock.clock) {
  return `<div class="view-head">
    <div><div class="view-kicker">${esc(kicker)}</div><h1>${esc(title)}</h1><p>${esc(subtitle)}</p></div>
    <div class="view-time"><b>${esc(time)}</b>${esc(terminalClock.timeLabel || "第 1 天")}</div>
  </div>`;
}

function syncTerminalClock() {
  const titleStatus = document.querySelector(".terminal-title-status");
  if (titleStatus) titleStatus.textContent = [terminalClock.timeLabel || "第 1 天", terminalClock.location || ""].filter(Boolean).join(" · ");
}

function homeView() {
  const unread = CONTACTS.filter((contact) => contact.unread).length;
  const actorName = terminalData?.actor?.name || "";
  const next = nextSchedule();
  return `${head("TERMINAL / HOME", actorName ? `终端已连接，${actorName}` : "终端已连接", "标准终端 · 当前链路", terminalClock.clock)}
    <div class="home-grid">
      <button type="button" class="card home-card primary" data-goto="schedule">
        <div class="card-label">下一节点</div>
        <div class="card-value">${esc(next ? next.time : "—")}</div>
        <div class="card-note">${next ? `${esc(next.title)} · ${esc(next.minute > terminalClock.minute ? formatCountdown(terminalClock.minute, next.minute) : "明日")}` : "暂无日程数据"}</div>
      </button>
      <button type="button" class="card home-card" data-goto="messages">
        <div class="card-label">未读消息</div>
        <div class="card-value">${unread}</div>
        <div class="card-note">${unread ? "有新的终端消息" : "暂无未读消息"}</div>
      </button>
      <button type="button" class="card home-card" data-goto="orders">
        <div class="card-label">补给单</div>
        <div class="card-value">${terminalData ? (terminalData.orders || []).length : 1}</div>
        <div class="card-note">${terminalData ? ((terminalData.orders || [])[0]?.item || "暂无补给单") : "罐头 · 配送中"}</div>
      </button>
      <button type="button" class="card home-card" data-goto="device">
        <div class="card-label">终端状态</div>
        <div class="card-value">${terminalData?.actor?.location ? "在线" : "正常"}</div>
        <div class="card-note">${terminalData?.actor ? esc(`${terminalData.actor.location || ""} · ${terminalData.actor.name || ""}`) : "电量 82% · 信号良好 · ID 卡已连接"}</div>
      </button>
    </div>
`;
}

function lastMessage(contact) {
  const last = contact.messages[contact.messages.length - 1];
  if (!last) return "暂无消息";
  return last.from === "me" ? `我：${last.text}` : last.text;
}

function chatView(contact) {
  return `<div class="chat-view">
    <div class="chat-head">
      <button type="button" class="chat-back" data-chat-back aria-label="返回消息列表">‹</button>
      ${terminalAvatar({ id: contact.characterId || contact.id, name: contact.name }, { className: "avatar chat-avatar" })}
      <div class="chat-contact"><b>${esc(contact.name)}</b><span>${esc(contact.status)}</span></div>
      <button type="button" class="friend-delete chat-delete" data-delete-friend="${esc(contact.id)}" title="删除好友">删除好友</button>
      <span class="chat-kicker">TERMINAL / COMMS</span>
    </div>
    <div class="chat-thread" id="chatThread">
      <div class="chat-day">${esc(terminalClock.timeLabel || "第 1 天 · 07:32")}</div>
      ${contact.messages.length ? "" : `<p class="chat-empty">还没有聊天记录，发一条消息开始对话。</p>`}
      ${contact.messages.map((message) => `<div class="chat-row ${message.from === "me" ? "me" : "them"}">
        <div class="chat-bubble">${esc(message.text)}</div>
        <div class="chat-meta"><time>${esc(message.time || "")}</time>${message.from === "me" ? `<span class="chat-read-state ${message.read === false ? "unread" : "read"}">${message.read === false ? "对方未读" : "对方已读"}</span>` : ""}</div>
      </div>`).join("")}
      ${state.chatBusy ? `<div class="chat-typing">${esc(contact.name)} 正在输入…</div>` : ""}
      ${contact.noReply ? `<div class="chat-read-receipt">已读 · 暂时没有回复</div>` : ""}
    </div>
    ${contact.readOnly
      ? `<div class="chat-readonly">系统消息只读，不能回复。</div>`
      : `<form class="chat-composer" data-chat-form>
          <button type="button" class="emoji-toggle" data-emoji-toggle aria-label="表情">☺</button>
          <input id="chatInput" type="text" autocomplete="off" maxlength="600" placeholder="输入消息，回车发送…" ${state.chatBusy ? "disabled" : ""} />
          <button class="hud-button" type="submit" ${state.chatBusy ? "disabled" : ""}>发送</button>
          <div class="emoji-picker" data-emoji-picker hidden>${EMOJIS.map((emoji) => `<button type="button" data-emoji="${emoji}">${emoji}</button>`).join("")}</div>
        </form>`}
  </div>`;
}

function messagesView() {
  const active = CONTACTS.find((contact) => contact.id === state.activeContact);
  if (active) return chatView(active);
  const unread = CONTACTS.filter((contact) => contact.unread).length;
  const results = searchCharacters(friendSearch);
  const friendRows = CONTACTS.length
    ? CONTACTS.map((contact) => `<div class="message-row-wrap">
        <button type="button" class="card message-row ${contact.unread ? "unread" : ""}" data-contact="${contact.id}">
          ${terminalAvatar({ id: contact.characterId || contact.id, name: contact.name })}
          <span class="message-main">
            <span class="message-top"><b>${esc(contact.name)}</b><time>${esc(contact.messages[contact.messages.length - 1]?.time || "")}</time></span>
            <p>${esc(lastMessage(contact))}</p>
          </span>
        </button>
        <button type="button" class="friend-delete" data-delete-friend="${esc(contact.id)}" title="删除好友 ${esc(contact.name)}" aria-label="删除好友 ${esc(contact.name)}">删除</button>
      </div>`).join("")
    : `<p class="terminal-empty-state">还没有好友。可在上方「添加好友」搜索角色名或关键词，发送申请后即可聊天。</p>`;
  return `${head("TERMINAL / MESSAGES", "消息", unread ? `${unread} 条未读消息 · 终端叙事频道` : "终端叙事频道", terminalClock.clock)}
    <div class="friend-add-panel">
      <div class="section-title add-friend-title"><span>添加好友</span><em>搜索角色并发送申请</em></div>
      <div class="friend-search">
        <input id="friendSearchInput" type="search" autocomplete="off" placeholder="搜索角色名、别名或关键词，添加好友…" value="${esc(friendSearch)}">
        <button type="button" class="hud-button" data-friend-search>添加好友</button>
      </div>
      ${friendSearch ? `<div class="friend-results">${results.length ? results.map((character) => `<div class="card friend-result">
        ${terminalAvatar({ id: character.id, name: character.name })}
        <span class="message-main"><span class="message-top"><b>${esc(character.name)}</b></span><p>${esc(character.description || "可添加为好友")}</p></span>
        ${state.verifyCharacterId === character.id
          ? `<div class="friend-verify"><input id="friendVerifyInput" data-verify-input type="text" maxlength="300" placeholder="填写验证消息…" value="${esc(state.verifyMessage)}"><div class="friend-verify-actions"><button type="button" class="friend-add" data-send-friend="${esc(character.id)}" ${state.friendBusy ? "disabled" : ""}>${state.friendBusy ? "对方审核中…" : "发送申请"}</button><button type="button" class="friend-cancel" data-cancel-friend>取消</button></div>${state.friendReview?.id === character.id ? `<p class="friend-review ${state.friendReview.approved ? "ok" : "denied"}">${esc(state.friendReview.reply)}</p>` : ""}</div>`
          : `<button type="button" class="friend-add" data-add-friend="${esc(character.id)}">添加</button>`}
      </div>`).join("") : `<p class="terminal-empty-state">没有找到匹配的角色。</p>`}</div>` : ""}
    </div>
    <div class="section-title friend-list-title"><span>好友列表</span><em>${CONTACTS.length}</em></div>
    <div class="message-list">${friendRows}</div>`;
}

function scheduleView() {
  const minute = terminalClock.minute;
  const next = nextSchedule();
  return `${head("TERMINAL / SCHEDULE", "时间表", `${terminalClock.timeLabel || "第 1 天"} · 当前时间 ${terminalClock.clock}`, terminalClock.clock)}
    <div class="schedule-list">
      ${DAILY_SCHEDULE.length ? DAILY_SCHEDULE.map((entry) => {
        const passed = minute > entry.minute;
        const isNext = entry === next && !passed;
        const isCheckinMiss = Boolean(entry.obligation && !terminalClock.checkedIn && minute >= 480);
        return `<div class="card schedule-row ${passed ? "past" : ""}">
          <div class="schedule-time">${esc(entry.time)}</div>
          <div class="schedule-main"><b>${esc(entry.title)}</b><span>${esc(entry.note)}</span></div>
          <div class="schedule-tail">${passed ? `<strong>${isCheckinMiss ? "未完成" : "已过"}</strong>${isCheckinMiss ? "义务" : "已发生"}` : isNext ? `<strong>${esc(formatCountdown(minute, entry.minute))}</strong>下一项` : `<span>${esc(formatCountdown(minute, entry.minute))}</span>`}</div>
        </div>`;
      }).join("") : `<p class="terminal-empty-state">没有日程数据。日程由当前实例的前置处理内容提供。</p>`}
    </div>`;
}

function ordersView() {
  if (terminalData) {
    const orders = Array.isArray(terminalData.orders) ? terminalData.orders : [];
    const currency = terminalCurrency();
    if (!orders.length) return `${head("TERMINAL / SUPPLY", "补给单", "当前没有配送中的补给", terminalClock.clock)}<p class="terminal-empty-state">当前没有补给单。去「交易」看看线上商店，或联系供货商找想要的东西。</p>`;
    const active = orders.filter((order) => order.status !== "confirmed").length;
    return `${head("TERMINAL / SUPPLY", "补给单", active ? `${active} 个进行中的订单` : "全部订单已确认收货", terminalClock.clock)}
      <div class="order-grid">${orders.slice().reverse().map((order) => {
        const status = order.status === "confirmed" ? "已确认" : order.status === "delivered" ? "已送达" : "配送中";
        const badge = order.status === "confirmed" ? "green" : order.status === "delivered" ? "green" : "orange";
        return `<div class="card order-card">
        <div class="order-head"><span>${esc(order.id || "订单")}</span><span class="badge ${badge}">${status}</span></div>
        <div class="order-item"><img class="order-thumb" src="${terminalItemImage(order.item || "").image}" alt=""><div><div class="order-title">${esc(order.item || "未知物品")} ×${esc(order.quantity || 1)}</div><p class="order-desc">${esc(order.shopName || "终端补给")} · ${order.status === "confirmed" ? "已加入物品库" : order.status === "delivered" ? `已送达至 ${esc(order.deliveryLocation || "当前地点")}，确认收货后进入背包` : `配送中，预计 ${esc(formatClock(order.etaAt))} 送达（跟随你到时的位置）`}</p></div></div>
        <div class="order-foot"><span>${esc(order.paymentMethod === "credit" ? "赊账" : "线上支付")}</span><span class="order-price">${esc(order.total ?? order.paid ?? 0)} ${esc(order.currency || currency)}</span></div>
        ${order.status === "delivered" ? `<div class="order-actions"><button type="button" class="hud-button" data-order-confirm="${esc(order.id)}">确认收货</button></div>` : ""}
      </div>`;
      }).join("")}</div>`;
  }
  const demoOrders = Array.isArray(state.demoOrders) ? state.demoOrders : [];
  const demoHtml = demoOrders.map((order) => `<div class="card order-card is-demo">
      <div class="order-head"><span>${esc(order.id || "DEMO")}</span><span class="badge orange">演示订单 · 配送中</span></div>
      <div class="order-item"><img class="order-thumb" src="${terminalItemImage(order.item || "").image}" alt=""><div><div class="order-title">${esc(order.item || "物品")} ×${esc(order.quantity || 1)}</div><p class="order-desc">${esc(order.shopName || "终端线上商店")} · 演示模式下单成功；进入游戏后由真实订单系统配送</p></div></div>
      <div class="order-foot"><span>线上支付</span><span class="order-price">${esc(order.total ?? 0)} ${esc(order.currency || terminalCurrency())}</span></div>
    </div>`).join("");
  return `${head("TERMINAL / SUPPLY", "补给单", demoOrders.length ? `已加入 ${demoOrders.length} 个演示订单` : "1 个配送中 · 1 个已送达", terminalClock.clock)}
    <div class="order-grid">
      ${demoHtml}
      <div class="card order-card">
        <div class="order-head"><span>ED-102</span><span class="badge orange">配送中</span></div>
        <div class="order-item"><img class="order-thumb" src="${terminalItemImage("罐头").image}" alt=""><div><div class="order-title">罐头 ×1</div><p class="order-desc">配送中 · 预计 08:05 送达。到达后需要确认收货。</p></div></div>
        <div class="order-foot"><span>终端补给</span><span class="order-price">12 ${esc(terminalCurrency())}</span></div>
      </div>
      <div class="card order-card">
        <div class="order-head"><span>ED-098</span><span class="badge green">已送达</span></div>
        <div class="order-item"><img class="order-thumb" src="${terminalItemImage("急救包").image}" alt=""><div><div class="order-title">急救包 ×1</div><p class="order-desc">已送达，等待确认。确认后物品会进入背包。</p></div></div>
        <div class="order-foot"><span>配送完成</span><span class="order-price">42 ${esc(terminalCurrency())}</span></div>
      </div>
    </div>`;
}

function supplierModeNote() {
  const mode = terminalMode();
  if (mode === "unlimited") return "自由状态机：以你的出价为准；供货商报价仅作形式参考。";
  if (mode === "relaxed") return "宽松状态机：价格可以慢慢谈，按双方拉扯后的价格成交。";
  return "严格状态机：由 AI 判断自定义物品的价值与数量，按估价成交。";
}

function supplierBubbleHtml(message, { activeQuote = false } = {}) {
  const role = message.role === "player" ? "player" : "supplier";
  const quote = message.quote && message.quote.available !== false ? message.quote : null;
  const currency = terminalCurrency();
  const quoteHtml = quote ? `<div class="supplier-quote-card" data-supplier-quote>
      <div class="supplier-quote-head"><span>${esc(quote.item || "物品")} ×${esc(quote.quantity || 1)}</span><b>${esc(quote.total)} ${esc(quote.currency || currency)}</b></div>
      <div class="supplier-quote-meta">单价 ${esc(quote.unitPrice)} ${esc(quote.currency || currency)} · ${quote.referenceOnly ? `参考价 ${esc(quote.referencePrice)} ${esc(quote.currency || currency)}（仅作形式参考）` : quote.accepted ? `参考价 ${esc(quote.referencePrice)} ${esc(quote.currency || currency)}` : `反报价 · 参考价 ${esc(quote.referencePrice)} ${esc(quote.currency || currency)}`}</div>
      <span class="supplier-quote-state">${quote.referenceOnly ? "按你的出价成交" : quote.accepted ? "可成交" : "这是供货商的反报价；可以接受，也可以继续还价"}</span>
      ${activeQuote ? `<button type="button" class="hud-button" data-supplier-accept ${state.supplier.busy ? "disabled" : ""}>接受报价并下单（${esc(quote.total)} ${esc(quote.currency || currency)}）</button>` : ""}
    </div>` : "";
  return `<div class="supplier-msg ${role}">
    <small>${role === "player" ? "你" : "线上供货商"}</small>
    ${message.text ? `<div class="supplier-bubble">${esc(message.text)}</div>` : ""}
    ${quoteHtml}
  </div>`;
}

function supplierModalHtml() {
  const s = state.supplier;
  const messages = Array.isArray(s.messages) ? s.messages : [];
  let lastQuoteIndex = -1;
  messages.forEach((message, index) => { if (message?.quote && message.quote.available !== false) lastQuoteIndex = index; });
  return `<div class="supplier-modal-head">
      <div class="supplier-identity"><span class="supplier-avatar" aria-hidden="true">供</span><div><b>联系供货商</b><small>线上供货商 · 在线 · ${esc(terminalModeLabel())} · 货币 ${esc(terminalCurrency())}</small></div></div>
      <button type="button" class="terminal-modal-close" data-supplier-close aria-label="关闭" title="关闭">×</button>
    </div>
    <p class="supplier-mode-note">${esc(supplierModeNote())}</p>
    <div class="supplier-chat" id="supplierChat" data-supplier-chat>
      ${messages.length ? messages.map((message, index) => supplierBubbleHtml(message, { activeQuote: index === lastQuoteIndex })).join("") : `<p class="supplier-empty">接通中…</p>`}
      ${s.busy ? `<div class="supplier-msg supplier supplier-typing"><small>线上供货商</small><div class="supplier-bubble">正在翻库房 / 算价…</div></div>` : ""}
    </div>
    ${s.error ? `<p class="supplier-error">${esc(s.error)}</p>` : ""}
    <div class="supplier-composer">
      <input id="supplierMessage" type="text" maxlength="240" autocomplete="off" placeholder="${terminalMode() === "free" ? "比如：两杯热可可，7 LMD 一杯，能出吗？" : "比如：想要两杯热可可，10 LMD 一杯能出吗？"}" value="${esc(s.draft)}" ${s.busy ? "disabled" : ""}>
      <button type="button" class="hud-button" data-supplier-send ${s.busy ? "disabled" : ""}>${s.busy ? "等回复…" : "发送"}</button>
    </div>
    <div class="supplier-composer-hint">直接说想找什么、要多少、出价多少；供货商在线回复，可反复还价。${terminalMode() === "unlimited" ? "自由状态机下你开价即成交，参考价仅作形式参考。" : terminalMode() === "relaxed" ? "宽松状态机下按双方拉扯后的价格成交。" : "严格状态机下按 AI 估价成交，不议价。"}</div>`;
}

function closeSupplierModal() {
  state.supplier.open = false;
  state.supplier.busy = false;
  state.supplier.error = "";
  state.supplier.messages = [];
  state.supplier.history = [];
  state.supplier.quote = null;
  state.supplier.draft = "";
  state.supplier.lastPlayerText = "";
  renderSupplierModal();
}

function openSupplierModal() {
  if (!terminalData) {
    showToast("演示模式不支持下单；进入游戏后可在线上商店联系供货商。");
    return;
  }
  closeProductModal();
  const s = state.supplier;
  if (!s.messages.length) {
    s.messages = [{ role: "supplier", text: supplierGreeting({ mode: terminalMode(), currency: terminalCurrency(), actorName: terminalData?.actor?.name || "" }), greeting: true }];
    s.history = [];
    s.quote = null;
    s.error = "";
  }
  s.open = true;
  s.busy = false;
  s.draft = "";
  renderSupplierModal();
}

function scrollSupplierChat() {
  const chat = $("supplierChat");
  if (chat) chat.scrollTop = chat.scrollHeight;
}

function renderSupplierModal() {
  const modal = $("supplierModal");
  const body = $("supplierModalBody");
  if (!modal || !body) return;
  const open = Boolean(state.supplier.open);
  modal.hidden = !open;
  if (!open) { body.innerHTML = ""; return; }
  body.innerHTML = supplierModalHtml();
  const closeButton = body.querySelector("[data-supplier-close]");
  closeButton?.addEventListener("click", closeSupplierModal);
  const input = body.querySelector("#supplierMessage");
  input?.addEventListener("input", (event) => { state.supplier.draft = event.target.value; });
  input?.addEventListener("keydown", (event) => { if (event.key === "Enter" && !event.shiftKey) { event.preventDefault(); sendSupplierMessage(); } });
  body.querySelector("[data-supplier-send]")?.addEventListener("click", sendSupplierMessage);
  body.querySelectorAll("[data-supplier-accept]").forEach((button) => {
    button.addEventListener("click", acceptSupplierQuote);
  });
  requestAnimationFrame(() => {
    scrollSupplierChat();
    if (input && !state.supplier.busy) {
      input.focus();
      try { input.setSelectionRange(input.value.length, input.value.length); } catch (_) {}
    }
  });
}

function sendSupplierMessage() {
  if (!terminalData) { showToast("演示模式不支持联系供货商；进入游戏后可用。"); return; }
  if (state.supplier.busy) return;
  const input = $("supplierMessage");
  const message = String(input?.value ?? state.supplier.draft ?? "").trim();
  if (!message) {
    showToast("先说你想找什么、要多少、出价多少。");
    input?.focus();
    return;
  }
  state.supplier.draft = "";
  state.supplier.lastPlayerText = message;
  state.supplier.messages.push({ role: "player", text: message });
  state.supplier.busy = true;
  state.supplier.error = "";
  state.supplier.quote = null;
  state.supplier.requestId += 1;
  renderSupplierModal();
  postParent({ type: "vm-terminal-supplier-offer", requestId: state.supplier.requestId, message, history: state.supplier.history });
}

function acceptSupplierQuote() {
  const quote = state.supplier.quote;
  if (!quote || quote.available === false || state.supplier.busy) return;
  if (!terminalData) { showToast("演示模式不支持下单；进入游戏后可用。"); return; }
  state.supplier.busy = true;
  state.supplier.error = "";
  renderSupplierModal();
  postParent({
    type: "vm-terminal-supplier-accept",
    item: quote.item, quantity: quote.quantity, unitPrice: quote.unitPrice, total: quote.total,
    currency: quote.currency || terminalCurrency(), mode: quote.mode || terminalMode(), reply: quote.reply || "",
    playerMessage: state.supplier.lastPlayerText || "", history: state.supplier.history
  });
}

function shopView() {
  const live = Boolean(terminalData);
  const catalog = Array.isArray(terminalData?.onlineShop) && terminalData.onlineShop.length ? terminalData.onlineShop : PRODUCTS;
  const visible = catalog.filter((item) => state.category === "all" || item.category === state.category);
  const selected = visible.find((item) => item.id === state.selectedProduct) || visible[0] || catalog[0] || PRODUCTS[0];
  const currency = terminalCurrency();
  const venues = live && Array.isArray(terminalData.venues) ? terminalData.venues : [];
  return `${head("TERMINAL / TRADE", "交易", live ? "终端线上商店 · 下单后配送到当前地点" : "终端交易目录 · 终端配送", terminalClock.clock)}
    <div class="shop-online-banner"><span>线上商店</span><small>下单后约 20 分钟送达，配送时跟随你的当前位置；到货后请在「补给单」确认收货。${live ? `当前余额 ${esc(terminalData?.actor?.wallet ?? 0)} ${esc(currency)}` : ""}</small></div>
    <div class="shop-filters" aria-label="商品类别">
      ${CATEGORIES.map((category) => `<button type="button" class="category-chip ${category.id === state.category ? "active" : ""}" data-category="${category.id}">
        ${category.icon ? `<img src="${CATEGORY_ICON_ROOT}${category.icon}" alt="" draggable="false" />` : `<span class="category-all-dot"></span>`}
        <span>${category.label}</span>
      </button>`).join("")}
    </div>
    <div class="shop-layout">
      <div class="product-grid">
        ${visible.map((item) => `<button type="button" class="product-card ${item.id === selected.id ? "selected" : ""}${item.generic ? " is-generic" : ""}" data-product="${item.id}" data-generic="${item.generic ? "true" : "false"}">
          <span class="product-thumb"><img src="${esc(item.sprite || terminalItemImage(item.name).image)}" alt="" draggable="false" /></span>
          <span class="product-info"><b>${esc(item.name)}${item.generic ? `<em class="product-generic-mark">通用</em>` : ""}</b><small>${esc(item.summary)}</small><span class="product-price">${item.price} ${esc(currency)}</span></span>
        </button>`).join("")}
      </div>
      <aside class="card shop-detail">
        <div class="shop-detail-art${selected.generic ? " is-generic" : ""}"><img src="${esc(selected.sprite || terminalItemImage(selected.name).image)}" alt="" draggable="false" /></div>
        <div class="detail-category"><span>${esc(CATEGORIES.find((c) => c.id === selected.category)?.label || "其他")}</span></div>
        <h2>${esc(selected.name)}</h2>
        <p>${esc(selected.description)}</p>
        <div class="detail-price">${selected.price} ${esc(currency)}</div>
        <button type="button" class="hud-button" data-action="buy">${live ? "下单并配送" : "加入补给单"}</button>
        <button type="button" class="hud-button secondary" data-supplier-open>联系供货商</button>
      </aside>
    </div>
    <div class="supplier-entry-card">
      <div><b>没找到想买的东西？试试联系供货商</b><small>不用在货架上硬找。直接跟供货商说想找什么、要多少、出价多少——可以问价、可以还价，谈妥后同样下单配送到你当前的位置。</small></div>
      <button type="button" class="hud-button secondary" data-supplier-open>联系供货商</button>
    </div>
    ${venues.length ? `<div class="section-title"><span>已连接交易节点</span><em>${venues.length}</em></div><div class="shop-venue-list">${venues.map((venue) => `<div class="card schedule-row"><div class="schedule-main"><b>${esc(venue.name || "交易节点")}</b><span>${esc(venue.location || venue.profile?.type || "终端交易")}</span></div></div>`).join("")}</div>` : ""}`;
}

function deviceView() {
  if (terminalData) {
    const actor = terminalData.actor || {};
    const inventory = Object.entries(actor.inventory || {}).filter(([, count]) => Number(count) > 0);
    const descriptors = Object.entries(actor.descriptors || {});
    return `${head("TERMINAL / DEVICE", "终端", `${esc(actor.name || "角色")} · ${esc(actor.location || "当前位置")}`, terminalClock.clock)}
      <div class="device-grid">
        <div class="card device-card"><div class="card-label">当前角色</div><div class="device-value">${esc(actor.name || "未知")}</div><div class="device-note">${esc(actor.location || "位置未知")}</div></div>
        <div class="card device-card"><div class="card-label">钱包</div><div class="device-value">${esc(actor.wallet ?? 0)}</div><div class="device-note">${esc(terminalCurrency())}</div></div>
        <div class="card device-card"><div class="card-label">状态</div><div class="device-value">${esc(descriptors.map(([, value]) => value).filter(Boolean).slice(0, 2).join(" / ") || "正常")}</div><div class="device-note">${esc((actor.conditions || []).join("、") || "无特殊状态")}</div></div>
        <div class="card device-card"><div class="card-label">背包</div><div class="device-value">${inventory.length}</div><div class="device-note">类随身物品</div></div>
      </div>
      <div class="section-title"><span>随身物品</span><em>在线</em></div>
      <div class="card device-list">${inventory.length ? inventory.map(([name, count]) => `<div class="device-row"><b>${esc(name)}</b><span>×${esc(count)}</span></div>`).join("") : `<div class="device-row"><b>背包为空</b><span>—</span></div>`}</div>`;
  }
  return `${head("终端 / 设备", "终端", "MON-1 · 链路正常", terminalClock.clock)}
    <div class="device-grid">
      <div class="card device-card"><div class="card-label">终端型号</div><div class="device-value">MON-1</div><div class="device-note">标准终端 · 已连接</div></div>
      <div class="card device-card"><div class="card-label">电量</div><div class="device-value">82%</div><div class="progress"><i></i></div></div>
      <div class="card device-card"><div class="card-label">信号</div><div class="device-value">良好</div><div class="progress signal"><i></i></div></div>
      <div class="card device-card"><div class="card-label">身份与权限</div><div class="device-value">正常</div><div class="device-note">ID 卡已连接</div></div>
    </div>
    <div class="section-title"><span>连接终端</span><em>在线</em></div>
    <div class="card device-list">
      <div class="device-row"><b>ID 卡</b><span>已连接 · 门禁权限正常</span></div>
      <div class="device-row"><b>标准终端</b><span>当前终端 · 电量 82%</span></div>
      <div class="device-row"><b>外部存储</b><span>未连接</span></div>
      <div class="device-row"><b>网络</b><span>终端网络 · 信号良好</span></div>
    </div>`;
}

const VIEWS = { home: homeView, messages: messagesView, schedule: scheduleView, orders: ordersView, shop: shopView, device: deviceView };

function render() {
  const content = $("terminalContent");
  content.dataset.view = state.view;
  content.innerHTML = (VIEWS[state.view] || homeView)();
  content.scrollTop = 0;
  $("terminalTabs").querySelectorAll("[data-view]").forEach((tab) => {
    tab.classList.toggle("active", tab.dataset.view === state.view);
  });
  content.querySelectorAll("[data-goto]").forEach((button) => {
    button.addEventListener("click", () => setView(button.dataset.goto));
  });
  const shopCatalog = () => (Array.isArray(terminalData?.onlineShop) && terminalData.onlineShop.length ? terminalData.onlineShop : PRODUCTS);
  content.querySelectorAll("[data-product]").forEach((button) => {
    button.addEventListener("click", () => {
      const product = shopCatalog().find((item) => item.id === button.dataset.product);
      if (document.documentElement.classList.contains("compact")) {
        openProductModal(product);
        return;
      }
      state.selectedProduct = button.dataset.product;
      render();
    });
  });
  content.querySelectorAll("[data-category]").forEach((button) => {
    button.addEventListener("click", () => {
      state.category = button.dataset.category;
      const visible = shopCatalog().filter((item) => state.category === "all" || item.category === state.category);
      if (!visible.some((item) => item.id === state.selectedProduct)) state.selectedProduct = visible[0]?.id || "water";
      render();
    });
  });
  content.querySelectorAll("[data-action]").forEach((button) => {
    button.addEventListener("click", () => {
      if (button.dataset.action === "buy") {
        const embedded = Boolean(window.parent && window.parent !== window);
        if (terminalData || embedded) {
          // 真实游戏（或 iframe 尚未收到 feed 的短暂时段）统一走运行时下单；订单会经 feed 回到补给单。
          postParent({ type: "vm-terminal-shop-buy", productId: state.selectedProduct, quantity: 1 });
          showToast("正在向线上商店下单…");
        } else {
          // 独立终端 Demo：本地生成演示订单，切到「补给单」即可看到，不再只是 toast。
          const catalog = Array.isArray(PRODUCTS) ? PRODUCTS : [];
          const product = catalog.find((item) => item.id === state.selectedProduct) || catalog[0];
          if (product) {
            state.demoOrders = [...(Array.isArray(state.demoOrders) ? state.demoOrders : []), {
              id: `DEMO-${String((state.demoOrders?.length || 0) + 1).padStart(3, "0")}`,
              item: product.name, quantity: 1, total: product.price, currency: terminalCurrency(),
              shopName: "终端线上商店（演示）", status: "ordered", deliveryLocation: "演示模式"
            }];
            showToast(`已加入补给单：${product.name} ×1；去「补给单」查看。`);
            render();
          }
        }
      } else if (button.dataset.action === "message") {
        const contact = CONTACTS.find((item) => item.unread) || CONTACTS[0];
        if (contact) {
          contact.unread = false;
          state.view = "messages";
          state.activeContact = contact.id;
          render();
        }
      }
    });
  });
  // 联系供货商：独立弹出面板（对话式询价/还价）；不再内嵌在商店页。
  content.querySelectorAll("[data-supplier-open]").forEach((button) => {
    button.addEventListener("click", openSupplierModal);
  });
  content.querySelectorAll("[data-order-confirm]").forEach((button) => {
    button.addEventListener("click", () => {
      if (!terminalData) return;
      postParent({ type: "vm-terminal-order-confirm", orderId: button.dataset.orderConfirm });
    });
  });
  content.querySelector("[data-friend-search]")?.addEventListener("click", () => {
    friendSearch = content.querySelector("#friendSearchInput")?.value.trim() || "";
    render();
  });
  content.querySelector("#friendSearchInput")?.addEventListener("keydown", (event) => {
    if (event.key === "Enter") { event.preventDefault(); friendSearch = event.currentTarget.value.trim(); render(); }
  });
  content.querySelectorAll("[data-add-friend]").forEach((button) => {
    button.addEventListener("click", () => {
      state.verifyCharacterId = button.dataset.addFriend;
      state.verifyMessage = "";
      state.friendReview = null;
      render();
    });
  });
  content.querySelector("[data-verify-input]")?.addEventListener("input", (event) => {
    state.verifyMessage = event.target.value;
  });
  content.querySelectorAll("[data-send-friend]").forEach((button) => {
    button.addEventListener("click", () => sendFriendRequest(button.dataset.sendFriend));
  });
  content.querySelectorAll("[data-cancel-friend]").forEach((button) => {
    button.addEventListener("click", () => { state.verifyCharacterId = null; state.verifyMessage = ""; state.friendReview = null; render(); });
  });
  content.querySelector("[data-emoji-toggle]")?.addEventListener("click", () => {
    const picker = content.querySelector("[data-emoji-picker]");
    if (picker) picker.hidden = !picker.hidden;
  });
  content.querySelectorAll("[data-emoji]").forEach((button) => {
    button.addEventListener("click", () => {
      const input = content.querySelector("#chatInput");
      const picker = content.querySelector("[data-emoji-picker]");
      if (!input) return;
      const emoji = button.dataset.emoji || "";
      const start = input.selectionStart ?? input.value.length;
      const end = input.selectionEnd ?? start;
      input.value = input.value.slice(0, start) + emoji + input.value.slice(end);
      input.focus();
      input.selectionStart = input.selectionEnd = start + emoji.length;
      if (picker) picker.hidden = true;
    });
  });
  content.querySelectorAll("[data-delete-friend]").forEach((button) => {
    button.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      const contactId = button.dataset.deleteFriend || "";
      const contact = CONTACTS.find((item) => item.id === contactId);
      if (!contact) return;
      const confirmed = typeof window.confirm === "function" ? window.confirm(`删除好友「${contact.name}」？聊天记录也会一并移除。`) : true;
      if (!confirmed) return;
      CONTACTS = CONTACTS.filter((item) => item.id !== contactId);
      if (state.activeContact === contactId) state.activeContact = null;
      saveFriends();
      showToast(`已删除好友：${contact.name}`);
      render();
    });
  });
  content.querySelectorAll("[data-contact]").forEach((button) => {
    button.addEventListener("click", () => {
      const contact = CONTACTS.find((item) => item.id === button.dataset.contact);
      if (!contact) return;
      contact.unread = false;
      state.activeContact = contact.id;
      render();
    });
  });
  content.querySelectorAll("[data-chat-back]").forEach((button) => {
    button.addEventListener("click", () => {
      state.activeContact = null;
      render();
    });
  });
  content.querySelectorAll("[data-chat-form]").forEach((form) => {
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      const input = form.querySelector("#chatInput");
      const text = input?.value.trim();
      if (!text || state.chatBusy) return;
      sendChat(text);
    });
  });
  if (state.activeContact) {
    requestAnimationFrame(() => {
      const thread = $("chatThread");
      if (thread) thread.scrollTop = thread.scrollHeight;
    });
  }
  renderSupplierModal();
}

function setView(view) {
  if (!VIEWS[view]) return;
  closeProductModal();
  if (state.supplier.open) closeSupplierModal();
  if (view !== "messages") state.activeContact = null;
  state.view = view;
  render();
}

function categoryLabel(id) {
  return CATEGORIES.find((item) => item.id === id)?.label || "其他";
}

function openProductModal(product) {
  if (!product) return;
  if (state.supplier.open) closeSupplierModal();
  const modal = $("terminalModal");
  const body = $("terminalModalBody");
  body.innerHTML = `<div class="terminal-modal-head">
      <div><div class="modal-eyebrow">ITEM / ${esc(categoryLabel(product.category))}</div><h2>${esc(product.name)}</h2></div>
      <button type="button" class="terminal-modal-close" data-terminal-modal-close title="关闭">×</button>
    </div>
    <div class="terminal-modal-main">
      <div class="terminal-modal-art"><img src="${esc(product.sprite)}" alt="" draggable="false" /></div>
      <div class="terminal-modal-copy">
        <span class="terminal-modal-category">${esc(categoryLabel(product.category))}</span>
        <p>${esc(product.description)}</p>
        <div class="terminal-modal-price">${product.price} ${esc(terminalCurrency())}</div>
      </div>
    </div>
    <div class="terminal-modal-actions">
      <button type="button" class="hud-button secondary" data-terminal-modal-close>取消</button>
      <button type="button" class="hud-button" data-terminal-modal-buy="${esc(product.name)}">加入补给单</button>
    </div>`;
  modal.hidden = false;
  body.querySelectorAll("[data-terminal-modal-close]").forEach((button) => button.addEventListener("click", closeProductModal));
  body.querySelector("[data-terminal-modal-buy]")?.addEventListener("click", () => {
    const embedded = Boolean(window.parent && window.parent !== window);
    closeProductModal();
    if (embedded) {
      // 嵌入游戏/移动端：compact 产品弹窗同样走运行时下单（修复仅提示不创建订单的问题）。
      postParent({ type: "vm-terminal-shop-buy", productId: product.id, quantity: 1 });
      showToast("正在向线上商店下单…");
    } else {
      showToast(`已加入补给单：${product.name}。`);
    }
  });
}

function closeProductModal() {
  const modal = $("terminalModal");
  if (modal) modal.hidden = true;
}

function fallbackReply(contact, text) {
  return ensureEmoji("收到，我看到了。", contact);
}

async function sendFriendRequest(characterId) {
  const character = characterDirectory.find((item) => item.id === characterId);
  if (!character || state.friendBusy) return;
  const message = String(state.verifyMessage || document.querySelector("#friendVerifyInput")?.value || "").trim();
  if (!message) { showToast("请填写验证消息。"); return; }
  state.friendBusy = true;
  state.friendReview = null;
  render();
  let approved = true;
  let reply = "通过。😊";
  try {
    const response = await fetch("/api/terminal/friend-review", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        contact: { name: character.name, status: "消息在线", persona: character.description || "" },
        actorName: terminalData?.actor?.name || "操作员",
        message
      })
    });
    const data = await response.json();
    if (data?.ok) {
      approved = data.approved !== false;
      reply = ensureEmoji(String(data.reply || reply), character);
    }
  } catch (_) {}
  if (approved) {
    CONTACTS.push({
      id: character.id,
      characterId: character.id,
      name: character.name,
      age: character.age || "",
      visualAge: character.visualAge || "",
      gender: character.gender || "",
      appearance: character.appearance || "",
      description: character.description || "",
      role: character.role || "",
      avatar: [...character.name][0] || "?",
      avatarClass: "",
      status: "消息在线",
      unread: false,
      readOnly: false,
      persona: character.description || "",
      messages: []
    });
    state.friendReview = null;
    state.verifyCharacterId = null;
    state.verifyMessage = "";
    friendSearch = "";
    saveFriends();
    showToast(`${character.name} 通过了你的好友申请。`);
  } else {
    state.friendReview = { id: character.id, approved: false, reply };
  }
  state.friendBusy = false;
  render();
}

async function sendChat(text) {
  const contact = CONTACTS.find((item) => item.id === state.activeContact);
  if (!contact || contact.readOnly || state.chatBusy) return;
  const outgoing = { id: chatMessageId(), from: "me", text, time: terminalClock.clock, at: terminalClock.minute, read: false };
  contact.messages.push(outgoing);
  contact.unread = false;
  contact.noReply = false;
  state.chatBusy = true;
  sfx.play("send");
  notifyParentChat(contact, outgoing);
  render();
  const history = contact.messages.slice(-12).map((message) => ({ from: message.from, text: message.text }));
  let reply = "";
  let noReply = false;
  try {
    const response = await fetch("/api/terminal/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        contact: { name: contact.name, status: contact.status, persona: contact.persona },
        actorName: terminalData?.actor?.name || "",
        message: text,
        history
      })
    });
    const data = await response.json();
    if (data?.ok) {
      if (data.noReply) noReply = true;
      else if (data.reply) reply = data.reply;
    }
  } catch (_) {}
  outgoing.read = true;
  if (noReply) {
    contact.noReply = true;
    saveFriends();
    state.chatBusy = false;
    render();
    return;
  }
  if (!reply) reply = fallbackReply(contact, text);
  reply = ensureEmoji(reply, contact);
  contact.noReply = false;
  const replyMessage = { id: chatMessageId(), from: "them", text: reply, time: terminalClock.clock, at: terminalClock.minute, read: true };
  contact.messages.push(replyMessage);
  sfx.play("receive");
  saveFriends();
  notifyParentChat(contact, replyMessage);
  state.chatBusy = false;
  render();
}

function fitTerminal() {
  const fit = $("terminalFit");
  const windowEl = $("terminalWindow");
  if (!fit || !windowEl) return;
  const scale = Math.min(1, fit.clientWidth / 1280);
  windowEl.style.transform = `scale(${scale})`;
  fit.style.height = Math.round(720 * scale) + "px";
}

$("terminalTabs").querySelectorAll("[data-view]").forEach((tab) => {
  tab.addEventListener("click", () => setView(tab.dataset.view));
});
window.addEventListener("message", (event) => {
  if (event.data?.type === "vm-terminal-shop-result") {
    const data = event.data;
    if (data.action === "supplier" || state.supplier.open) {
      state.supplier.busy = false;
      if (data.ok) {
        closeSupplierModal();
        showToast(data.action === "supplier" ? "供货商已接单；订单进入配送，可在「补给单」查看。" : "已下单；物品进入配送，可在「补给单」查看。");
        render();
      } else {
        state.supplier.error = String(data.error || "下单失败");
        showToast(state.supplier.error);
        renderSupplierModal();
      }
      return;
    }
    state.supplier.busy = false;
    if (data.ok) showToast("已下单；物品进入配送，可在「补给单」查看。");
    else showToast(String(data.error || "下单失败"));
    render();
    return;
  }
  if (event.data?.type === "vm-terminal-supplier-reply") {
    const data = event.data;
    if (Number(data.requestId || 0) && Number(data.requestId) !== Number(state.supplier.requestId)) return;
    state.supplier.busy = false;
    if (!data.ok) {
      state.supplier.error = String(data.error || "供货商没有回应");
      state.supplier.messages.push({ role: "supplier", text: "……信号好像卡了一下，你再说一遍？" });
      renderSupplierModal();
      return;
    }
    state.supplier.error = "";
    if (data.clarify) {
      state.supplier.messages.push({ role: "supplier", text: String(data.reply || "你想找什么？说清楚点。") });
      renderSupplierModal();
      return;
    }
    const request = data.request && typeof data.request === "object" ? data.request : {};
    const currency = data.currency || terminalCurrency();
    const quote = data.available === false ? null : {
      available: true,
      item: data.item || request.item || "物品",
      quantity: Number(data.quantity || request.quantity || 1),
      unitPrice: Number(data.unitPrice || 0),
      total: Number(data.total || 0),
      referencePrice: Number(data.referencePrice || 0),
      referenceOnly: data.referenceOnly === true,
      accepted: data.accepted === true,
      currency,
      mode: data.mode || terminalMode(),
      reply: String(data.reply || "")
    };
    state.supplier.messages.push({ role: "supplier", text: String(data.reply || "……"), quote });
    state.supplier.quote = quote;
    state.supplier.history = [...state.supplier.history.slice(-5), {
      message: state.supplier.lastPlayerText || "",
      reply: String(data.reply || ""),
      item: request.item || data.item || "",
      quantity: Number(request.quantity || data.quantity || 1),
      playerOffer: Number(request.playerOffer || 0),
      unitPrice: Number(data.unitPrice || 0),
      total: Number(data.total || 0),
      accepted: data.accepted === true,
      available: data.available !== false,
      mode: data.mode || terminalMode()
    }];
    renderSupplierModal();
    return;
  }
  if (event.data?.type === "vm-terminal-order-result") {
    const data = event.data;
    if (data.ok) showToast("已确认收货；物品已加入背包。");
    else showToast(String(data.error || "确认收货失败"));
    render();
    return;
  }
  if (event.data?.type !== "vm-terminal-feed") return;
  liveFeed = Array.isArray(event.data.feed) ? event.data.feed : [];
  liveItems = Array.isArray(event.data.items) ? event.data.items : [];
  terminalClock = {
    clock: event.data.clock || terminalClock.clock,
    minute: Number.isFinite(Number(event.data.minute)) ? Number(event.data.minute) : terminalClock.minute,
    checkedIn: event.data.checkedIn === true,
    timeLabel: event.data.timeLabel || terminalClock.timeLabel,
    location: event.data.location || terminalClock.location
  };
  if (event.data.terminalData && typeof event.data.terminalData === "object") {
    terminalData = event.data.terminalData;
    if (Array.isArray(event.data.terminalData.schedule)) DAILY_SCHEDULE = event.data.terminalData.schedule;
    if (Array.isArray(event.data.terminalData.defaultFriends)) defaultFriends = event.data.terminalData.defaultFriends;
    if (Array.isArray(event.data.defaultFriends) && !defaultFriends.length) defaultFriends = event.data.defaultFriends;
    if (!liveMode) {
      liveMode = true;
      // 清理 v2 旧键（只用角色名，会跨场景串消息）；旧存档的终端消息仍可由 timeline 重建。
      clearLegacyTerminalLocalState();
      CONTACTS = loadFriends();
      loadCharacterDirectory();
    }
    seedDefaultFriends();
  }
  syncWorldChat(event.data.chatMessages);
  syncTerminalClock();
  render();
});
window.addEventListener("resize", fitTerminal);
document.addEventListener("keydown", (event) => {
  if (event.key !== "Escape") return;
  if (state.supplier.open) { closeSupplierModal(); return; }
  closeProductModal();
});
$("terminalModal")?.addEventListener("click", (event) => {
  if (event.target === $("terminalModal")) closeProductModal();
});
$("supplierModal")?.addEventListener("click", (event) => {
  if (event.target === $("supplierModal")) closeSupplierModal();
});
syncTerminalClock();
loadCharacterDirectory();
fitTerminal();
render();
