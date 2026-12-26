import { normalizeEntityState } from "./entity-state.js";
const DEFAULT_CURRENCY = "通用币";

function text(value, fallback = "") {
  return String(value ?? fallback).trim();
}

function clamp(value, min, max) {
  const number = Number(value);
  return Math.max(min, Math.min(max, Number.isFinite(number) ? number : min));
}

export function normalizeVenue(raw = {}) {
  const source = raw && typeof raw === "object" ? raw : {};
  const entity = normalizeEntityState(source);
  const commerceSource = source.commerce && typeof source.commerce === "object" ? source.commerce : null;
  const categories = [...new Set((commerceSource?.categories || source.profile?.categories || []).map((item) => text(item)).filter(Boolean))];
  const commerce = commerceSource || source.kind === "shop" || categories.length
    ? {
        categories,
        priceLevel: clamp(commerceSource?.priceLevel ?? source.profile?.priceLevel ?? 1, 0.1, 10),
        currency: text(commerceSource?.currency || source.profile?.currency, DEFAULT_CURRENCY),
        deliveryTime: clamp(commerceSource?.deliveryTime ?? source.commerce?.deliveryTime ?? 30, 1, 1440),
        deliveryFee: Math.max(0, Number(commerceSource?.deliveryFee) || 0),
        supply: ["scarce", "low", "normal", "high"].includes(commerceSource?.supply) ? commerceSource.supply : "normal",
        stockPressure: clamp(commerceSource?.stockPressure ?? 0, 0, 100),
        priceAnchors: commerceSource?.priceAnchors && typeof commerceSource.priceAnchors === "object" ? { ...commerceSource.priceAnchors } : {},
        soldOut: Array.isArray(commerceSource?.soldOut) ? commerceSource.soldOut.map((item) => text(item)).filter(Boolean) : []
      }
    : null;
  return {
    ...entity,
    id: text(source.id || source.name || "venue"),
    name: text(source.name, "未命名地点"),
    kind: text(source.kind, "location"),
    channel: ["physical", "online", "both"].includes(source.channel) ? source.channel : "physical",
    location: text(source.location || source.name),
    profile: {
      ...entity.profile,
      categories,
      priceLevel: commerce?.priceLevel ?? clamp(source.profile?.priceLevel ?? 1, 0.1, 10),
      currency: commerce?.currency || DEFAULT_CURRENCY,
      scale: text(source.profile?.scale, "small"),
      qualities: Array.isArray(source.profile?.qualities) ? source.profile.qualities.map((item) => text(item)).filter(Boolean) : []
    },
    state: {
      ...entity.state,
      open: source.state?.open !== false,
      supply: ["scarce", "low", "normal", "high"].includes(source.state?.supply) ? source.state.supply : commerce?.supply || "normal",
      stockPressure: clamp(source.state?.stockPressure ?? commerce?.stockPressure ?? 0, 0, 100),
      occupancy: text(source.state?.occupancy, "unknown")
    },
    commerce,
    memory: {
      ...entity.memory,
      soldOut: commerce?.soldOut || [],
      priceAnchors: commerce?.priceAnchors || {}
    }
  };
}

export function normalizeShopProposal(raw = {}) {
  const source = raw && typeof raw === "object" ? raw : {};
  const proposal = {
    available: source.available === true,
    item: text(source.item),
    itemClass: text(source.itemClass),
    quantity: Math.max(1, Math.min(99, Math.floor(Number(source.quantity) || 1))),
    unitPrice: Math.max(0, Number(source.unitPrice) || 0),
    offeredPrice: Math.max(0, Number(source.offeredPrice) || 0),
    currency: text(source.currency, DEFAULT_CURRENCY),
    reason: text(source.reason),
    credit: {
      allowed: source.credit?.allowed === true,
      reason: text(source.credit?.reason)
    },
    memoryPatch: {
      soldOut: Array.isArray(source.memoryPatch?.soldOut) ? source.memoryPatch.soldOut.map((item) => text(item)).filter(Boolean) : [],
      priceAnchors: source.memoryPatch?.priceAnchors && typeof source.memoryPatch.priceAnchors === "object" ? { ...source.memoryPatch.priceAnchors } : {},
      stockPressureDelta: clamp(source.memoryPatch?.stockPressureDelta ?? 0, 0, 20)
    }
  };
  if (!proposal.item) proposal.available = false;
  return proposal;
}

