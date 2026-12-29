// 独立手机版叙述/审计/阅读器裁切：直接调用云端模型，复用桌面版提示词与风格校验。
import { buildNarrationPrompt, buildNarrationAuditPrompt, normalizeNarration, compactNarrationState } from "/packages/framework/src/scenario.js";
import { sanitizeNarrationText, narrationStyleIssues, normalizeNarrationScene } from "/packages/framework/src/narration-style.js";
import { detailCoverage } from "/packages/framework/src/narrator-details.js";
import { defaultScenarioSchedule } from "/packages/framework/src/scenario-time.js";
import { parseJsonText, looksLikeNarrationProse } from "./offline-util.js";
import { complete } from "./offline-ai.js";
import { terminalEvidence, stripUnbackedTerminalClaims } from "./terminal-claims.js";

function narrateLore(bootstrap, promptProfile) {
  const parts = [];
  for (const book of bootstrap?.worldbooks || []) {
    for (const entry of book.entries || []) {
      if (!entry.content) continue;
      parts.push(`【${entry.title || ""}】${String(entry.content).slice(0, 1000)}`);
      if (parts.join("\n\n").length > 6000) break;
    }
    if (parts.join("\n\n").length > 6000) break;
  }
  return parts.join("\n\n").slice(0, promptProfile === "economy" ? 1200 : 6000);
}

