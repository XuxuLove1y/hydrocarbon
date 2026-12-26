import { appendTimelineEvent } from "./timeline.js";

function finite(value, fallback = 0) {
  const number = Number(value);
  return Number.isFinite(number) ? number : fallback;
}

function finiteOrNull(value) {
  if (value === undefined || value === null || value === "") return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function text(value, fallback = "") {
  return String(value ?? fallback).trim();
}

function object(value, fallback = {}) {
  return value && typeof value === "object" && !Array.isArray(value) ? value : fallback;
}

function list(value) {
  return Array.isArray(value) ? value : [];
}

function normalizeWhen(raw = {}) {
  const source = object(raw);
  const recurrence = object(source.recurrence);
  const everyMinutes = finite(recurrence.everyMinutes, 0);
  return {
    ...(finiteOrNull(source.at) !== null ? { at: finiteOrNull(source.at) } : {}),
    ...(finiteOrNull(source.dueAt) !== null ? { dueAt: finiteOrNull(source.dueAt) } : {}),
    ...(everyMinutes > 0 ? {
      recurrence: {
        everyMinutes: Math.max(1, Math.floor(everyMinutes)),
        startAt: finite(recurrence.startAt, finiteOrNull(source.at) ?? 0),
        ...(recurrence.endAt !== undefined && recurrence.endAt !== null ? { endAt: finite(recurrence.endAt, null) } : {})
      }
    } : {})
  };
}

function normalizeParties(raw, world) {
  return list(raw).map((entry, index) => {
    const source = object(entry);
    const rawId = text(source.actorId || source.id || source.name);
    const actor = world?.actors?.find((item) => item.id === rawId || item.name === rawId) || null;
    return {
      actorId: actor?.id || rawId,
      expected: text(source.expected || source.obligation || source.must),
      required: source.required !== false,
      state: text(source.state || "pending"),
      ...(source.evidence && typeof source.evidence === "object" ? { evidence: source.evidence } : {}),
      ...(source.reason ? { reason: text(source.reason) } : {}),
      ...(source.expected === undefined && source.obligation === undefined && source.must === undefined ? { expected: "" } : {})
    };
  }).filter((entry) => entry.actorId);
}

function normalizeCheckpoints(raw, fallbackAt = null) {
  return list(raw).map((entry, index) => {
    const source = object(entry);
    const at = finiteOrNull(source.at ?? fallbackAt);
    return {
      id: text(source.id || `checkpoint-${index + 1}`),
      at: at === null ? 0 : at,
      instruction: text(source.instruction || source.expected || source.description),
      ...(source.evaluatedAt !== undefined && source.evaluatedAt !== null ? { evaluatedAt: finite(source.evaluatedAt, 0) } : {}),
      ...(source.result !== undefined ? { result: text(source.result) } : {})
    };
  }).filter((entry) => entry.id);
}

function normalizeFollowUps(raw) {
  return list(raw).map((entry) => {
    const source = object(entry);
    return {
      trigger: text(source.trigger),
      instruction: text(source.instruction),
      template: object(source.template)
    };
  }).filter((entry) => Object.keys(entry.template).length);
}

export function normalizeCommitment(raw = {}, now = 0, world = null) {
  const source = object(raw);
  const when = normalizeWhen(source.when || source.schedule || {
    ...(source.at !== undefined ? { at: source.at } : {}),
    ...(source.dueAt !== undefined ? { dueAt: source.dueAt } : {})
  });
  const parties = normalizeParties(source.parties || source.participants || [], world);
  const fallbackAt = finiteOrNull(when.at ?? when.dueAt);
  const outcomeSource = object(source.outcome);
  return {
    schemaVersion: 1,
    id: text(source.id),
    title: text(source.title || "约定"),
    description: text(source.description),
    when,
    place: text(source.place),
    parties,
    checkpoints: normalizeCheckpoints(source.checkpoints, fallbackAt),
    followUps: normalizeFollowUps(source.followUps),
    outcome: {
      active: outcomeSource.active !== false && source.active !== false,
      summary: text(outcomeSource.summary || source.summary),
      ...(outcomeSource.updatedAt !== undefined ? { updatedAt: finite(outcomeSource.updatedAt, now) } : {})
    },
    events: list(source.events).map((entry) => object(entry)),
    meta: {
      ...object(source.meta),
      createdAt: finite(source.meta?.createdAt ?? source.createdAt, now)
    }
  };
}

export function ensureCommitments(world) {
  if (!world || typeof world !== "object") throw new Error("world is required");
  if (!Array.isArray(world.commitments)) world.commitments = [];
  return world.commitments;
}

export function validateCommitment(commitment, world = null) {
  const errors = [];
  if (!commitment.id) errors.push("id is required");
  if (!commitment.title) errors.push("title is required");
  if (!Array.isArray(commitment.parties) || !commitment.parties.length) errors.push("at least one party is required");
  for (const party of commitment.parties || []) {
    if (!party.actorId) errors.push("party actorId is required");
    if (world?.actors?.length && !world.actors.some((actor) => actor.id === party.actorId || actor.name === party.actorId)) {
      errors.push(`unknown actor: ${party.actorId}`);
    }
  }
  for (const checkpoint of commitment.checkpoints || []) {
    if (!Number.isFinite(Number(checkpoint.at))) errors.push(`checkpoint ${checkpoint.id} at is required`);
  }
  return errors;
}

export function createCommitment(world, raw, now = world?.time ?? 0) {
  const commitment = normalizeCommitment(raw, now, world);
  const errors = validateCommitment(commitment, world);
  if (errors.length) throw new Error("invalid commitment: " + errors.join("; "));
  const commitments = ensureCommitments(world);
  if (commitments.some((item) => item.id === commitment.id)) throw new Error("commitment id already exists: " + commitment.id);
  commitments.push(commitment);
  return commitment;
}

export function dueCommitmentCheckpoints(world, now = world?.time ?? 0) {
  const atNow = finite(now, 0);
  const due = [];
  for (const commitment of ensureCommitments(world)) {
    if (commitment.outcome?.active === false) continue;
    for (const checkpoint of commitment.checkpoints || []) {
      if (checkpoint.evaluatedAt !== undefined && checkpoint.evaluatedAt !== null) continue;
      if (Number(checkpoint.at) <= atNow) due.push({ commitment, checkpoint });
    }
  }
  return due;
}

function appendCommitmentLog(world, commitment, eventText, at, extra = {}) {
  if (!eventText) return null;
  const participants = commitment.parties.map((party) => party.actorId).filter(Boolean);
  const event = appendTimelineEvent(world, {
    id: `commitment-${commitment.id}-evaluation-${at}-${extra.checkpointId || "checkpoint"}`,
    kind: "commitment-evaluation",
    at,
    status: "occurred",
    place: commitment.place || "",
    participants,
    visibility: participants,
    createdBy: "commitment",
    payload: {
      commitmentId: commitment.id,
      commitmentTitle: commitment.title,
      checkpointId: extra.checkpointId || "",
      text: eventText
    }
  }, { allowPast: true });
  world.log = Array.isArray(world.log) ? world.log : [];
  world.log.push({ time: at, kind: "commitment", text: eventText });
  return event;
}

/**
 * Apply an AI-generated standard evaluation to the hard state.
 * Effects are returned to the runtime for execution; this module never invents effects.
 */
export function applyCommitmentEvaluation(world, evaluation, { now = world?.time ?? 0, checkpointId = "" } = {}) {
  const source = object(evaluation);
  const commitmentId = text(source.commitmentId);
  const commitment = ensureCommitments(world).find((item) => item.id === commitmentId);
  if (!commitment) throw new Error("commitment not found: " + commitmentId);
  const checkpoint = checkpointId
    ? (commitment.checkpoints || []).find((item) => item.id === checkpointId)
    : (commitment.checkpoints || []).find((item) => item.evaluatedAt === undefined || item.evaluatedAt === null);
  if (!checkpoint) throw new Error("commitment checkpoint not found");
  const atNow = finite(now, 0);

  for (const update of list(source.partyUpdates)) {
    const party = commitment.parties.find((item) => item.actorId === text(update?.actorId) || item.actorId === text(update?.actorId || update?.name));
    if (!party) continue;
    if (update.state !== undefined) party.state = text(update.state);
    if (update.evidence !== undefined) party.evidence = object(update.evidence, update.evidence);
    if (update.reason !== undefined) party.reason = text(update.reason);
  }

  const outcome = object(source.outcome);
  if (outcome.active !== undefined) commitment.outcome.active = outcome.active !== false;
  if (outcome.summary !== undefined) commitment.outcome.summary = text(outcome.summary);
  commitment.outcome.updatedAt = atNow;

  const created = [];
  for (const follow of normalizeFollowUps(source.followUps)) {
    const template = follow.template;
    const id = text(template.id || `follow-up-${commitment.id}-${created.length + 1}`);
    try {
      const next = createCommitment(world, {
        ...template,
        id,
        meta: { ...object(template.meta), parentCommitmentId: commitment.id, createdBy: "ai-evaluation" }
      }, atNow);
      created.push(next);
    } catch (_) {}
  }

  const eventText = text(source.eventText);
  const event = appendCommitmentLog(world, commitment, eventText, atNow, { checkpointId: checkpoint.id });
  checkpoint.evaluatedAt = atNow;
  checkpoint.result = text(outcome.summary || eventText || "已评估");

  return {
    commitment,
    checkpoint,
    created,
    effects: list(source.effects).filter((effect) => effect && typeof effect === "object" && effect.op),
    event
  };
}
