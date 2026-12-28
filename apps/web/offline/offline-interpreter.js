// 独立手机版行动裁决（/api/action/judge）：规则与提示词复用 framework；模型由手机直连云端。
// 移动解析/补全与对象重复创建保护逻辑与桌面版服务端保持一致；失败时退化为保守结果而非中断游戏。
import { actionPreset, actionLabelWeights, actionInterpreterFallbackReason, clampObservationTimes } from "/packages/framework/src/action-presets.js";
import { buildCustomActionPrompt, normalizeCustomActionPlan, normalizeCustomAction } from "/packages/framework/src/scenario.js";
import { repairMoneyAndSaleEffects } from "/packages/framework/src/money-guard.js";
import { normalizeLocation, locationsShareScene } from "/packages/framework/src/location.js";
import { normalizeMovementPlan, validateMovementPlan } from "/packages/framework/src/navigation.js";
import { normalizeVenue } from "/packages/framework/src/venue.js";
import { normalizeEntityState } from "/packages/framework/src/entity-state.js";
import { normalizeInjury } from "/packages/framework/src/injuries.js";
import { normalizeAutomation } from "/packages/framework/src/automations.js";
import { evaluateWorldbook } from "/packages/worldbook/src/index.js";
import { parseJsonText } from "./offline-util.js";
import { complete } from "./offline-ai.js";

function planCreatesExistingObject(plan, world) {
  const ids = new Set(Object.keys(world?.objectInstances || {}));
  const effects = [...(plan?.action?.effects || []), ...((plan?.steps || []).flatMap((step) => step?.effects || []))];
  return effects.some((effect) => effect?.op === "object-create" && ids.has(String(effect?.object?.id || effect?.id || effect?.objectId || "")));
}

function movementPlaces(world, actor) {
  const places = (world?.places || []).map((place, index) => ({
    id: String(place?.id || `place-${index + 1}`),
    name: String(place?.name || "").trim()
  })).filter((place) => place.name);
  const actorLocation = String(actor?.location || "").trim();
  if (actorLocation && !places.some((place) => place.name === actorLocation)) {
    places.unshift({ id: "__current__", name: actorLocation });
  }
  return places;
}

function movementResolverPrompt({ plan, world, actor, input, lore = "" }) {
  const places = movementPlaces(world, actor);
  const doors = Object.values(world?.objectInstances || {})
    .filter((object) => object?.kind === "door" && object.destroyedAt == null)
    .map((object) => ({ id: String(object.id), name: String(object.name || ""), location: String(object.location || ""), locked: object.state?.locked === true, sealed: object.lifecycleState === "sealed" }));
  const action = plan?.action || {};
  const system = [
    "你是 V-model 的移动语义解析器，不是叙事者，也不是规则裁判。",
    "你的任务是根据玩家行动语义、当前角色位置和已建立地点，选择目标地点并规划一条合法路径。",
    "PLACES 是已建立地点，不是全部地点清单；必须同时结合 WORLDBOOK_CONTEXT、当前场景、角色位置和上下文判断目标，不能用字符串包含关系猜。",
    "世界书/上下文明确存在但尚未列入 PLACES 的地点（例如不同区域各自的甲板）可以使用规范地点名称作为 targetLocation；同名多义必须结合当前角色区域、上下文和世界书消歧。",
    "已知地点优先输出 placeId；未知但上下文明确的 targetLocation 使用名称。路径节点同样优先使用 placeId，未知节点使用名称。",
    "路径必须从当前角色所在地点开始、连续、最后到达目标地点。",
    "路径各段 minutes 之和不得超过 ACTION_TIME；ACTION_TIME 是本次行动的总时间预算。",
    "只有 DOORS 中实际存在的门才能作为 doorId；被锁、封存的门不能作为可通行边。",
    "如果行动由多个步骤组成，stepIndex 表示第几步执行移动；只有一步或没有 steps 时用 0。",
    "只有在世界书、场景和上下文也不能确定玩家要去的地点，或不存在合理路径时，才让 targetPlaceId/targetLocation 为空、path 返回空数组。",
    '只返回 JSON：{"targetPlaceId":"...","targetLocation":"...","stepIndex":0,"path":[{"fromPlaceId":"...","from":"...","toPlaceId":"...","to":"...","doorId":"...","minutes":0}],"reason":"..."}'
  ].join("\n");
  const user = [
    "<PLAYER_ACTION>", String(input || ""), "</PLAYER_ACTION>",
    "<ACTION_LABEL>", String(action.label || ""), "</ACTION_LABEL>",
    "<ACTION_DESCRIPTION>", String(action.description || ""), "</ACTION_DESCRIPTION>",
    "<ACTOR_LOCATION>", String(actor?.location || ""), "</ACTOR_LOCATION>",
    "<ACTION_TIME>", String(Number(action?.time) || 0), "</ACTION_TIME>",
    "<STEPS>", JSON.stringify((plan?.steps || []).map((step, index) => ({ stepIndex: index + 1, label: step?.label || "", description: step?.description || "" })), null, 2), "</STEPS>",
    "<WORLDBOOK_CONTEXT>", String(lore || "").slice(0, 4000) || "无", "</WORLDBOOK_CONTEXT>",
    "<PLACES>", JSON.stringify(places, null, 2), "</PLACES>",
    "<DOORS>", JSON.stringify(doors.slice(0, 40), null, 2), "</DOORS>",
    "只返回一个 JSON 对象。"
  ].join("\n");
  return { system, user };
}

