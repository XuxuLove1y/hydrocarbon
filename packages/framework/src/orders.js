import { validateShopProposal, applyShopMemoryPatch } from "./venue.js";
import { appendTimelineEvent, scheduleTimelineEvent, advanceTimeline } from "./timeline.js";
import { locationsShareScene } from "./location.js";

function clamp(value, min, max) {
  const number = Number(value);
  return Math.max(min, Math.min(max, Number.isFinite(number) ? number : min));
}

function walletSlot(actor, currency) {
  if (!actor) return null;
  if (Object.prototype.hasOwnProperty.call(actor, "money") && actor.money !== undefined) {
    return { holder: actor, key: "money" };
  }
  if (actor.resources && typeof actor.resources === "object") {
    if (actor.resources.money !== undefined) return { holder: actor.resources, key: "money" };
    if (actor.resources[currency] !== undefined) return { holder: actor.resources, key: currency };
  }
  return null;
}

export function orderDeliveryMinutes(venue, fallback = 30) {
  return clamp(Number(venue?.commerce?.deliveryTime ?? venue?.state?.deliveryTime ?? fallback), 1, 1440);
}

export function createOrder({ world, actor, venue, proposal, now = world?.time ?? 0, fulfillment = "delivery" }) {
  const validation = validateShopProposal(actor, venue, proposal);
  if (!validation.ok) return { ok: false, reasons: validation.reasons };
  const immediate = fulfillment === "immediate" && venue?.channel !== "online";
  const slot = walletSlot(actor, proposal.currency);
  const total = Math.max(0, Number(proposal.unitPrice) * Number(proposal.quantity));
  const money = slot ? Number(slot.holder[slot.key] ?? 0) : 0;
  let paymentMethod = "cash";
  let paid = total;
  let creditAmount = 0;
  if (money < total) {
    if (!proposal.credit?.allowed) return { ok: false, reasons: ["当前余额不足"] };
    paymentMethod = "credit";
    paid = Math.min(money, total);
    creditAmount = total - paid;
    if (slot) slot.holder[slot.key] = Math.max(0, Number(slot.holder[slot.key]) - paid);
  } else if (slot) {
    slot.holder[slot.key] = Math.max(0, Number(slot.holder[slot.key]) - total);
  }
  const at = Number(now) || 0;
  const etaAt = immediate ? at : at + orderDeliveryMinutes(venue);
  const deliveryLocation = actor?.location || "";
  world.orders = Array.isArray(world.orders) ? world.orders : [];
  const order = {
    id: `order-${String(world.orders.length + 1).padStart(3, "0")}-${at}`,
    shopId: venue?.id || "",
    shopName: venue?.name || "商店",
    channel: venue?.channel || "physical",
    actorId: actor?.id || "",
    deliveryLocation,
    item: proposal.item,
    itemClass: proposal.itemClass,
    quantity: proposal.quantity,
    unitPrice: proposal.unitPrice,
    total,
    currency: proposal.currency || "通用币",
    status: immediate ? "confirmed" : "ordered",
    fulfillment: immediate ? "immediate" : "delivery",
    orderedAt: at,
    etaAt,
    deliveredAt: immediate ? at : null,
    confirmedAt: immediate ? at : null,
    paymentMethod,
    paid,
    creditAmount,
    debtId: null
  };
  world.orders.push(order);
  const placed = appendTimelineEvent(world, {
    id: `order-placed-${order.id}`,
    kind: "order-placed",
    at,
    place: actor?.location || "",
    participants: [actor?.id || ""],
    visibility: [actor?.id || ""],
    payload: { orderId: order.id, order }
  });
  order.placedEventId = placed.id;
  if (!immediate) {
    const delivery = scheduleTimelineEvent(world, {
      id: `order-delivered-${order.id}`,
      kind: "order-delivered",
      at: etaAt,
      place: deliveryLocation,
      participants: [actor?.id || ""],
      visibility: [actor?.id || ""],
      causes: [placed.id],
      payload: { orderId: order.id }
    });
    order.deliveryEventId = delivery.id;
  }
  if (immediate) {
    actor.inventory = actor.inventory || {};
    actor.inventory[order.item] = (actor.inventory[order.item] || 0) + Number(order.quantity || 1);
    const confirmed = appendTimelineEvent(world, {
      id: `order-confirmed-${order.id}`,
      kind: "order-confirmed",
      at,
      place: actor?.location || "",
      participants: [actor?.id || ""],
      visibility: [actor?.id || ""],
      causes: [placed.id],
      payload: { orderId: order.id, item: order.item, quantity: order.quantity, immediate: true }
    });
    order.confirmedEventId = confirmed.id;
  }
  if (paymentMethod === "credit") {
    world.debts = Array.isArray(world.debts) ? world.debts : [];
    const debt = {
      id: `debt-${order.id}`,
      creditorId: venue?.id || "",
      creditorName: venue?.name || "商店",
      debtorId: actor?.id || "",
      amount: creditAmount,
      currency: proposal.currency || "通用币",
      orderId: order.id,
      reason: proposal.credit?.reason || "赊账",
      status: "open",
      createdAt: at
    };
    world.debts.push(debt);
    order.debtId = debt.id;
    appendTimelineEvent(world, {
      id: `debt-incurred-${order.id}`,
      kind: "debt-incurred",
      at,
      place: actor?.location || "",
      participants: [actor?.id || ""],
      visibility: [actor?.id || ""],
      causes: [placed.id],
      payload: { debtId: debt.id, orderId: order.id, amount: creditAmount, paid, creditorId: venue?.id || "" }
    });
  }
  if (venue) {
    applyShopMemoryPatch(venue, proposal);
    if (venue.commerce) {
      venue.commerce.stockPressure = clamp(Number(venue.commerce.stockPressure || 0) + Number(proposal.memoryPatch?.stockPressureDelta || 0), 0, 100);
      venue.memory = venue.memory || {};
      venue.memory.priceAnchors = { ...(venue.commerce.priceAnchors || {}) };
      venue.memory.soldOut = [...(venue.commerce.soldOut || [])];
    }
  }
  return { ok: true, order, validation };
}