export function validateShopProposal(actor = {}, venue = {}, proposal = {}) {
  const reasons = [];
  const commerce = venue?.commerce;
  if (!commerce) reasons.push("这不是商店");
  if (!proposal.available) reasons.push(proposal.reason || "当前没有这件商品");
  if (!proposal.item) reasons.push("没有识别到商品");
  if (!(proposal.unitPrice > 0)) reasons.push("价格无效");
  if (proposal.quantity < 1) reasons.push("数量无效");
  const total = Math.max(0, proposal.unitPrice * proposal.quantity);
  const money = Number(actor?.money ?? actor?.resources?.money ?? actor?.resources?.[proposal.currency] ?? 0);
  const creditAllowed = proposal.credit?.allowed === true;
  return {
    ok: reasons.length === 0,
    reasons,
    total,
    money,
    offeredPrice: proposal.offeredPrice,
    affordable: money >= total,
    creditAllowed,
    shortfall: Math.max(0, total - money),
    canPurchase: reasons.length === 0 && (money >= total || creditAllowed)
  };
}


export function buildShopPrompt({ input, venue, actor, world = {}, recent = [], lore = "" }) {
  const system = [
    "你是 V-model 的商店 AI 状态机，只负责判断一次交易提案，不负责叙述。",
    "商店没有完整商品清单或固定货架；不要穷举库存，只根据 store profile、state、memory、当前场景和玩家意图判断。",
    "先根据店铺身份、老板、局部状态、记忆、历史和世界书判断交易是否合理；实体店才检查地点，线上店检查终端/网络/账号等访问条件。",
    "categories 和 priceLevel 只是语义提示，不是白名单。不要因为 itemClass 没列在 categories 里就拒绝；也不要因为玩家要求就允许不合语境的商品。花店老板如果平时手搓土枪，花店卖枪可以是合理的；没有这种语境的普通花店不应随便卖枪。",
    "玩家提出的价格是谈判输入，不自动等于成交价。结合商店状态、关系、情境和玩家报价，可以接受、还价或拒绝；接受时把 unitPrice 设为最终成交价，拒绝时返回你的实际售价。不要在商品本身存在时仅因报价低就返回 available=false。",
    "玩家余额不足也不自动等于不能买。结合语境判断是否存在讲价、赊账、借款、分期、抵押、以工抵账等可行路径；可用 credit.allowed 表示商家愿意赊账，并在 credit.reason 说明条件。不能让 AI 直接创造无法兑现的借款。",
    "如果玩家没有明确说数量，默认 1；只有商品本身不可用或语境明确不支持时才 available=false 并给出原因。",
    "只返回 JSON：{\"available\":true,\"item\":\"泡面\",\"itemClass\":\"food\",\"quantity\":1,\"unitPrice\":6,\"offeredPrice\":5,\"currency\":\"通用币\",\"reason\":\"\",\"credit\":{\"allowed\":false,\"reason\":\"\"},\"memoryPatch\":{\"soldOut\":[],\"priceAnchors\":{\"泡面\":6},\"stockPressureDelta\":1}}。",
    "memoryPatch 只保存少量例外或记忆，不要返回完整库存列表。店铺身份、老板、经营习惯、历史等局部变量写入 profile/state/memory/facets，方便下一次沿用。"
  ].join("\n");
  const user = [
    "<PLAYER_REQUEST>", input, "</PLAYER_REQUEST>",
    "<VENUE>", JSON.stringify(venue || {}, null, 2).slice(0, 7000), "</VENUE>",
    "<ACTOR>", JSON.stringify({ id: actor?.id, name: actor?.name, location: actor?.location, money: actor?.money ?? actor?.resources?.money ?? 0, reputation: actor?.reputation || {} }, null, 2), "</ACTOR>",
    "<WORLD>", JSON.stringify({ time: world?.time || 0, timeLabel: world?.timeLabel || "", calendar: world?.calendar || null, flags: world?.flags || {}, places: world?.places || [], objects: world?.objects || [], objectInstances: world?.objectInstances || {}, venues: world?.venues || [], tempWorldbook: world?.tempWorldbook || { entries: [] }, debts: world?.debts || [], orders: world?.orders || [] }, null, 2).slice(0, 5500), "</WORLD>",
    "<RECENT>", (recent || []).slice(-6).map((item) => item.text || "").join("\n").slice(0, 2500), "</RECENT>",
    "<WORLDBOOK>", String(lore || "").slice(0, 5000), "</WORLDBOOK>",
    "只返回一个 JSON 对象。"
  ].join("\n");
  return { system, user };
}