function normalizeMovementResolution(raw, world, actor, maxMinutes = 0, stepCount = 0) {
  const places = movementPlaces(world, actor);
  const byId = new Map(places.map((place) => [String(place.id), place.name]));
  const byName = new Map(places.map((place) => [place.name, place.name]));
  const resolvePlace = (idValue, nameValue) => {
    const id = String(idValue || "").trim();
    const name = String(nameValue || "").trim();
    return byId.get(id) || byName.get(name) || name || "";
  };
  const targetName = resolvePlace(raw?.targetPlaceId, raw?.targetLocation);
  if (!targetName) return null;
  const requestedStep = Number(raw?.stepIndex) || 0;
  const stepIndex = stepCount > 0
    ? (Number.isInteger(requestedStep) && requestedStep >= 1 && requestedStep <= stepCount ? requestedStep : 1)
    : 0;
  const path = (Array.isArray(raw?.path) ? raw.path : []).map((segment) => {
    const from = resolvePlace(segment?.fromPlaceId, segment?.from);
    const to = resolvePlace(segment?.toPlaceId, segment?.to);
    if (!from || !to) return null;
    return {
      from,
      to,
      doorId: String(segment?.doorId || "").trim(),
      minutes: Math.max(0, Number(segment?.minutes) || 0)
    };
  }).filter(Boolean);
  const totalMinutes = path.reduce((total, segment) => total + (Number(segment.minutes) || 0), 0);
  if (path.length && maxMinutes > 0 && totalMinutes === 0) {
    path[path.length - 1].minutes = maxMinutes;
  }
  if (path.length && maxMinutes > 0 && totalMinutes > maxMinutes) {
    let used = 0;
    for (let index = 0; index < path.length; index++) {
      const remaining = maxMinutes - used;
      const segment = path[index];
      const minutes = index === path.length - 1
        ? Math.max(0, remaining)
        : Math.min(remaining, Math.max(0, Math.floor((Number(segment.minutes) || 0) * maxMinutes / totalMinutes)));
      used += minutes;
      segment.minutes = minutes;
    }
  }
  const plan = path.length ? {
    from: String(actor?.location || ""),
    to: targetName,
    path,
    reason: String(raw?.reason || "ai-movement-resolution")
  } : null;
  return { targetName, plan, stepIndex };
}

