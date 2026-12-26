// 烃 / 移动版 — 「插入自定义事件」独立弹层
// 行为对齐桌面 apps/web/features/narrative-runtime.js / custom-events.js。
// 本模块只负责弹层、校验与写入 world；不负责存档 / 重绘（由 ctx.onPublished 处理）。
import { esc } from "/ui.js";
import {
  resolveCustomEventTiming,
  resolveCustomEventScope,
  buildCustomEventTimeSuggestions,
  buildCustomEventPayload,
  formatCustomEventFactText,
  formatCustomEventLogLine
} from "/apps/web/features/custom-events.js";
import {
  appendTimelineEvent,
  recordFact,
  syncWorldCharacterStates
} from "/packages/framework/src/index.js";

const FOCUSABLE_SELECTOR = [
  "button:not([disabled])",
  "input:not([disabled])",
  "textarea:not([disabled])",
  "select:not([disabled])",
  "a[href]",
  "[tabindex]:not([tabindex='-1'])"
].join(",");

let activeClose = null;

function text(value) {
  return String(value ?? "").trim();
}

function focusElement(element) {
  if (!element || typeof element.focus !== "function") return;
  try {
    element.focus({ preventScroll: true });
  } catch (_) {
    try { element.focus(); } catch (_) {}
  }
}

// 接收角色候选：world.actors ∪ bootData.characterSources ∪ bootData.entities(character)。
// 当前角色优先放入，按 id / name 去重，避免同名条目把当前角色挤掉。
function buildRoster(world, bootData, rawActorId) {
  const actors = Array.isArray(world?.actors) ? world.actors : [];
  const actorId = text(rawActorId) || text(actors[0]?.id);
  const currentActor = actors.find((item) => text(item?.id) === actorId) || null;
  const currentName = text(currentActor?.name);
  const rows = [];
  const seenIds = new Set();
  const seenNames = new Set();

  const add = (raw) => {
    if (!raw || typeof raw !== "object") return;
    const rawId = text(raw.id);
    const rawName = text(raw.name) || text(raw.title) || rawId;
    if (!rawId && !rawName) return;
    const id = rawId || rawName;
    if (seenIds.has(id)) return;
    if (rawName && seenNames.has(rawName)) return;
    seenIds.add(id);
    if (rawName) seenNames.add(rawName);
    const stateLocation = raw.characterState?.location || raw.state?.location || {};
    const note = text(
      raw.location ||
      raw.role ||
      stateLocation.placeName ||
      stateLocation.placeId ||
      ""
    );
    rows.push({ id, name: rawName || id, note });
  };

  const orderedActors = currentActor
    ? [currentActor, ...actors.filter((item) => item !== currentActor)]
    : actors;
  for (const actor of orderedActors) add(actor);
  if (actorId && !seenIds.has(actorId)) {
    add(currentActor || { id: actorId, name: currentName || actorId });
  }
  for (const source of Array.isArray(bootData?.characterSources) ? bootData.characterSources : []) {
    add(source);
  }
  for (const entity of Array.isArray(bootData?.entities) ? bootData.entities : []) {
    if (text(entity?.kind) !== "character") continue;
    add(entity);
  }

  const currentRow = rows.find((row) => row.id === actorId) ||
    (currentName ? rows.find((row) => row.name === currentName) : null) ||
    null;
  return { rows, currentId: currentRow?.id || "", actorId, currentName };
}

function buildSuggestions(world) {
  let suggestions = [];
  try {
    suggestions = buildCustomEventTimeSuggestions({
      now: Number(world?.time) || 0,
      calendar: world?.calendar || null
    });
  } catch (_) {
    suggestions = [];
  }
  if (!Array.isArray(suggestions) || !suggestions.length) {
    suggestions = [{ value: "当前时间", label: "当前时间" }];
  }
  return suggestions;
}