export function applyShopProposal(actor = {}, venue = {}, proposal = {}) {
  const validation = validateShopProposal(actor, venue, proposal);
  if (!validation.ok) return { ok: false, reasons: validation.reasons };
  if (!validation.affordable) return { ok: false, reasons: ["当前余额不足"] };
  const total = validation.total;
  if (actor.money !== undefined) actor.money = Math.max(0, Number(actor.money) - total);
  else {
    actor.resources = actor.resources || {};
    const key = proposal.currency || "money";
    actor.resources[key] = Math.max(0, Number(actor.resources[key] || 0) - total);
  }
  actor.inventory = actor.inventory || {};
  actor.inventory[proposal.item] = (actor.inventory[proposal.item] || 0) + proposal.quantity;
  venue.commerce = venue.commerce || {};
  venue.commerce.priceAnchors = venue.commerce.priceAnchors || {};
  venue.commerce.priceAnchors[proposal.item] = proposal.unitPrice;
  venue.commerce.stockPressure = Math.max(0, Math.min(100, Number(venue.commerce.stockPressure || 0) + Number(proposal.memoryPatch?.stockPressureDelta || 0)));
  const soldOut = new Set([...(venue.commerce.soldOut || []), ...(proposal.memoryPatch?.soldOut || [])]);
  venue.commerce.soldOut = [...soldOut];
  return { ok: true, total, paid: total, actor, venue };
}


export function applyShopMemoryPatch(venue = {}, proposal = {}) {
  if (!venue.commerce) return venue;
  venue.commerce.priceAnchors = venue.commerce.priceAnchors || {};
  for (const [key, value] of Object.entries(proposal?.memoryPatch?.priceAnchors || {})) {
    venue.commerce.priceAnchors[key] = Number(value) || 0;
  }
  const soldOut = new Set([...(venue.commerce.soldOut || []), ...(proposal?.memoryPatch?.soldOut || [])]);
  venue.commerce.soldOut = [...soldOut];
  venue.memory = venue.memory || {};
  venue.memory.priceAnchors = { ...venue.commerce.priceAnchors };
  venue.memory.soldOut = [...venue.commerce.soldOut];
  return venue;
}