function movementSequencePrompt({ plan, world, actor, input, lore = "" }) {
  const places = movementPlaces(world, actor);
  const doors = Object.values(world?.objectInstances || {})
    .filter((object) => object?.kind === "door" && object.destroyedAt == null)
    .map((object) => ({ id: String(object.id), name: String(object.name || ""), location: String(object.location || ""), locked: object.state?.locked === true, sealed: object.lifecycleState === "sealed" }));
  const action = plan?.action || {};
  const steps = (plan?.steps || []).map((step, index) => ({
    stepIndex: index + 1, label: String(step?.label || ""), description: String(step?.description || ""),
    time: Number(step?.time) || 0, effects: (step?.effects || []).map((effect) => effect?.op).filter(Boolean)
  }));
  const system = [
    "你是 V-model 的多步骤移动解析器，不是叙事者，也不是规则裁判。",
    "当行动裁判没有把跨地点移动写成 location 效果时，你负责从行动步骤中识别真正需要改变地点的步骤，并为每一步规划合法路径。",
    "PLACES 是已建立地点，不是全部地点清单；必须结合 WORLDBOOK_CONTEXT、当前场景和上下文判断目标。",
    "世界书/上下文明确存在但尚未列入 PLACES 的地点（例如不同区域各自的甲板）可以使用规范目标名称；已知地点优先 placeId，未知节点使用名称；同名多义按当前区域和世界书消歧。",
    "只输出确实跨越地点的步骤；在同一个场景内走动、原位操作、对话不需要移动，不要加入 movements。",
    "每个 movement 的路径必须从该步骤执行前所在地点开始，连续，最后到达目标；前一个 movement 的终点就是下一个 movement 的起点。",
    "路径各段 minutes 之和不得超过该步骤的 time；若该步骤 time 为 0，则不得超过 ACTION_TIME。",
    "每个 movement 必须写 stepIndex（对应 STEPS 的 1-based 序号）；没有 steps 时写 0。",
    "只有 DOORS 中实际存在且未锁、未封存的门才能作为可通行边；被锁、封存的门不能作为可通行边。",
    "如果某一步无法确定目标地点或不存在合法路径，不要为该步输出 movement；不要猜一个近似地点。",
    '只返回 JSON：{"movements":[{"stepIndex":1,"targetPlaceId":"...","path":[{"fromPlaceId":"...","toPlaceId":"...","doorId":"...","minutes":0}],"reason":"..."}],"reason":"..."}'
  ].join("\n");
  const user = [
    "<PLAYER_ACTION>", String(input || ""), "</PLAYER_ACTION>",
    "<ACTION_LABEL>", String(action.label || ""), "</ACTION_LABEL>",
    "<ACTION_DESCRIPTION>", String(action.description || ""), "</ACTION_DESCRIPTION>",
    "<ACTOR_LOCATION>", String(actor?.location || ""), "</ACTOR_LOCATION>",
    "<ACTION_TIME>", String(Number(action?.time) || 0), "</ACTION_TIME>",
    "<STEPS>", JSON.stringify(steps, null, 2), "</STEPS>",
    "<WORLDBOOK_CONTEXT>", String(lore || "").slice(0, 4000) || "无", "</WORLDBOOK_CONTEXT>",
    "<PLACES>", JSON.stringify(places, null, 2), "</PLACES>",
    "<DOORS>", JSON.stringify(doors.slice(0, 40), null, 2), "</DOORS>",
    "只返回一个 JSON 对象。"
  ].join("\n");
  return { system, user };
}

function normalizeMovementSequence(raw, plan, world, actor) {
  const steps = Array.isArray(plan?.steps) ? plan.steps : [];
  const source = Array.isArray(raw?.movements) ? raw.movements : [];
  const resolved = [];
  const usedSteps = new Set();
  let currentLocation = String(actor?.location || "").trim();
  for (const item of source.slice(0, 6)) {
    const requestedStep = Number(item?.stepIndex) || 0;
    const stepIndex = steps.length
      ? (Number.isInteger(requestedStep) && requestedStep >= 1 && requestedStep <= steps.length ? requestedStep : 0)
      : 0;
    if (!steps.length && requestedStep !== 0) continue;
    if (stepIndex > 0 && usedSteps.has(stepIndex)) continue;
    const step = stepIndex > 0 ? steps[stepIndex - 1] : null;
    const maxMinutes = step ? Math.max(0, Number(step.time) || 0) : Math.max(0, Number(plan?.action?.time) || 0);
    const simulatedActor = { ...(actor || {}), location: currentLocation };
    const resolution = normalizeMovementResolution(item, world, simulatedActor, maxMinutes, steps.length);
    if (!resolution?.plan) continue;
    if (locationsShareScene(currentLocation, resolution.targetName)) continue;
    const simulatedWorld = {
      ...world,
      actors: (world?.actors || []).map((entry) => entry?.id === actor?.id ? { ...entry, location: currentLocation } : entry)
    };
    const validation = validateMovementPlan(simulatedWorld, actor?.id, resolution.targetName, resolution.plan, { maxMinutes });
    if (!validation.ok) continue;
    resolved.push({ ...resolution, stepIndex, plan: resolution.plan });
    currentLocation = resolution.targetName;
    if (stepIndex > 0) usedSteps.add(stepIndex);
  }
  return resolved;
}