function dialogMarkup({ datalistHtml, recipientsHtml }) {
  return `<section class="m-ce-card" role="dialog" aria-modal="true" aria-labelledby="m-ce-dialog-title" aria-describedby="m-ce-dialog-desc">
    <header class="m-ce-head">
      <div class="m-ce-head-copy">
        <span class="m-ce-eyebrow">CUSTOM EVENT</span>
        <h2 id="m-ce-dialog-title">插入自定义事件</h2>
        <p id="m-ce-dialog-desc">把自定义事件写入时间线：可以是节日庆典、习俗、规则、活动或任何你想加入世界的事件；写清事件类型、内容、参与范围与定性影响即可。</p>
      </div>
      <button type="button" class="m-ce-close" data-m-ce-close aria-label="关闭自定义事件">×</button>
    </header>
    <div class="m-ce-body">
      <div class="m-ce-grid m-ce-grid-2">
        <label class="m-ce-field">事件类型（自由填写）
          <input id="m-ce-type" type="text" maxlength="80" autocomplete="off" placeholder="例如：在历史中，加入自定义的节日庆典">
        </label>
        <label class="m-ce-field">事件名称
          <input id="m-ce-title" type="text" maxlength="80" autocomplete="off" placeholder="例如：历史中新增的「冬幕节」">
        </label>
      </div>
      <small class="m-ce-hint">自由填写，不套用固定分类；可以是节庆、习俗、规则、活动，或任何你想加入世界的事件。</small>
      <label class="m-ce-field">事件内容
        <textarea id="m-ce-description" rows="2" placeholder="发生了什么？规则或活动如何进行？希望哪些角色参与？"></textarea>
      </label>
      <div class="m-ce-grid m-ce-grid-2">
        <label class="m-ce-field">参与范围 / 受众
          <input id="m-ce-audience" type="text" maxlength="160" autocomplete="off" placeholder="例如：全城居民；后勤部门；下班后的成员（可选）">
        </label>
        <label class="m-ce-field">定性影响
          <textarea id="m-ce-impact" rows="2" placeholder="对局势、角色或后续行动的定性影响（可选）"></textarea>
        </label>
      </div>
      <div class="m-ce-time">
        <div class="m-ce-grid m-ce-grid-2">
          <label class="m-ce-field">起始时间（可留空）
            <input id="m-ce-start" type="text" list="m-ce-time-options" autocomplete="off" placeholder="留空 = 对选定角色是基本共识">
          </label>
          <label class="m-ce-field">截止时间（可留空）
            <input id="m-ce-end" type="text" list="m-ce-time-options" autocomplete="off" placeholder="留空 = 长期有效">
          </label>
        </div>
        <div class="m-ce-quick" role="group" aria-label="时间快捷输入">
          <button type="button" data-m-ce-time-now="start">起始 = 当前时间</button>
          <button type="button" data-m-ce-time-clear="start">清空起始</button>
          <button type="button" data-m-ce-time-now="end">截止 = 当前时间</button>
          <button type="button" data-m-ce-time-clear="end">清空截止</button>
        </div>
        <small class="m-ce-hint">起始留空 = 对选定角色是基本共识；截止留空 = 长期有效；起止都留空 = 客观事实（对所有角色生效）。可从输入建议或快捷按钮选择，也可输入「当前时间」「第N天 HH:MM」「HH:MM」；世界书历法有起始日期时也可输入「YYYY-MM-DD HH:MM」（星期可省略）。</small>
        <p class="m-ce-timing" id="m-ce-timing" role="status" aria-live="polite"></p>
        <datalist id="m-ce-time-options">${datalistHtml}</datalist>
      </div>
      <div class="m-ce-scope-row">
        <div class="m-ce-scope" role="group" aria-label="范围">
          <span class="m-ce-scope-label">范围</span>
          <label class="m-ce-scope-option">
            <input type="radio" name="m-ce-scope" value="global" checked>
            <span><b>全局生效</b><small>所有角色知晓并适用</small></span>
          </label>
          <label class="m-ce-scope-option">
            <input type="radio" name="m-ce-scope" value="selected">
            <span><b>指定角色</b><small>只有勾选的角色知晓并适用</small></span>
          </label>
        </div>
        <div class="m-ce-recipients" id="m-ce-recipients" hidden>${recipientsHtml}</div>
      </div>
      <p class="m-ce-status" id="m-ce-status" role="alert" aria-live="assertive"></p>
    </div>
    <footer class="m-ce-actions">
      <button type="button" class="m-ce-btn" data-m-ce-close>取消</button>
      <button type="button" class="m-ce-btn m-ce-btn-primary" data-m-ce-publish>插入自定义事件</button>
    </footer>
  </section>`;
}