export function buildShopBrowsePrompt({ input, venue = null, actor, world = {}, recent = [], lore = "" }) {
  const system = [
    "你是 V-model 的商店展示状态机。",
    "当前商店没有完整商品目录；不要穷举整家店，但玩家正在查看货架或上新时，必须根据语境生成当前可见的具体商品列表。",
    "不能因为商店没有固定库存而返回空列表。除非店铺关闭、明确没有商品或用户没有访问条件，否则至少给出 4 个、最多 8 个当前可见商品。",
    "商品要符合店铺身份、经营者、局部变量、历史、priceLevel、供给、当前时间、角色身份和世界书。categories 不是白名单：具有特殊背景的店铺可以出现不寻常商品，普通店铺则不能凭空出现不合语境的商品。",
    "如果已有 venue，沿用其渠道、局部状态、价格水平和记忆；先对 input、actor.location、world.places 与已有 venues/tempWorldbook 做模糊匹配，能复用已有临时商店就不要新建。venue 本身也是 AI 临时状态机：第一次生成完整稀疏状态，之后同一 id 只提交变化字段；运行时合并 profile/state/memory/facets 并写入分支状态快照，不允许每次新建同名临时场景。",
    "如果没有匹配 venue，不要直接回答没有商店。结合当前地点、玩家输入、世界书和场景判断是否有可访问的实体摊位、食堂窗口、设备商店或在线商店；存在则创建稀疏 venue（实体用 channel=physical，在线购买才用 online）。只有当前场景确实没有可访问商店时，才返回空 items 并在 reason 说明原因。",
    "商品字段：name、itemClass、price、note、tag（new/sale/limited/normal）。价格要自然，不要全都一样。",
    "只返回 JSON：{\"description\":\"当前货架或页面描述\",\"items\":[{\"name\":\"泡面\",\"itemClass\":\"food\",\"price\":6,\"note\":\"新到的辣味\",\"tag\":\"new\"}],\"venue\":{\"id\":\"shop-online\",\"name\":\"线上杂货\",\"kind\":\"shop\",\"channel\":\"online\",\"profile\":{\"categories\":[\"food\",\"drink\"],\"priceLevel\":1,\"currency\":\"通用币\"},\"state\":{\"open\":true,\"supply\":\"normal\"},\"commerce\":{\"categories\":[\"food\",\"drink\"],\"priceLevel\":1,\"currency\":\"通用币\",\"supply\":\"normal\",\"stockPressure\":0,\"priceAnchors\":{},\"soldOut\":[]},\"memory\":{\"facts\":{}}},\"reason\":\"\"}",
    "display 上的商品是当前展示快照，不是全店完整库存；只返回必要的 venue 稀疏状态，不要返回 inventory/contents/catalog。店铺身份、老板、经营习惯、历史等局部变量写入 profile/state/memory/facets，方便下一次沿用。",
    "如果世界上下文里有 tempWorldbook 中已有的临时商店，优先复用同一家临时商店，不要每次都新建；只有没有匹配项时才创建新的临时商店。"
  ].join("\n");
  const user = [
    "<PLAYER_VIEW_REQUEST>", input, "</PLAYER_VIEW_REQUEST>",
    "<VENUE>", JSON.stringify(venue || null, null, 2).slice(0, 7000), "</VENUE>",
    "<ACTOR>", JSON.stringify({ id: actor?.id, name: actor?.name, location: actor?.location, inventory: actor?.inventory, reputation: actor?.reputation, flags: actor?.flags }, null, 2).slice(0, 5000), "</ACTOR>",
    "<WORLD>", JSON.stringify({ time: world?.time || 0, timeLabel: world?.timeLabel || "", calendar: world?.calendar || null, flags: world?.flags || {}, places: world?.places || [], objects: world?.objects || [], objectInstances: world?.objectInstances || {}, venues: world?.venues || [], tempWorldbook: world?.tempWorldbook || { entries: [] } }, null, 2).slice(0, 7000), "</WORLD>",
    "<RECENT>", (recent || []).slice(-6).map((item) => item.text || "").join("\n").slice(0, 2500), "</RECENT>",
    "<WORLDBOOK>", String(lore || "").slice(0, 5000), "</WORLDBOOK>",
    "只返回一个 JSON 对象。"
  ].join("\n");
  return { system, user };
}

export function normalizeShopBrowse(raw = {}) {
  const source = raw && typeof raw === "object" ? raw : {};
  const items = (Array.isArray(source.items) ? source.items : []).slice(0, 12).map((item) => ({
    name: text(item?.name),
    itemClass: text(item?.itemClass),
    price: Math.max(0, Number(item?.price) || 0),
    note: text(item?.note),
    tag: ["new", "sale", "limited", "normal"].includes(item?.tag) ? item.tag : "normal"
  })).filter((item) => item.name);
  return {
    description: text(source.description),
    items,
    venue: source.venue ? normalizeVenue(source.venue) : null,
    reason: text(source.reason)
  };
}