function applyMovementSequence(plan, resolutions) {
  if (!plan || !Array.isArray(resolutions) || !resolutions.length) return;
  const steps = Array.isArray(plan.steps) ? plan.steps : [];
  const updateLocations = (effects, targetName, addIfMissing) => {
    let found = false;
    const updated = (effects || []).map((effect) => {
      if (effect?.op !== "location" || (effect.who && effect.who !== "self")) return effect;
      found = true;
      return { ...effect, value: targetName, ...(effect.location ? { location: targetName } : {}) };
    });
    if (!found && addIfMissing) updated.push({ op: "location", who: "self", value: targetName });
    return updated;
  };
  for (const resolution of resolutions) {
    if (resolution.stepIndex > 0) {
      const step = steps[resolution.stepIndex - 1];
      if (step) step.effects = updateLocations(step.effects, resolution.targetName, true);
    } else if (Array.isArray(plan.action?.effects)) {
      plan.action.effects = updateLocations(plan.action.effects, resolution.targetName, true);
    }
  }
  const combinedPath = resolutions.flatMap((resolution) => resolution.plan?.path || []);
  if (combinedPath.length) {
    plan.action = {
      ...plan.action,
      movementPlan: {
        from: resolutions[0].plan.from,
        to: resolutions[resolutions.length - 1].plan.to,
        path: combinedPath,
        reason: resolutions.map((resolution) => resolution.plan?.reason).filter(Boolean).join(" / ") || "ai-movement-sequence-resolution"
      }
    };
  }
}

function applyMovementResolution(plan, resolution) {
  if (!plan || !resolution?.targetName) return;
  const updateLocations = (effects, addIfMissing = false) => {
    let found = false;
    const updated = (effects || []).map((effect) => {
      if (effect?.op !== "location" || (effect.who && effect.who !== "self")) return effect;
      found = true;
      return { ...effect, value: resolution.targetName, ...(effect.location ? { location: resolution.targetName } : {}) };
    });
    if (!found && addIfMissing) updated.push({ op: "location", who: "self", value: resolution.targetName });
    return updated;
  };
  const steps = Array.isArray(plan.steps) ? plan.steps : [];
  const selectedStep = resolution.stepIndex > 0 ? steps[resolution.stepIndex - 1] : null;
  if (Array.isArray(plan.action?.effects)) plan.action.effects = updateLocations(plan.action.effects, steps.length <= 1);
  if (steps.length) {
    for (const step of steps) {
      if (Array.isArray(step?.effects)) step.effects = updateLocations(step.effects, step === selectedStep);
    }
  }
  plan.action = { ...plan.action, movementPlan: resolution.plan || null };
}

function clearAttemptAfterMovementRepair(plan) {
  if (!plan?.action) return;
  const stripAttempt = (value) => String(value || "").replace(/^尝试[:：]\s*/, "");
  if (plan.action.attempt === true) {
    plan.action.attempt = false;
    plan.action.label = stripAttempt(plan.action.label);
    if (plan.action.successText) plan.action.successText = stripAttempt(plan.action.successText);
    if (plan.action.failureText) plan.action.failureText = stripAttempt(plan.action.failureText);
    plan.action.attemptReasons = [];
  }
  for (const step of plan.steps || []) {
    if (step?.attempt !== true) continue;
    step.attempt = false;
    step.label = stripAttempt(step.label);
    if (step.successText) step.successText = stripAttempt(step.successText);
    if (step.failureText) step.failureText = stripAttempt(step.failureText);
    step.attemptReasons = [];
  }
}