export async function narrate(body = {}, bootstrap = null) {
  const promptProfile = String(body.promptProfile || "economy");
  const lore = narrateLore(bootstrap, promptProfile);
  const requiredDetails = (Array.isArray(body.requiredDetails) ? body.requiredDetails : []).map((item) => String(item || "").trim()).filter(Boolean).slice(0, 12);
  const endingMode = ["none", "chapter", "story"].includes(body.endingMode) ? body.endingMode : "none";
  // 移动端默认“场景流”叙事：场景体验优先，不再按 15 段/强制心理/强制钩子/报菜名清单填表。
  const narrativeProfile = body.narrativeProfile === "standard" ? "standard" : "scene";
  const sceneMode = narrativeProfile === "scene";
  const prompt = buildNarrationPrompt({
    narrativeProfile,
    input: body.input || "",
    action: body.action || {},
    result: body.result || {},
    actor: body.actor || {},
    scenario: body.scenario || {},
    before: body.before || {},
    after: body.after || {},
    recent: Array.isArray(body.recent) ? body.recent : [],
    lore,
    outcomes: Array.isArray(body.outcomes) ? body.outcomes : [],
    penalty: body.penalty || null,
    automations: Array.isArray(body.automations) ? body.automations : [],
    facts: Array.isArray(body.facts) ? body.facts : [],
    requiredDetails,
    endingMode,
    attemptReasons: Array.isArray(body.attemptReasons) ? body.attemptReasons : [],
    reasons: Array.isArray(body.reasons) ? body.reasons : [],
    blocker: body.blocker || null,
    schedule: Array.isArray(body.schedule) && body.schedule.length ? body.schedule : (Array.isArray(body.scenario?.schedule) && body.scenario.schedule.length ? body.scenario.schedule : defaultScenarioSchedule()),
    nextSchedule: body.nextSchedule || null,
    currency: body.currency || null,
    deliveries: Array.isArray(body.deliveries) ? body.deliveries : [],
    notices: Array.isArray(body.notices) ? body.notices : []
  });
  const allowedFacts = new Map((Array.isArray(body.facts) ? body.facts : []).map((item) => [String(item?.id || ""), String(item?.text || "")]));
  let text = "";
  let facts = [];
  let items = null;
  let scene = null;
  let generatedBy = "ai";
  let fallbackReason = "";
  let errorMessage = "";
  let styleRetryUsed = false;
  let structureRetryUsed = false;
  let styleIssues = [];
  const usage = [];
  const call = async (opts) => {
    const result = await complete(opts);
    if (Array.isArray(result.usage)) usage.push(...result.usage);
    return result.text;
  };
  const extractNarration = (rawText) => {
    let parsed = null;
    try {
      parsed = parseJsonText(rawText);
    } catch (parseError) {
      // 真实模型（尤其长文/推理模型）偶尔不按 JSON 包装，直接返回一整段叙述正文。
      // 这不是失败：只要正文足够长且不是 JSON/报错/拒答，就按纯文本叙述接收；不伪造 facts/items/scene。
      const plain = looksLikeNarrationProse(rawText);
      if (plain) {
        return { text: normalizeNarration({ text: plain }), facts: [], items: null, scene: null, plainText: true };
      }
      throw parseError;
    }
    const narrationText = normalizeNarration(parsed);
    const rawFacts = Array.isArray(parsed?.facts) ? parsed.facts : [];
    const rawItems = Array.isArray(parsed?.items) ? parsed.items : null;
    const parsedItems = rawItems === null ? null : [...new Set(rawItems.map((item) => String(item?.name || item || "").trim()).filter((name) => name && narrationText.includes(name)))].slice(0, 8);
    const byText = new Map([...allowedFacts.entries()].map(([id, value]) => [value, id]));
    const ids = rawFacts.map((item) => {
      if (typeof item === "string") return allowedFacts.has(item) ? item : byText.get(item) || "";
      const id = String(item?.id || "");
      if (id && allowedFacts.has(id)) return id;
      return byText.get(String(item?.text || "")) || "";
    });
    if (ids.some((id) => !id)) throw new Error("narrator fact is not in approved facts");
    const sceneValue = normalizeNarrationScene(parsed?.scene, { location: body.actor?.location || body.after?.actors?.find((item) => item.id === body.actor?.id)?.location || "" });
    return { text: narrationText, facts: [...new Set(ids)].slice(0, 12).map((id) => allowedFacts.get(id)), items: parsedItems, scene: sceneValue };
  };
  try {
    let rawText;
    try {
      rawText = await call({ system: prompt.system, user: prompt.user, maxTokens: 4600, temperature: 0.75 });
    } catch (firstError) {
      const firstMessage = String(firstError?.message || "");
      // 鉴权/余额/超时/网络错误不重试；空正文/JSON 损坏给一次更严格的 JSON 重试。
      if (/API (401|402|403|404)|无效|余额|未配置|权限|not found|请先|abort|timeout|timed out|超时|failed to fetch|network|load failed|econn|enotfound|context length|maximum context|too many tokens|token limit|上下文.*(长|超|不够)|超出.*上下文|max_tokens|max_completion_tokens/i.test(firstMessage)) throw firstError;
      rawText = await call({ system: prompt.system + "\n\n【重试】上一次没有返回合法 JSON；这次只返回一个合法 JSON 对象（含 text 字段），不要 Markdown/解释或前后缀。", user: prompt.user, maxTokens: 4600, temperature: 0.65 });
    }
    const first = extractNarration(rawText);
    text = first.text;
    facts = first.facts;
    items = first.items;
    scene = first.scene;
    const firstStyle = narrationStyleIssues(text, { endingMode, narrativeProfile });
    if (firstStyle.severe) {
      styleRetryUsed = true;
      styleIssues = firstStyle.issues;
      try {
        const retryUser = prompt.user + "\n<STYLE_RETRY>" + JSON.stringify({
          endingMode,
          issues: firstStyle.issues,
          instruction: sceneMode
            ? "只重写叙述文本，不要解释问题。保持行动结果和既有事实；按场景流笔法写：通常 9–15 个逻辑段、约 900–1500 个中文字符（不少于 7 段/700 字），第三人称（首次出现用玩家角色名，叙述层不用“你/我”指代玩家），自然、具体、克制；不要写成行动报告/清单，不要逐项复述 RESULT/OUTCOMES，不要用“首先/其次/最后/行动成功/行动失败/判定/结算/耗时”当骨架；不强制心理段与钩子；删除套话、终局宣告和总结式收尾；把结果写进现场变化（物件、动作、对白、身体反应、时间流动）。"
            : "只重写叙述文本，不要解释问题。保持行动结果和既有事实，删除同义反复、终局宣告、总结式收尾和生硬腔；按风格契约输出至少 15 个逻辑段、约 1200-2600 个中文字符的自然中文，至少 1 段（）心理描写（每段只写 1 句、不超过 40 字，只补充当下感受或含蓄暗示，不写明确计划、决定或指向未来/未出场人物的结论），文末留下具体钩子（他人反应/未完成动作/心理/临近日程）；短行动也要展开完整过程、环境、反应与钩子。"
        }) + "</STYLE_RETRY>";
        const retry = extractNarration(await call({ system: prompt.system, user: retryUser, maxTokens: 4600, temperature: 0.55 }));
        if (retry?.text) {
          text = retry.text;
          facts = retry.facts;
          items = retry.items;
          scene = retry.scene || scene;
        }
      } catch (_) {}
      styleIssues = narrationStyleIssues(text, { endingMode, narrativeProfile }).issues;
    }
    const firstStructure = narrationStyleIssues(text, { endingMode, narrativeProfile });
    const structureRetryIssues = sceneMode ? ["too-few-paragraphs", "too-short", "report-tone", "cliche-pile", "mechanical-transitions", "second-person", "first-person"] : ["too-few-paragraphs", "missing-thought", "missing-hook", "too-short"];
    if (firstStructure.severe && firstStructure.issues.some((item) => structureRetryIssues.includes(item))) {
      structureRetryUsed = true;
      try {
        const retryUser = prompt.user + "\n<STRUCTURE_RETRY>" + JSON.stringify({
          issues: firstStructure.issues,
          paragraphs: firstStructure.paragraphs,
          chars: firstStructure.chars,
          instruction: sceneMode
            ? "只重写叙述文本。不要写成报告或清单；通常 9–15 个逻辑段、约 900–1500 个中文字符（不少于 7 段/700 字）；按场景流笔法：第三人称（首次出现用玩家角色名，叙述层不用“你/我”指代玩家）、具体细节有取舍、对白像活人说话、结果藏在现场变化里、结尾落在一个具体动作/物件/对白/安静画面上；不要复述 RESULT/OUTCOMES 字段，不要用“首先/其次/最后/行动成功/失败/判定/结算/耗时”当骨架；不强制心理段与钩子；保持行动结果、事实与已有画面细节。"
            : "只重写叙述文本。必须至少 15 个逻辑段（每段单独成行、空行分隔）、约 1200-2600 个中文字符、至少 1 段用（）包裹的角色心理描写（每段只写 1 句、不超过 40 字，只作当前补充与含蓄暗示，不写明确计划、决定或未来指向），文末必须有具体钩子；保持行动结果、事实与已有画面细节，不要只加空段凑数。"
        }) + "</STRUCTURE_RETRY>";
        const retry = extractNarration(await call({ system: prompt.system, user: retryUser, maxTokens: 4600, temperature: 0.62 }));
        if (retry?.text) {
          text = retry.text;
          facts = retry.facts;
          items = retry.items;
          scene = retry.scene || scene;
        }
      } catch (_) {}
      styleIssues = narrationStyleIssues(text, { endingMode, narrativeProfile }).issues;
    }
    if (requiredDetails.length) {
      const coverage = detailCoverage(text, requiredDetails);
      if (coverage.covered.length < coverage.min) {
        const retryUser = prompt.user + "\n<DETAIL_RETRY>" + JSON.stringify({ requiredDetails, missing: coverage.missing, minimum: coverage.min }) + "</DETAIL_RETRY>";
        let retry = null;
        try {
          retry = extractNarration(await call({ system: prompt.system, user: retryUser, maxTokens: 4600, temperature: 0.65 }));
        } catch (_) {}
        if (retry?.text) {
          text = retry.text;
          facts = retry.facts;
          items = retry.items;
          scene = retry.scene || scene;
        }
        const after = detailCoverage(text, requiredDetails);
        if (after.covered.length < after.min) {
          const detailFallback = String(body.detailFallback || "").trim();
          if (detailFallback) text = detailFallback;
          facts = [];
          items = null;
          generatedBy = "fallback";
          fallbackReason = "required-details-not-covered";
        }
      }
    }
  } catch (error) {
    generatedBy = "fallback";
    errorMessage = String(error?.message || error || "narration-generation-failed");
    fallbackReason = errorMessage;
  }
  // 终端通知 WYSIWYG：旁白声称终端提示/新消息/新邮件/未读红点，但本轮没有真实终端消息/通知/配送支撑时，
  // 先让模型修订；仍不干净就本地删掉这些句子；删空则显式失败，不把虚构通知展示给玩家。
  let terminalClaimRetryUsed = false;
  let terminalClaimsRemoved = [];
  if (generatedBy !== "fallback" && String(text || "").trim()) {
    const evidence = terminalEvidence({
      outcomes: Array.isArray(body.outcomes) ? body.outcomes : [],
      deliveries: Array.isArray(body.deliveries) ? body.deliveries : [],
      notices: Array.isArray(body.notices) ? body.notices : [],
      automations: Array.isArray(body.automations) ? body.automations : []
    });
    let check = stripUnbackedTerminalClaims(text, evidence);
    if (check.unbacked.length) {
      terminalClaimRetryUsed = true;
      try {
        const repairSystem = [
          "你是 V-model 的叙述修订器，只修订文本，不推进剧情、不改结果。",
          "上一版叙述声称了终端提示音、新消息、新邮件、通知、未读红点/光点或屏幕亮起，但本轮没有真实的终端消息/通知/配送支撑。",
          "必须删除或改写所有这类未落实的终端通知描写；保留其余场景、动作、对白、心理、时间与结果，不要新增任何终端提示/消息/邮件/红点。",
          "只返回 JSON：{\"text\":\"完整修订后的叙述\"}，不要 Markdown 或解释。"
        ].join("\n");
        const repairUser = [
          "<NARRATION>", String(text || ""), "</NARRATION>",
          "<UNBACKED_TERMINAL_SENTENCES>", JSON.stringify(check.unbacked), "</UNBACKED_TERMINAL_SENTENCES>",
          "<EVIDENCE>", JSON.stringify(evidence), "</EVIDENCE>",
          "只删改未落实的终端通知，其余尽量原样保留；返回 JSON。"
        ].join("\n");
        const fixed = extractNarration(await call({ system: repairSystem, user: repairUser, maxTokens: 4600, temperature: 0.55 }));
        if (fixed?.text) {
          text = fixed.text;
          facts = fixed.facts || [];
          items = fixed.items;
          scene = fixed.scene || scene;
        }
      } catch (_) {}
      check = stripUnbackedTerminalClaims(text, evidence);
      if (check.unbacked.length) {
        terminalClaimsRemoved = check.unbacked;
        text = check.text;
        if (!String(text || "").trim()) throw new Error("叙述包含未实际发生的终端提示，已拦截；请重试。");
      }
    }
  }
  text = sanitizeNarrationText(text, { endingMode });
  if (scene?.description) scene = { ...scene, description: sanitizeNarrationText(scene.description, { endingMode }) };
  styleIssues = narrationStyleIssues(text, { endingMode, narrativeProfile }).issues;
  if (!text) {
    generatedBy = "fallback";
    if (!fallbackReason) fallbackReason = fallbackReason || "empty-narration";
    const detailFallback = String(body.detailFallback || "").trim();
    if (detailFallback) text = detailFallback;
    else if (Array.isArray(body.outcomes) && body.outcomes.length) {
      text = body.outcomes.map((item) => item.result?.check?.success ? (item.action?.successText || "行动成功。") : (item.action?.failureText || "行动失败。")).join("\n\n");
    } else {
      text = body.action?.check?.type === "none" ? (body.action?.successText || "行动完成。") : (body.result?.check?.success ? (body.action?.successText || "行动成功。") : (body.action?.failureText || "行动失败。"));
    }
  }
  return {
    ok: true, text, scene, facts, items, generatedBy, fallbackReason, error: errorMessage, endingMode,
    narrativeProfile, styleRetryUsed, structureRetryUsed, styleIssues, terminalClaimRetryUsed, terminalClaimsRemoved,
    styleStats: { ...narrationStyleIssues(text, { endingMode, narrativeProfile }) },
    usage
  };
}