export function advanceOrders(world, now = world?.time ?? 0) {
  const delivered = [];
  const findOrder = (orderId) => (Array.isArray(world?.orders) ? world.orders : []).find((item) => item.id === orderId) || null;
  advanceTimeline(world, now, {
    onEvent(event) {
      if (event.kind !== "order-delivered") return;
      const order = findOrder(event.payload?.orderId);
      if (!order || order.status !== "ordered") return;
      order.status = "delivered";
      order.deliveredAt = Number(event.at);
      delivered.push(order);
    }
  });
  // Legacy orders saved before the timeline event model.
  for (const order of Array.isArray(world?.orders) ? world.orders : []) {
    if (!order.deliveryEventId && order.status === "ordered" && Number(now) >= Number(order.etaAt)) {
      order.status = "delivered";
      order.deliveredAt = Number(order.etaAt);
      delivered.push(order);
    }
  }
  return delivered;
}

export function confirmOrder({ world, actor, orderId, now = world?.time ?? 0 }) {
  const orders = Array.isArray(world?.orders) ? world.orders : [];
  const order = orders.find((item) => item.id === orderId && item.actorId === actor?.id);
  if (!order) return { ok: false, reasons: ["没有找到这个订单"] };
  if (order.status === "confirmed") return { ok: false, reasons: ["订单已经确认"] };
  if (Number(now) < Number(order.etaAt)) return { ok: false, reasons: ["配送尚未完成"] };
  const online = order.channel === "online";
  if (!online && order.fulfillment !== "immediate" && order.deliveryLocation && !locationsShareScene(actor?.location, order.deliveryLocation)) {
    return { ok: false, reasons: ["必须到配送地点确认收货"] };
  }
  if (order.status === "ordered") {
    advanceOrders(world, now);
  }
  if (order.status !== "delivered") return { ok: false, reasons: ["订单尚未送达"] };
  // 线上订单配送到玩家当前位置：到货/确认时跟随当前所在地点，可在终端直接确认，不再要求回到下单地点。
  if (online) {
    order.deliveryLocation = actor?.location || order.deliveryLocation || "";
    const deliveredEvent = (world.timeline || []).find((event) => event.id === `order-delivered-${order.id}`);
    if (deliveredEvent) deliveredEvent.place = order.deliveryLocation;
  }
  order.status = "confirmed";
  order.confirmedAt = Number(now);
  actor.inventory = actor.inventory || {};
  actor.inventory[order.item] = (actor.inventory[order.item] || 0) + Number(order.quantity || 1);
  const causes = order.deliveryEventId ? [order.deliveryEventId] : [];
  appendTimelineEvent(world, {
    id: `order-confirmed-${order.id}`,
    kind: "order-confirmed",
    at: Number(now),
    place: actor?.location || "",
    participants: [actor?.id || ""],
    visibility: [actor?.id || ""],
    causes,
    payload: { orderId: order.id, item: order.item, quantity: order.quantity }
  });
  return { ok: true, order };
}