function movementRepairStatus(plan, world, actor) {
  const effects = [...(plan?.action?.effects || []), ...((plan?.steps || []).flatMap((step) => step?.effects || []))];
  const targets = effects
    .filter((effect) => effect?.op === "location" && (!effect.who || effect.who === "self"))
    .map((effect) => String(effect.value ?? effect.location ?? "").trim())
    .filter(Boolean);
  const normalizedPlan = normalizeMovementPlan(plan?.action?.movementPlan);
  const target = targets[targets.length - 1] || String(normalizedPlan?.to || "").trim();
  if (!target) return { needs: false, target: "" };
  const hasLocationEffect = targets.length > 0;
  const actorLocation = String(actor?.location || "").trim();
  const knownNames = [
    ...(world?.places || []).map((place) => String(place?.name || "").trim()),
    ...(world?.actors || []).map((entry) => String(entry?.location || "").trim())
  ].filter(Boolean);
  const exactPlace = knownNames.some((name) => normalizeLocation(name) === normalizeLocation(target));
  const sameScene = Boolean(actorLocation) && locationsShareScene(actorLocation, target);
  const hasPlan = Boolean(normalizedPlan);
  const exactKnownName = (value) => knownNames.some((name) => normalizeLocation(name) === normalizeLocation(value));
  const exactPath = !normalizedPlan || normalizedPlan.path.every((segment) => exactKnownName(segment.from) && exactKnownName(segment.to));
  const pathMinutes = (normalizedPlan?.path || []).reduce((total, segment) => total + (Number(segment.minutes) || 0), 0);
  const actionTime = Number(plan?.action?.time) || 0;
  const exceedsActionTime = hasPlan && actionTime > 0 && pathMinutes > actionTime;
  return {
    needs: !hasLocationEffect || !exactPlace || (!sameScene && !hasPlan) || (hasPlan && !exactPath) || exceedsActionTime,
    target,
    actorLocation
  };
}

function loreFor(bootstrap, { input, scenario = {}, actor = {} }) {
  const parts = [];
  for (const book of bootstrap?.worldbooks || []) {
    try {
      const result = evaluateWorldbook(book, {
        messages: [input, scenario?.title || "", scenario?.scene?.name || ""],
        activeCharacterId: actor?.id,
        presentCharacterIds: [actor?.id].filter(Boolean),
        turn: 0,
        seed: "custom-action"
      });
      parts.push(...(result.activeEntries || []).map((entry) => entry.content));
    } catch (_) {}
  }
  return parts.join("\n\n");
}