export async function auditNarration(body = {}) {
  const promptProfile = String(body.promptProfile || "economy");
  const auditAfter = promptProfile === "economy" ? compactNarrationState(body.after || {}) : (body.after || {});
  const prompt = buildNarrationAuditPrompt({
    input: body.input || "",
    action: body.action || {},
    result: body.result || {},
    outcomes: Array.isArray(body.outcomes) ? body.outcomes : [],
    after: auditAfter,
    facts: Array.isArray(body.facts) ? body.facts : [],
    text: body.text || "",
    deliveries: Array.isArray(body.deliveries) ? body.deliveries : [],
    notices: Array.isArray(body.notices) ? body.notices : [],
    playerName: String(body.playerName || body.actorName || "").trim()
  });
  let audit = { ok: true, unsupported: [] };
  let usage = [];
  try {
    const result = await complete({ system: prompt.system, user: prompt.user, maxTokens: 700, temperature: 0.1 });
    usage = result.usage || [];
    const parsed = parseJsonText(result.text);
    audit = {
      ok: parsed?.ok !== false,
      conflicts: Array.isArray(parsed?.conflicts) ? parsed.conflicts.map((item) => String(item || "")).filter(Boolean).slice(0, 8) : [],
      unsupported: Array.isArray(parsed?.unsupported) ? parsed.unsupported.map((item) => String(item || "")).filter(Boolean).slice(0, 8) : []
    };
  } catch (_) {}
  return { ok: true, audit, usage };
}