/**
 * 打开「插入自定义事件」弹层。
 * @param {{
 *   getWorld: () => object,
 *   getScenario?: () => object|null,
 *   getActorId?: () => string,
 *   getBootData?: () => object|null,
 *   isReaderComplete?: () => boolean,
 *   onPublished?: (payload: { title: string, event: object, line: string }) => void|Promise<void>
 * }} ctx
 * @returns {{ close: () => void }}
 */
export function openCustomEventModal(ctx) {
  const noop = { close() {} };
  if (typeof document === "undefined" || !document.body) return noop;
  const safeCtx = ctx && typeof ctx === "object" ? ctx : {};

  // 可选守卫：调用方通常已在 menu 入口检查；这里再兜底一次。
  if (typeof safeCtx.isReaderComplete === "function") {
    try {
      if (!safeCtx.isReaderComplete()) return noop;
    } catch (_) {
      return noop;
    }
  }

  let world = null;
  let scenario = null;
  let bootData = null;
  let rawActorId = "";
  try {
    world = safeCtx.getWorld?.() || null;
    scenario = safeCtx.getScenario?.() || null;
    bootData = safeCtx.getBootData?.() || null;
    rawActorId = safeCtx.getActorId?.() || "";
  } catch (error) {
    console.error("自定义事件：读取上下文失败", error);
    return noop;
  }
  if (!world || typeof world !== "object") return noop;

  // 同一时间只保留一个弹层。
  if (typeof activeClose === "function") {
    try { activeClose(); } catch (_) {}
    activeClose = null;
  }

  const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  let overlay = null;
  let card = null;
  let cleanup = null;
  let isClosed = false;
  let typeEl = null;
  let titleEl = null;
  let descriptionEl = null;
  let audienceEl = null;
  let impactEl = null;
  let startEl = null;
  let endEl = null;
  let timingEl = null;
  let recipientsEl = null;
  let statusEl = null;

  const restoreFocus = () => {
    if (!previousFocus || typeof previousFocus.focus !== "function") return;
    try {
      if (previousFocus.isConnected !== false) previousFocus.focus({ preventScroll: true });
    } catch (_) {}
  };

  const close = () => {
    if (isClosed) return;
    isClosed = true;
    try { cleanup?.(); } catch (_) {}
    try { overlay?.remove(); } catch (_) {}
    if (activeClose === close) activeClose = null;
    restoreFocus();
  };

  try {
    const roster = buildRoster(world, bootData, rawActorId);
    const nameById = new Map(roster.rows.map((row) => [row.id, row.name]));
    const suggestions = buildSuggestions(world);
    const datalistHtml = suggestions
      .map((item) => `<option value="${esc(item.value)}">${esc(item.label)}</option>`)
      .join("");
    const recipientsHtml = roster.rows
      .map((row) => {
        const isCurrent = row.id === roster.currentId;
        const label = `${row.name}${isCurrent ? "（当前角色）" : ""}`;
        return `<label class="m-ce-recipient"><input type="checkbox" data-m-ce-recipient value="${esc(row.id)}"${isCurrent ? " checked" : ""}><span>${esc(label)}</span>${row.note ? `<small>${esc(row.note)}</small>` : ""}</label>`;
      })
      .join("");

    overlay = document.createElement("div");
    overlay.className = "m-ce-overlay";
    overlay.setAttribute("data-m-ce-overlay", "");
    overlay.innerHTML = dialogMarkup({ datalistHtml, recipientsHtml });
    document.body.appendChild(overlay);

    card = overlay.querySelector(".m-ce-card");
    typeEl = overlay.querySelector("#m-ce-type");
    titleEl = overlay.querySelector("#m-ce-title");
    descriptionEl = overlay.querySelector("#m-ce-description");
    audienceEl = overlay.querySelector("#m-ce-audience");
    impactEl = overlay.querySelector("#m-ce-impact");
    startEl = overlay.querySelector("#m-ce-start");
    endEl = overlay.querySelector("#m-ce-end");
    timingEl = overlay.querySelector("#m-ce-timing");
    recipientsEl = overlay.querySelector("#m-ce-recipients");
    statusEl = overlay.querySelector("#m-ce-status");

    const actorId = roster.actorId || text(rawActorId);
    const actors = Array.isArray(world.actors) ? world.actors : [];
    const actor = actors.find((item) => text(item?.id) === actorId) || actors[0] || {};

    const setStatus = (message) => {
      if (!statusEl) return;
      statusEl.textContent = message ? String(message) : "";
    };

    const currentScope = () => {
      const checked = card?.querySelector('input[name="m-ce-scope"]:checked');
      return checked?.value === "selected" ? "selected" : "global";
    };

    const computeTiming = () => resolveCustomEventTiming({
      startInput: startEl?.value || "",
      endInput: endEl?.value || "",
      now: Number(world?.time) || 0,
      calendar: world?.calendar || null,
      scope: currentScope()
    });

    const paintTiming = (timing) => {
      if (!timingEl) return;
      if (timing?.ok) {
        timingEl.textContent = `当前判定：${timing.summary}`;
        timingEl.dataset.state = "ok";
      } else {
        timingEl.textContent = timing?.error || "无法识别时间。";
        timingEl.dataset.state = "error";
      }
    };

    const updateTiming = () => {
      try {
        const timing = computeTiming();
        paintTiming(timing);
        return timing;
      } catch (error) {
        paintTiming({ ok: false, error: "时间判定失败：" + (error?.message || "未知错误") });
        return { ok: false, error: "时间判定失败：" + (error?.message || "未知错误") };
      }
    };

    const syncScope = () => {
      if (!recipientsEl) return;
      const global = currentScope() !== "selected";
      recipientsEl.hidden = global;
      recipientsEl.querySelectorAll('input[type="checkbox"]').forEach((input) => {
        input.disabled = global;
      });
    };

    const checkedRecipients = () => [...(recipientsEl?.querySelectorAll('input[type="checkbox"]:checked') || [])]
      .map((input) => input.value)
      .filter(Boolean);

    const characterEntities = Array.isArray(bootData?.characterSources) && bootData.characterSources.length
      ? bootData.characterSources
      : (Array.isArray(bootData?.entities) ? bootData.entities : []);

    const callPublished = (payload) => {
      if (typeof safeCtx.onPublished !== "function") return;
      try {
        const result = safeCtx.onPublished(payload);
        if (result && typeof result.then === "function") {
          result.catch((error) => console.error("自定义事件：onPublished 回调失败", error));
        }
      } catch (error) {
        console.error("自定义事件：onPublished 回调失败", error);
      }
    };

    const publishEvent = () => {
      try {
        const title = text(titleEl?.value);
        const description = text(descriptionEl?.value);
        const audience = text(audienceEl?.value);
        const impact = text(impactEl?.value);
        const eventType = text(typeEl?.value);

        if (!title) {
          setStatus("请填写事件名称。");
          focusElement(titleEl);
          return;
        }
        if (!description) {
          setStatus("请填写事件内容。");
          focusElement(descriptionEl);
          return;
        }

        const timing = computeTiming();
        if (!timing.ok) {
          paintTiming(timing);
          setStatus(timing.error || "时间格式无法识别。");
          focusElement(timing.field === "start" ? startEl : endEl);
          return;
        }

        const scopePlan = resolveCustomEventScope({
          scope: currentScope(),
          recipients: checkedRecipients(),
          allActorIds: roster.rows.map((row) => row.id),
          objective: timing.objective
        });
        if (!scopePlan.recipients.length) {
          setStatus("至少选择一个角色，或切换到全局范围。");
          return;
        }

        const now = Number(world?.time) || 0;
        const eventId = `major-event-${now}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
        const declaredBy = text(actor?.id) || actorId;
        const declaredByName = text(actor?.name);
        const payload = buildCustomEventPayload({
          eventType,
          title,
          description,
          audience,
          impact,
          timing,
          scopePlan,
          declaredBy,
          declaredByName
        });

        let event;
        try {
          event = appendTimelineEvent(world, {
            id: eventId,
            kind: "player-major-event",
            at: timing.at,
            startAt: timing.startAt,
            endAt: timing.endAt,
            status: timing.status,
            place: text(actor?.location) || text(scenario?.scene?.name),
            participants: [],
            visibility: scopePlan.visibility,
            payload,
            createdBy: "player"
          }, { allowPast: timing.allowPast });
        } catch (error) {
          console.error("自定义事件：写入时间线失败", error);
          setStatus("插入自定义事件失败：" + (error?.message || "未知错误"));
          return;
        }

        // 时间线写入成功后再做角色状态同步、事实、日志；后续异常不抛出到调用方。
        try {
          syncWorldCharacterStates(world, { entities: characterEntities });
        } catch (error) {
          console.warn("自定义事件：同步角色状态失败（不影响事件写入）", error);
        }

        try {
          recordFact(world, {
            text: formatCustomEventFactText({ title, description, audience, timing }),
            source: "player-major-event",
            status: "established",
            at: now,
            eventId: event.id,
            actorId: declaredBy,
            evidence: [`timeline:${event.id}`]
          });
          if (impact) {
            recordFact(world, {
              text: `自定义事件影响：${impact}`,
              source: "player-major-event",
              status: "established",
              at: now,
              eventId: event.id,
              actorId: declaredBy,
              evidence: [`timeline:${event.id}`]
            });
          }

          const recipientNames = scopePlan.recipients
            .map((recipientId) => nameById.get(recipientId) || recipientId)
            .join("、");
          const line = formatCustomEventLogLine({
            eventType,
            title,
            description,
            audience,
            impact,
            timing,
            scope: scopePlan.scope,
            recipientNames
          });
          world.log = Array.isArray(world.log) ? world.log : [];
          world.log.push({ time: now, kind: "major-event", text: line });

          close();
          callPublished({ title, event, line });
        } catch (error) {
          console.error("自定义事件：写入事实/日志失败", error);
          setStatus("插入自定义事件失败：" + (error?.message || "未知错误"));
        }
      } catch (error) {
        console.error("自定义事件：发布失败", error);
        try { setStatus("插入自定义事件失败：" + (error?.message || "未知错误")); } catch (_) {}
      }
    };

    const onClick = (event) => {
      const target = event.target instanceof Element ? event.target : null;
      if (!target) return;
      if (target.closest("[data-m-ce-close]")) {
        close();
        return;
      }
      const quickNow = target.closest("[data-m-ce-time-now]");
      if (quickNow) {
        const isEnd = quickNow.getAttribute("data-m-ce-time-now") === "end";
        const field = isEnd ? endEl : startEl;
        if (field) {
          field.value = "当前时间";
          focusElement(field);
        }
        setStatus("");
        updateTiming();
        return;
      }
      const quickClear = target.closest("[data-m-ce-time-clear]");
      if (quickClear) {
        const isEnd = quickClear.getAttribute("data-m-ce-time-clear") === "end";
        const field = isEnd ? endEl : startEl;
        if (field) {
          field.value = "";
          focusElement(field);
        }
        setStatus("");
        updateTiming();
        return;
      }
      if (target.closest("[data-m-ce-publish]")) {
        publishEvent();
      }
    };

    const onInput = (event) => {
      if (statusEl?.textContent) setStatus("");
      if (event.target === startEl || event.target === endEl) updateTiming();
    };

    const onChange = (event) => {
      if (event.target?.name === "m-ce-scope") {
        syncScope();
        if (statusEl?.textContent) setStatus("");
        updateTiming();
      }
    };

    const onKeydown = (event) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        close();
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
    };

    overlay.addEventListener("click", onClick);
    card.addEventListener("input", onInput);
    card.addEventListener("change", onChange);
    document.addEventListener("keydown", onKeydown, true);

    cleanup = () => {
      overlay.removeEventListener("click", onClick);
      card.removeEventListener("input", onInput);
      card.removeEventListener("change", onChange);
      document.removeEventListener("keydown", onKeydown, true);
    };

    // 初始状态：与桌面一致，起止为空 → 客观事实；范围默认全局；当前角色预勾选。
    syncScope();
    updateTiming();
    setStatus("");

    activeClose = close;
    focusElement(titleEl);
    return { close };
  } catch (error) {
    console.error("自定义事件：弹层初始化失败", error);
    try { cleanup?.(); } catch (_) {}
    try { overlay?.remove(); } catch (_) {}
    if (activeClose === close) activeClose = null;
    return noop;
  }
}