export async function judgeAction(body = {}, bootstrap = null) {
  const input = String(body.input || "").trim();
  const playerInput = String(body.playerInput || "").trim();
  if (!input) throw new Error("行动描述不能为空");
  const preset = actionPreset(body.actionPreset || body.preset);
  if (!preset) throw new Error("动作卡预设是必选项，请先选择预设");
  const requestedMode = String(body.mode || "strict");
  const mode = ["strict", "relaxed", "unlimited"].includes(requestedMode) ? requestedMode : "strict";
  const promptProfile = String(body.promptProfile || "economy");
  const lore = loreFor(bootstrap, { input, scenario: body.scenario || {}, actor: body.actor || {} });
  let action;
  let temporaryEntities = [];
  let injuries = [];
  let automations = [];
  let causality = { violation: false, severity: "none", reason: "" };
  let generatedBy = "ai";
  const usage = [];
  const call = async (opts) => {
    const result = await complete(opts);
    if (Array.isArray(result.usage)) usage.push(...result.usage);
    return result.text;
  };
  try {
    const prompt = buildCustomActionPrompt({
      input,
      actor: body.actor || {},
      scenario: body.scenario || {},
      world: body.world || {},
      recent: Array.isArray(body.recent) ? body.recent : [],
      mode,
      promptProfile,
      lore: lore.slice(0, promptProfile === "economy" ? 3000 : 6000),
      actionPreset: preset.name,
      presetWeight: preset.weight,
      presetStat: preset.stat,
      presetMaxMinutes: preset.maxMinutes,
      interpreter: preset.interpreter || "specialized",
      labelWeights: actionLabelWeights("specialized", preset.name),
      currency: body.currency || null
    });
    let raw;
    try {
      raw = parseJsonText(await call({ system: prompt.system, user: prompt.user, maxTokens: 2200, temperature: 0.4 }));
    } catch (firstError) {
      const firstMessage = String(firstError?.message || "");
      // 鉴权/余额/超时/网络类错误重试没有意义；JSON 格式/空正文类错误给一次更严格的 JSON 重试。
      if (/API (401|402|403|404)|无效|余额|未配置|权限|not found|请先|abort|timeout|timed out|超时|failed to fetch|network|load failed|econn|enotfound|context length|maximum context|too many tokens|token limit|上下文.*(长|超|不够)|超出.*上下文|max_tokens|max_completion_tokens/i.test(firstMessage)) throw firstError;
      raw = parseJsonText(await call({ system: prompt.system + "\n\n【重试】上一次输出不是合法 JSON；这次只返回一个合法 JSON 对象，不要 Markdown、解释或前后缀。", user: prompt.user, maxTokens: 2600, temperature: 0.3 }));
    }
    let plan = normalizeCustomActionPlan(raw, { input });
    if (planCreatesExistingObject(plan, body.world)) {
      try {
        const retryPrompt = {
          system: prompt.system + "\n\n【纠正】上一次输出对已经存在的对象使用了 object-create。已存在的物品不能再创建；请改用 object-state/object-transfer 更新它。若是容器被取用，请更新 container 的剩余量，不要重复创建同一个 id。",
          user: prompt.user
        };
        const retryRaw = parseJsonText(await call({ system: retryPrompt.system, user: retryPrompt.user, maxTokens: 2200, temperature: 0.25 }));
        const retryPlan = normalizeCustomActionPlan(retryRaw, { input });
        if (!planCreatesExistingObject(retryPlan, body.world)) {
          raw = retryRaw;
          plan = retryPlan;
        }
      } catch (_) {}
    }
    let usedInterpreter = preset.interpreter || "specialized";
    let fallbackUsed = false;
    let fallbackReason = "";
    let interpretation = plan.interpretation || {};
    let movementInput = input;
    const generalReason = actionInterpreterFallbackReason(plan, preset);
    if (generalReason) {
      try {
        const generalInput = playerInput || (input.startsWith(preset.name + " ") ? input.slice(preset.name.length + 1).trim() : input);
        const generalPrompt = buildCustomActionPrompt({
          input: generalInput,
          actor: body.actor || {},
          scenario: body.scenario || {},
          world: body.world || {},
          recent: Array.isArray(body.recent) ? body.recent : [],
          mode,
          promptProfile,
          lore: lore.slice(0, promptProfile === "economy" ? 3000 : 6000),
          actionPreset: "",
          presetWeight: null,
          presetStat: "",
          presetMaxMinutes: 0,
          interpreter: "general",
          labelWeights: actionLabelWeights("general"),
          currency: body.currency || null
        });
        const generalRaw = parseJsonText(await call({ system: generalPrompt.system, user: generalPrompt.user, maxTokens: 2200, temperature: 0.35 }));
        const generalPlan = normalizeCustomActionPlan(generalRaw, { input: generalInput });
        if (!planCreatesExistingObject(generalPlan, body.world)) {
          raw = generalRaw;
          plan = generalPlan;
          usedInterpreter = "general";
          fallbackUsed = true;
          fallbackReason = generalReason;
          interpretation = generalPlan.interpretation || {};
          movementInput = generalInput;
        }
      } catch (_) {}
    }
    const initialMovement = movementRepairStatus(plan, body.world, body.actor);
    const actionLocationEffects = (plan.action?.effects || []).filter((effect) => effect?.op === "location" && (!effect.who || effect.who === "self"));
    const stepLocationEffects = (plan.steps || []).flatMap((step) => step?.effects || []).filter((effect) => effect?.op === "location" && (!effect.who || effect.who === "self"));
    let sequenceApplied = false;
    let resolutionApplied = false;
    const hasSteps = (plan.steps || []).length > 0;
    const hasMultipleSteps = (plan.steps || []).length > 1;
    const needsMovementSequence = !stepLocationEffects.length && (
      (preset.name === "移动" && (hasSteps || !actionLocationEffects.length)) ||
      (hasMultipleSteps && actionLocationEffects.length > 0)
    );
    if (needsMovementSequence) {
      try {
        const sequencePrompt = movementSequencePrompt({ plan, world: body.world, actor: body.actor, input: movementInput, lore });
        const sequenceRaw = parseJsonText(await call({ system: sequencePrompt.system, user: sequencePrompt.user, maxTokens: 1400, temperature: 0.15 }));
        const sequence = normalizeMovementSequence(sequenceRaw, plan, body.world, body.actor);
        if (sequence.length) {
          applyMovementSequence(plan, sequence);
          sequenceApplied = true;
        }
      } catch (_) {}
    }
    if (!sequenceApplied && initialMovement.needs) {
      try {
        const resolverPrompt = movementResolverPrompt({ plan, world: body.world, actor: body.actor, input: movementInput, lore });
        const resolverRaw = parseJsonText(await call({ system: resolverPrompt.system, user: resolverPrompt.user, maxTokens: 1200, temperature: 0.15 }));
        const resolution = normalizeMovementResolution(resolverRaw, body.world, body.actor, Number(plan.action?.time) || 0, Array.isArray(plan.steps) ? plan.steps.length : 0);
        if (resolution) {
          applyMovementResolution(plan, resolution);
          resolutionApplied = true;
        }
      } catch (_) {}
    }
    if ((sequenceApplied || resolutionApplied) && preset.name === "移动") clearAttemptAfterMovementRepair(plan);
    clampObservationTimes(plan, preset);
    action = plan.action;
    action.steps = plan.steps;
    action.preset = preset.name;
    action.presetWeight = preset.weight;
    action.presetStat = preset.stat;
    action.presetMaxMinutes = preset.maxMinutes;
    action.interpreter = usedInterpreter;
    action.resolvedLabel = interpretation.resolvedLabel || (fallbackUsed ? "" : preset.name);
    action.confidence = Number.isFinite(interpretation.confidence) ? interpretation.confidence : null;
    action.fallbackUsed = fallbackUsed;
    action.fallbackReason = fallbackUsed ? fallbackReason : "";
    action.intent = typeof raw?.intent === "string" && raw.intent.trim() ? raw.intent.trim() : "normal";
    action.shopQuery = String(raw?.shopQuery || "");
    action.orderId = String(raw?.orderId || "");
    action.attempt = raw?.attempt === true;
    temporaryEntities = (Array.isArray(raw?.temporaryEntities) ? raw.temporaryEntities : []).slice(0, 8).map((entity) => entity?.kind === "shop" || entity?.commerce ? normalizeVenue(entity) : normalizeEntityState(entity));
    injuries = (Array.isArray(raw?.injuries) ? raw.injuries : []).slice(0, 12).map((injury) => normalizeInjury(injury, { at: Number(body.world?.time) || 0, actorId: body.actor?.id || "" }));
    automations = (Array.isArray(raw?.automations) ? raw.automations : []).slice(0, 16).map((rule) => normalizeAutomation(rule, Number(body.world?.time) || 0));
    const cause = raw?.causality && typeof raw.causality === "object" ? raw.causality : {};
    const negative = cause.violation === true || raw?.causalityViolation === true || cause.assessment === "negative";
    const assessment = ["positive", "neutral", "negative"].includes(cause.assessment) ? cause.assessment : (negative ? "negative" : "neutral");
    causality = {
      assessment,
      violation: negative,
      severity: ["minor", "major", "severe"].includes(cause.severity) ? cause.severity : (negative ? "minor" : "none"),
      reason: String(cause.reason || raw?.causalityReason || "")
    };
    generatedBy = action.source || "ai";
  } catch (error) {
    // 不再静默回退成“自动成功/自动失败”的假裁决：把真实原因交给前端，恢复行动前状态并允许重试。
    throw new Error("AI 无法裁决这次行动：" + String(error?.message || error || "未知错误"));
  }
  try {
    const guard = repairMoneyAndSaleEffects({ action, steps: action?.steps || [], automations, input: playerInput || input, actor: body.actor || {}, currency: body.currency || null, world: body.world || null });
    if (guard.changed) action.moneyGuard = { changed: true, notes: guard.notes };
  } catch (_) {}
  clampObservationTimes({ action, steps: action?.steps || [] }, preset);
  return {
    ok: true,
    action,
    steps: action?.steps || [],
    intent: action?.intent || "normal",
    shopQuery: action?.shopQuery || "",
    orderId: action?.orderId || "",
    temporaryEntities,
    injuries,
    automations,
    causality,
    attempt: action?.attempt === true,
    generatedBy,
    mode,
    interpreter: action?.interpreter || "",
    fallbackUsed: action?.fallbackUsed === true,
    fallbackReason: action?.fallbackReason || "",
    usage
  };
}