export async function segmentReader(body = {}) {
  const text = String(body.text || "").trim();
  if (!text) throw new Error("需要待裁切的完整文本");
  const stateChanges = (Array.isArray(body.stateChanges) ? body.stateChanges : [])
    .map((change) => ({ id: String(change?.id || "").trim(), label: String(change?.label || "").trim() }))
    .filter((change) => change.id && change.label)
    .slice(0, 32);
  const stateChangeIds = new Set(stateChanges.map((change) => change.id));
  const rawSceneChange = body.sceneChange && typeof body.sceneChange === "object" ? body.sceneChange : null;
  const sceneChange = rawSceneChange ? {
    name: String(rawSceneChange.name || "").trim().slice(0, 80),
    description: String(rawSceneChange.description || "").trim().slice(0, 520),
    changedAfter: rawSceneChange.changedAfter !== null && rawSceneChange.changedAfter !== undefined && Number.isInteger(Number(rawSceneChange.changedAfter)) && Number(rawSceneChange.changedAfter) >= 0 ? Number(rawSceneChange.changedAfter) : null
  } : null;
  const system = `你是 V-model 阅读器的二次裁切与判定器。只做排版裁切，不改写、不新增、不删除事实，不改变说话人和顺序。

输入是 AI 已经生成完毕的一整段回复。请把它切成适合玩家逐次点击阅读的 beats：
- 一页只承载一个类型、一个逻辑单元；页数由内容决定，不设固定页数，不得为了凑字数合并不同逻辑单元。
- 旁白内部也要按逻辑单元拆页：动作步骤、位置推进、环境描写、物件/信息观察、状态变化等各自成页；同一个逻辑单元内的多句应合并，不要按句号机械切碎，也不要把同一逻辑单元拆成多句页。
- 角色对白按说话人切分；同一说话人的一段连续发言为一个 beat；不同说话人分开。
- 心理描写、引用、系统提示各自按类型和逻辑单元切分；不得与旁白或对白混在同一 beat。
- 不得把不同逻辑单元合并成一个大段；也不得为了填满页面把下一步动作、路上过程、目的地描写、目的地观察、心理活动合并在一起。
- 逻辑段数量：原文有至少 15 个逻辑段时，必须输出至少 15 个 beat；每一段旁白/对白/心理/引用/系统各自成 beat，不要合并。若原文少于 15 段，按原文实际逻辑单元切分，不要编造新内容。
- type 只能是 narration / speech / thought / quote / system。
- narration：旁白。
- speech：角色说出的对白，必须带 speaker；text 必须是「台词」形式（直角引号，如「不是我说，这批读数怎么全串行了？」）；旧稿的“台词”也统一改成「台词」。禁止英文引号；禁止把说话人放在台词后面。若原文是“「台词」某某答”这类形式，把说话人放进 speaker，只保留「台词」内容。
- thought：当前角色的瞬时心理，text 必须用（…）包裹，并单独成为一个 beat；不得与 speech 或 narration 混合。
- thought 必须短：每个 thought 只写 1 句、不超过 40 个中文字符；只补充当下感受/氛围或对下一步的含蓄暗示，禁止明确计划、决定、未来行动指令，禁止点名下一步要做什么/找谁/去哪里，禁止指向未出场人物或结局。原文过长的（）心理段压缩为一句，不保留整段独白。
- quote：引用、文件、条例、书名等，文本必须保留《…》包裹。
- system：系统提示、终端提示、系统通知、规则提示、PRTS 广播等系统级文本；必须单独成为一个 type 为 system 的 beat，保留在原文中的逻辑位置，不能混入旁白或对白。title 写“系统提示”或“终端提示”“PRTS 广播”等。可以同时把它加入 systemPrompts，但 beats 中的顺序是玩家阅读顺序。
- 输入中可能残留世界书旧格式：[PRTS：…]、[PRTS·…]、> PRTS // TERMINAL ACCESS、terminal 代码块、> SCENE / > LOCATION / > TIME/STATUS、[STATUS|...]、[MED|...]。这些一律视为 system，改写成 type=system 的 beat，不能保留旧标记进入旁白或对白。
- 如果没有某类文本，不要编造。
- 如果某个 beat 的语义明确发生了控件/进度变化，在该 beat 增加 effects；没有则 []。只列明确发生的变化，禁止推测未来事件。支持的 target/action：
  - 物品获得/失去/数量变化：{"target":"inventory","action":"add"|"remove","label":"压缩饼干","count":1}
  - 收到/发出通讯、终端消息：{"target":"terminal","action":"message","label":"医疗部通讯","detail":"发来一条通讯"}
  - 日程新增/变更：{"target":"schedule","action":"add","label":"08:30 外勤窗口","time":"08:30"}
  - 设备/门禁/终端设备信息：{"target":"device","action":"update","label":"示例地点门禁已释放","detail":"门禁状态：已释放"}
  - 角色状态/退场/死亡：{"target":"character","action":"exit"|"dead"|"status","label":"角色名","detail":"..."}
- effects 必须绑定到“该变化实际发生”的那个 beat；该 beat 在阅读器显示前，不得提前应用。
- 系统提示、终端提示、PRTS 广播等 system beat 仍按阅读顺序单独成页，但不能作为任何 beat 的 effects 依据；不要因为系统提示提到某个变化就提前给前文加 effects。
- effects 只写语义上已经发生的变化；包裹未拆开前不要提前写获得物品，角色未退场前不要提前写退场。
- 输入可能附带 stateChanges：这是本次行动已经结算、但尚未向玩家揭示的硬状态变化清单（id/label）。请为每个 beat 增加 commits 数组，只列出该 beat 文字中已经成立的变化 id。每个 id 最多出现一次；只能使用清单中的 id；无法判断归属时不要写；system beat 不写 commits；没有则 []。commits 只控制该变化何时对玩家可见，不能改变清单内容，也不能增加清单外变化。
- 输入可能附带 sceneChange：这是本 tick 最终到达的新场景。请为每个非 system beat 增加 sceneChanged 布尔值。sceneChanged 是**场景边界标志**：它必须放在新场景的第一个 beat，前一个 beat 是旧场景的最后一个逻辑段；禁止放在旧场景的最后一段。离开旧场景、出发、途中、走廊过渡、心理、对白、系统页必须为 false。一个 tick 最多一个 true。不要按固定两段或固定页数判断，只按正文实际场景边界。如果 sceneChange 为空，所有 sceneChanged 都为 false。若 stateChanges 中同时存在 location 变化，sceneChanged 应与该 location commit 出现在同一个新场景 beat。如果 sceneChange.changedAfter 是整数，它表示切换边界前已有多少个旧场景/过渡逻辑段，sceneChanged 应放在第 changedAfter+1 个逻辑段（新场景第一个逻辑段），不能更早或更晚。

只输出 JSON 对象，不要 Markdown：
{"beats":[{"type":"narration","text":"...","effects":[],"commits":[],"sceneChanged":false},{"type":"speech","speaker":"角色名","text":"「...」","effects":[{"target":"terminal","action":"message","label":"医疗部通讯"}],"commits":[],"sceneChanged":false},{"type":"thought","text":"（...）","effects":[],"commits":[],"sceneChanged":false},{"type":"quote","text":"《...》","effects":[],"commits":[],"sceneChanged":false},{"type":"system","title":"系统提示","text":"..."}],"systemPrompts":[{"title":"系统提示","text":"..."}]}`;
  const user = `【待裁切文本】\n${text}${stateChanges.length ? `\n\n【硬状态变化清单】\n${JSON.stringify(stateChanges)}` : ""}${sceneChange ? `\n\n【场景切换目标】\n${JSON.stringify(sceneChange)}\n只有当正文实际进入这个新场景时才把对应 beat 的 sceneChanged 设为 true；在此之前的所有出发、途中、过渡页都必须为 false。` : ""}`;
  const result = await complete({ system, user, maxTokens: 1800, temperature: 0.15 });
  const parsed = parseJsonText(result.text);
  const allowed = new Set(["narration", "speech", "thought", "quote", "system"]);
  const typeMap = { dialogue: "speech", speech: "speech", narrative: "narration", narration: "narration", inner: "thought", psychological: "thought", thought: "thought", reference: "quote", quotation: "quote", quote: "quote", system: "system", system_prompt: "system", notice: "system", radio: "system", terminal: "system", prts: "system" };
  const cleanText = (value) => String(value || "").replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "").trim();
  const beats = [];
  const systemPrompts = [];
  const pushSystem = (item) => {
    const value = cleanText(typeof item === "string" ? item : item?.text || item?.content || "");
    if (!value) return null;
    const title = cleanText(typeof item === "object" ? item?.title || item?.name || "" : "") || "系统提示";
    if (!systemPrompts.some((entry) => entry.text === value)) systemPrompts.push({ title, text: value, source: "AI 输出" });
    return { type: "system", title, text: value };
  };
  (Array.isArray(parsed.systemPrompts) ? parsed.systemPrompts : []).forEach(pushSystem);
  const rawBeats = Array.isArray(parsed.beats) ? parsed.beats : (Array.isArray(parsed.segments) ? parsed.segments : []);
  for (const item of rawBeats) {
    const rawType = String(item?.type || item?.kind || "narration").toLowerCase().replace(/[\s-]+/g, "_");
    const type = allowed.has(rawType) ? rawType : (typeMap[rawType] || "narration");
    const value = cleanText(typeof item === "string" ? item : item?.text || item?.content || "");
    if (!value) continue;
    if (type === "system") {
      const systemBeat = pushSystem({ ...item, text: value, title: item?.title || item?.name || "" });
      if (systemBeat) beats.push(systemBeat);
      continue;
    }
    const beat = { type, text: value };
    if (type === "speech") beat.speaker = cleanText(item?.speaker || item?.name || "") || "未知";
    if (sceneChange) beat.sceneChanged = item?.sceneChanged === true || item?.scene_change === true || item?.changed === true;
    if (Array.isArray(item?.commits)) {
      beat.commits = item.commits.map((id) => cleanText(id)).filter((id) => stateChangeIds.has(id)).slice(0, 24);
    }
    if (Array.isArray(item?.effects)) {
      beat.effects = item.effects.slice(0, 8).map((effect) => {
        if (!effect || typeof effect !== "object") return null;
        const target = cleanText(effect.target || effect.control || "").toLowerCase();
        const action = cleanText(effect.action || effect.op || "").toLowerCase();
        const label = cleanText(effect.label || effect.name || effect.title || effect.text || "");
        const detail = cleanText(effect.detail || effect.description || effect.content || "");
        const count = Number.isFinite(Number(effect.count)) ? Math.max(1, Number(effect.count)) : 1;
        if (!target || (!label && !detail)) return null;
        return { target, action, label, detail, ...(target === "inventory" ? { count } : {}) };
      }).filter(Boolean);
    }
    beats.push(beat);
  }
  if (!beats.some((beat) => beat.type === "system") && systemPrompts.length) {
    beats.unshift(...systemPrompts.map((entry) => ({ type: "system", title: entry.title, text: entry.text })));
  }
  if (!beats.length) throw new Error("裁切结果没有可读段落");
  return { ok: true, beats, systemPrompts, provider: "standalone-ai", usage: result.usage || [] };
}
