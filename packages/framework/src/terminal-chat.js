import { recordFact } from "./fact-ledger.js";
import { appendTimelineEvent } from "./timeline.js";
import { materializeActorKnowledge } from "./perception.js";

function text(value, fallback = "") {
  return String(value ?? fallback).trim();
}

export function recordTerminalChatMessage(world, { actor = null, contact = null, message = null, at = world?.time, timeLabel = "" } = {}) {
  if (!world || typeof world !== "object" || !message || !contact) return null;
  const actorState = (Array.isArray(world.actors) ? world.actors : []).find((item) => item?.id === actor?.id) || actor || null;
  if (!actorState?.id) return null;
  const body = text(message.text);
  if (!body) return null;
  const contactId = text(contact.id);
  const contactName = text(contact.name, "联系人").slice(0, 80) || "联系人";
  const contactActor = (Array.isArray(world.actors) ? world.actors : []).find((item) => contactId && item?.id === contactId)
    || (Array.isArray(world.actors) ? world.actors : []).find((item) => item?.name === contactName)
    || null;
  const fromPlayer = message.from === "me";
  const messageId = text(message.id) || `terminal-${Number(world.time) || 0}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
  const eventId = `terminal-chat-${messageId}`.slice(0, 160);
  if (Array.isArray(world.timeline) && world.timeline.some((entry) => entry?.id === eventId)) {
    return { duplicate: true, eventId };
  }
  const fromName = fromPlayer ? actorState.name : contactName;
  const toName = fromPlayer ? contactName : actorState.name;
  const fact = recordFact(world, {
    text: `终端通讯：${fromName} 对 ${toName} 说：“${body}”`,
    source: "terminal-chat",
    status: "reported",
    at: Number(at ?? world.time) || 0,
    eventId,
    actorId: actorState.id,
    entityId: contactActor?.id || contactId || contactName,
    evidence: [eventId]
  });
  const participants = [...new Set([actorState.id, ...(contactActor ? [contactActor.id] : [])].filter(Boolean))];
  const event = appendTimelineEvent(world, {
    id: eventId,
    kind: "terminal-chat",
    at: Number(at ?? world.time) || 0,
    startAt: Number(at ?? world.time) || 0,
    endAt: Number(at ?? world.time) || 0,
    place: actorState.location || "",
    participants,
    visibility: participants,
    payload: {
      label: `终端通讯｜${fromName} → ${toName}：${body.slice(0, 120)}`,
      text: body,
      from: fromPlayer ? "me" : "them",
      fromId: fromPlayer ? actorState.id : (contactActor?.id || contactId || contactName),
      toId: fromPlayer ? (contactActor?.id || contactId || contactName) : actorState.id,
      contactId: contactActor?.id || contactId,
      contactName,
      contactStatus: text(contact.status),
      contactPersona: text(contact.persona),
      messageId,
      read: message.read !== false,
      time: text(timeLabel),
      factIds: fact ? [fact.id] : []
    }
  });
  materializeActorKnowledge(world, actorState.id);
  if (contactActor?.id) materializeActorKnowledge(world, contactActor.id);
  return { duplicate: false, event, fact, eventId };
}
