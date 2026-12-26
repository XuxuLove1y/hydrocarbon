// 烃 / 移动版 — AI 用量与价格设置面板（挂载到设置页，独立于桌面 DOM/CSS）。
// 复用 /packages/usage/ai-usage.js 的解析、校验、模板、导出与费率文案；价格只保存在本机，用于估算，不代表账单。
import {
  USAGE_MODES,
  normalizeUsageSettings,
  parsePricingImport,
  parsePriceNumber,
  parseUsageSettingsInput,
  pricingToJson,
  pricingRateText,
  hasPricing,
  PRICING_TEMPLATE,
  PRICING_TEMPLATE_CALL
} from "/packages/usage/ai-usage.js";

const TOKEN_FIELDS = ["inputPerMillion", "cacheInputPerMillion", "cacheWritePerMillion", "outputPerMillion"];
const PRICE_FIELDS = [...TOKEN_FIELDS, "perCall"];
const FIELD_LABELS = {
  inputPerMillion: "非缓存输入价格",
  cacheInputPerMillion: "缓存输入价格",
  cacheWritePerMillion: "缓存写入价格",
  outputPerMillion: "输出价格",
  perCall: "每次调用价格"
};
const MAX_PRICE = 1000000;
const ACTION_NAMES = ["save", "clear", "parse", "template-token", "template-call", "export", "file"];
const MESSAGE_SAVED = "已保存价格配置";

let instanceSeq = 0;

function errorText(error) {
  return String(error?.message || error || "未知错误");
}

// 兼容 getSettings 直接返回 aiUsage 设置，或返回 /api/settings 的响应体 { settings: { aiUsage } }。
function unwrapUsageSettings(raw) {
  if (raw && typeof raw === "object" && raw.settings && typeof raw.settings === "object" && !Array.isArray(raw.settings)) {
    return normalizeUsageSettings(raw.settings.aiUsage ?? null);
  }
  return normalizeUsageSettings(raw);
}

/**
 * 挂载 AI 用量与价格设置面板。
 * @param {HTMLElement} host 宿主容器（面板会整体渲染到其中，并在自身内部滚动）。
 * @param {{ getSettings?: () => any, onSaved?: (nextUsageSettings: any) => any, toast?: (text: string, tone?: string) => void }} ctx
 * @returns {{ refresh: () => any, dispose: () => void }}
 */
export function mountPricingSettings(host, ctx = {}) {
  if (!host || typeof host.querySelector !== "function") return { refresh() {}, dispose() {} };
  ctx = ctx || {};
  const getSettings = typeof ctx.getSettings === "function" ? ctx.getSettings : () => null;
  const onSaved = typeof ctx.onSaved === "function" ? ctx.onSaved : () => {};
  const toast = typeof ctx.toast === "function" ? ctx.toast : () => {};
  const uid = `m-pricing-${++instanceSeq}`;

  let disposed = false;
  let busy = false;
  let current = normalizeUsageSettings(null);
  let note = "";

  host.innerHTML = `
    <section class="panel m-pricing-panel" data-m-pricing="root" aria-labelledby="${uid}-title">
      <header class="m-pricing-head">
        <div class="m-pricing-head-copy">
          <span class="panel-tag">AI USAGE / PRICING</span>
          <h2 id="${uid}-title">AI 用量与价格</h2>
          <p class="m-pricing-sub">价格仅保存在本机用于估算，不代表账单；保存后立即更新 AI 用量统计。</p>
        </div>
        <div class="m-pricing-summary" data-m-pricing="summary" data-pricing="unset" role="status" aria-live="polite"></div>
      </header>
      <div class="m-pricing-scroll">
        <div class="m-pricing-body">
          <div class="m-pricing-form">
            <div class="m-pricing-topline">
              <div class="m-pricing-mode" role="radiogroup" aria-label="计价方式">
                <label class="m-pricing-mode-option"><input type="radio" name="${uid}-mode" value="token" data-m-pricing="mode-token"><span>按 token（每百万 token）</span></label>
                <label class="m-pricing-mode-option"><input type="radio" name="${uid}-mode" value="call" data-m-pricing="mode-call"><span>按次（每次调用）</span></label>
              </div>
              <label class="m-pricing-visible"><input type="checkbox" data-m-pricing="visible"><span>在游戏 HUD 显示用量与费用</span></label>
            </div>
            <div class="m-pricing-fields" data-m-pricing="token-fields">
              ${[["inputPerMillion", "非缓存输入 ¥/M"], ["cacheInputPerMillion", "缓存输入 ¥/M"], ["cacheWritePerMillion", "缓存写入（可选）¥/M"], ["outputPerMillion", "输出 ¥/M"]]
                .map(([key, label]) => `<label class="m-pricing-field"><span>${label}</span><input type="text" inputmode="decimal" autocomplete="off" spellcheck="false" placeholder="0" data-m-pricing="field-${key}" aria-label="${label}"></label>`)
                .join("")}
            </div>
            <div class="m-pricing-fields m-pricing-call-fields" data-m-pricing="call-fields" hidden>
              <label class="m-pricing-field"><span>每次调用 ¥/次</span><input type="text" inputmode="decimal" autocomplete="off" spellcheck="false" placeholder="0" data-m-pricing="field-perCall" aria-label="每次调用 ¥/次"></label>
            </div>
            <div class="m-pricing-footer-row">
              <label class="m-pricing-field m-pricing-name"><span>价格名称 / 备注（可选）</span><input type="text" maxlength="80" autocomplete="off" data-m-pricing="name" placeholder="例如：DeepSeek 官方 / 我的中转站"></label>
              <div class="m-pricing-save-actions">
                <button type="button" class="btn primary small" data-m-pricing="save">保存价格配置</button>
                <button type="button" class="btn ghost small" data-m-pricing="clear">清空价格</button>
              </div>
            </div>
          </div>
          <div class="m-pricing-import">
            <div class="m-pricing-import-head"><b>导入价格（JSON）</b><span>粘贴或选择文件；支持常见字段别名</span></div>
            <textarea class="m-pricing-textarea" data-m-pricing="import-text" rows="3" spellcheck="false" aria-label="价格 JSON" placeholder='粘贴价格 JSON，例如：{"mode":"token","inputPerMillion":2,"cacheInputPerMillion":0.5,"outputPerMillion":8}'></textarea>
            <div class="m-pricing-import-actions">
              <button type="button" class="btn small" data-m-pricing="parse">解析并填入</button>
              <button type="button" class="btn ghost small" data-m-pricing="template-token">按 token 模板</button>
              <button type="button" class="btn ghost small" data-m-pricing="template-call">按次模板</button>
              <button type="button" class="btn ghost small" data-m-pricing="export">导出当前 JSON</button>
              <button type="button" class="btn ghost small" data-m-pricing="file">选择 JSON 文件</button>
              <input type="file" data-m-pricing="file-input" accept=".json,application/json" hidden>
            </div>
            <p class="m-pricing-hint">按 token：非缓存输入 = max(0, 输入 − 缓存命中)；缓存写入仅在接口单独列出时填写。按次：调用次数 × 每次价格。</p>
          </div>
        </div>
      </div>
      <p class="status m-pricing-status" data-m-pricing="status" role="status" aria-live="polite"></p>
    </section>`;

  const root = host.querySelector('[data-m-pricing="root"]');
  const el = (name) => root?.querySelector(`[data-m-pricing="${name}"]`) || null;
  const fieldInputs = Object.fromEntries(PRICE_FIELDS.map((key) => [key, el(`field-${key}`)]));
  const modeInputs = [el("mode-token"), el("mode-call")].filter(Boolean);
  const actionButtons = ACTION_NAMES.map(el).filter(Boolean);
  const visibleInput = el("visible");
  const nameInput = el("name");
  const importText = el("import-text");
  const statusNode = el("status");
  const summaryNode = el("summary");

  const notifyToast = (text, tone = "") => {
    try { toast(text, tone); } catch (_) {}
  };

  const setStatus = (text, tone = "") => {
    if (!statusNode || disposed) return;
    statusNode.textContent = text;
    statusNode.className = "status m-pricing-status" + (tone ? ` ${tone}` : "");
  };

  const clearInvalid = () => {
    for (const input of [...Object.values(fieldInputs), importText, nameInput]) {
      if (!input) continue;
      input.classList?.remove("is-invalid");
      input.removeAttribute?.("aria-invalid");
    }
  };

  const modeValue = () => (el("mode-call")?.checked ? USAGE_MODES.CALL : USAGE_MODES.TOKEN);

  const updateModeUi = () => {
    const call = modeValue() === USAGE_MODES.CALL;
    const tokenFields = el("token-fields");
    const callFields = el("call-fields");
    if (tokenFields) tokenFields.hidden = call;
    if (callFields) callFields.hidden = !call;
    for (const input of modeInputs) {
      input.closest(".m-pricing-mode-option")?.classList.toggle("is-active", input.checked);
    }
  };

  const setMode = (mode) => {
    const target = mode === USAGE_MODES.CALL ? el("mode-call") : el("mode-token");
    if (target) target.checked = true;
    updateModeUi();
  };

  const updateSummary = () => {
    const pricing = current.pricing;
    const set = hasPricing(pricing);
    const text = set
      ? `${pricing.name ? `${pricing.name} · ` : ""}${pricingRateText(pricing)}`
      : "未设置价格（只显示 token 计数）";
    if (summaryNode) {
      summaryNode.textContent = `当前：${text}`;
      summaryNode.title = `当前：${text}`;
      summaryNode.dataset.pricing = set ? "set" : "unset";
    }
    if (root) root.dataset.pricingState = set ? "set" : "unset";
  };

  const fillForm = (settings) => {
    const pricing = settings?.pricing || null;
    if (visibleInput) visibleInput.checked = settings?.visible !== false;
    setMode(pricing?.mode === USAGE_MODES.CALL ? USAGE_MODES.CALL : USAGE_MODES.TOKEN);
    if (nameInput) nameInput.value = pricing?.name || "";
    for (const key of PRICE_FIELDS) {
      const input = fieldInputs[key];
      if (!input) continue;
      const value = Number(pricing?.[key]);
      input.value = Number.isFinite(value) ? String(value) : "0";
    }
    clearInvalid();
  };

  // 读取并校验表单；返回 { ok, settings, pricing, empty } 或 { ok:false, error }。
  const readForm = () => {
    const visible = Boolean(visibleInput?.checked);
    const mode = modeValue();
    const keys = mode === USAGE_MODES.CALL ? ["perCall"] : TOKEN_FIELDS;
    const values = {};
    let firstInvalid = null;
    for (const key of keys) {
      const input = fieldInputs[key];
      if (input) {
        input.classList.remove("is-invalid");
        input.removeAttribute("aria-invalid");
      }
      const raw = String(input?.value ?? "").trim();
      if (!raw) { values[key] = 0; continue; }
      const value = parsePriceNumber(raw);
      let error = "";
      if (!Number.isFinite(value)) error = `${FIELD_LABELS[key]}（${key}）不是有效数字`;
      else if (value < 0) error = `${FIELD_LABELS[key]}（${key}）不能为负数`;
      else if (value > MAX_PRICE) error = `${FIELD_LABELS[key]}（${key}）过大（最多 1,000,000）`;
      if (error) {
        if (input) {
          input.classList.add("is-invalid");
          input.setAttribute("aria-invalid", "true");
        }
        if (!firstInvalid) firstInvalid = { input, error };
        continue;
      }
      values[key] = value;
    }
    if (firstInvalid) {
      firstInvalid.input?.focus?.();
      return { ok: false, error: firstInvalid.error };
    }
    const name = String(nameInput?.value || "").trim().slice(0, 80);
    const any = keys.some((key) => values[key] > 0);
    if (!any) return { ok: true, empty: true, settings: { visible, pricing: null }, pricing: null };
    const rawPricing = mode === USAGE_MODES.CALL
      ? { mode: "call", name, note, perCall: values.perCall }
      : { mode: "token", name, note, ...values };
    const parsed = parseUsageSettingsInput({ visible, pricing: rawPricing });
    if (!parsed.ok) return { ok: false, error: parsed.error || "价格配置无效" };
    return { ok: true, empty: false, settings: parsed.settings, pricing: parsed.settings.pricing };
  };

  const readCurrent = () => {
    try { return unwrapUsageSettings(getSettings()); } catch (_) { return normalizeUsageSettings(null); }
  };

  // 只提交 { aiUsage }；离线 /api/settings 用 writeSettings(patch) 合并，intentProvider / loreIds 不会被覆盖。
  const postSettings = async (settings) => {
    const response = await fetch("/api/settings", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ aiUsage: settings })
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok || data?.ok === false) throw new Error(data?.error || `保存失败（HTTP ${response.status}）`);
    return unwrapUsageSettings(data?.settings?.aiUsage ?? data?.aiUsage ?? settings);
  };

  const applySaved = async (next) => {
    current = next;
    note = next.pricing?.note || "";
    updateSummary();
    try {
      const result = onSaved(next);
      if (result && typeof result.then === "function") await result;
    } catch (_) {}
    return current;
  };

  const setBusy = (next) => {
    busy = next;
    for (const button of actionButtons) button.disabled = next;
  };

  // 保证事件处理里的异常不会冒泡成未捕获错误。
  const guard = (handler) => async (event) => {
    try {
      await handler(event);
    } catch (error) {
      if (disposed) return;
      const message = errorText(error);
      setStatus("操作失败：" + message, "error");
      notifyToast("操作失败：" + message, "error");
    }
  };

  const importFromText = (text, { fromFile = false } = {}) => {
    const parsed = parsePricingImport(String(text ?? "").trim());
    if (!parsed.ok) {
      if (importText) {
        importText.classList.add("is-invalid");
        importText.setAttribute("aria-invalid", "true");
      }
      setStatus("导入失败：" + parsed.error, "error");
      notifyToast("导入失败：" + parsed.error, "error");
      return false;
    }
    if (importText) {
      importText.classList.remove("is-invalid");
      importText.removeAttribute("aria-invalid");
    }
    note = parsed.pricing.note || "";
    fillForm({ visible: Boolean(visibleInput?.checked), pricing: parsed.pricing });
    setStatus(`已解析并填入：${parsed.pricing.name || "未命名价格"} · ${pricingRateText(parsed.pricing)}；请点击「保存价格配置」后生效。`, "ok");
    notifyToast(fromFile ? "已读取并填入价格 JSON，请保存" : "已解析并填入价格，请保存", "ok");
    return true;
  };

  const handleSave = async () => {
    if (busy) return;
    clearInvalid();
    const form = readForm();
    if (!form.ok) {
      setStatus("保存失败：" + form.error, "error");
      notifyToast("保存失败：" + form.error, "error");
      return;
    }
    setBusy(true);
    setStatus("正在保存价格配置…");
    try {
      const next = await postSettings(form.settings);
      if (disposed) return;
      await applySaved(next);
      if (form.empty) {
        setStatus("已保存：未设置价格（仅显示 token 计数）", "ok");
        notifyToast("已保存：未设置价格（仅显示 token 计数）", "ok");
      } else {
        fillForm(next);
        setStatus(MESSAGE_SAVED, "ok");
        notifyToast(MESSAGE_SAVED, "ok");
      }
    } catch (error) {
      if (!disposed) {
        setStatus("保存失败：" + errorText(error), "error");
        notifyToast("保存失败：" + errorText(error), "error");
      }
    } finally {
      if (!disposed) setBusy(false);
    }
  };

  const handleClear = async () => {
    if (busy) return;
    clearInvalid();
    const visible = Boolean(visibleInput?.checked);
    setBusy(true);
    setStatus("正在清空价格…");
    try {
      const next = await postSettings({ visible, pricing: null });
      if (disposed) return;
      await applySaved(next);
      note = "";
      fillForm(next);
      if (importText) {
        importText.value = "";
        importText.classList.remove("is-invalid");
        importText.removeAttribute("aria-invalid");
      }
      setStatus("已清空价格；仅保留 token 计数，费用显示“未设价格”。", "ok");
      notifyToast("已清空价格配置", "ok");
    } catch (error) {
      if (!disposed) {
        setStatus("清空失败：" + errorText(error), "error");
        notifyToast("清空失败：" + errorText(error), "error");
      }
    } finally {
      if (!disposed) setBusy(false);
    }
  };

  const handleExport = async () => {
    clearInvalid();
    const form = readForm();
    if (!form.ok) {
      setStatus("无法导出：" + form.error, "error");
      notifyToast("无法导出：" + form.error, "error");
      return;
    }
    if (!form.pricing) {
      setStatus("当前未设置价格，没有可导出的价格。", "warn");
      return;
    }
    const text = pricingToJson(form.pricing);
    if (!text) {
      setStatus("当前未设置价格，没有可导出的价格。", "warn");
      return;
    }
    if (importText) {
      importText.value = text;
      importText.classList.remove("is-invalid");
      importText.removeAttribute("aria-invalid");
    }
    let copied = false;
    try {
      if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
        await navigator.clipboard.writeText(text);
        copied = true;
      }
    } catch (_) {}
    if (!copied && importText) {
      try {
        importText.focus();
        importText.select();
        copied = Boolean(document.execCommand && document.execCommand("copy"));
      } catch (_) {}
    }
    setStatus(copied ? "已导出当前 JSON 到文本框并复制到剪贴板。" : "已导出当前 JSON 到文本框；可全选复制。", "ok");
    notifyToast(copied ? "已导出当前 JSON 并复制" : "已导出当前 JSON 到文本框", "ok");
  };

  el("save")?.addEventListener("click", guard(handleSave));
  el("clear")?.addEventListener("click", guard(handleClear));
  el("parse")?.addEventListener("click", guard(() => {
    importFromText(importText?.value || "");
  }));
  el("template-token")?.addEventListener("click", guard(() => {
    if (importText) {
      importText.value = JSON.stringify(PRICING_TEMPLATE, null, 2);
      importText.classList.remove("is-invalid");
      importText.removeAttribute("aria-invalid");
    }
    setStatus("已填入按 token 模板；可修改后点「解析并填入」，再保存价格配置。");
  }));
  el("template-call")?.addEventListener("click", guard(() => {
    if (importText) {
      importText.value = JSON.stringify(PRICING_TEMPLATE_CALL, null, 2);
      importText.classList.remove("is-invalid");
      importText.removeAttribute("aria-invalid");
    }
    setStatus("已填入按次模板；可修改后点「解析并填入」，再保存价格配置。");
  }));
  el("export")?.addEventListener("click", guard(handleExport));
  el("file")?.addEventListener("click", guard(() => { el("file-input")?.click(); }));
  el("file-input")?.addEventListener("change", guard(async () => {
    const fileInput = el("file-input");
    const file = fileInput?.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      if (importText) importText.value = text;
      importFromText(text, { fromFile: true });
    } catch (error) {
      setStatus("读取文件失败：" + errorText(error), "error");
      notifyToast("读取文件失败：" + errorText(error), "error");
    } finally {
      if (fileInput) fileInput.value = "";
    }
  }));
  for (const input of modeInputs) {
    input.addEventListener("change", guard(() => {
      updateModeUi();
      if (!busy) setStatus("已切换计费方式；点击「保存价格配置」后生效。");
    }));
  }
  visibleInput?.addEventListener("change", guard(() => {
    if (!busy) setStatus("已修改 HUD 显示设置；点击「保存价格配置」后生效。");
  }));

  // 外部重新读取设置；若设置未变化则保留用户尚未保存的表单编辑。
  const refresh = () => {
    if (busy) return current;
    const next = readCurrent();
    const unchanged = JSON.stringify(next) === JSON.stringify(current);
    current = next;
    note = current.pricing?.note || "";
    if (!unchanged) fillForm(current);
    updateSummary();
    return current;
  };

  const dispose = () => {
    disposed = true;
    if (root && root.parentNode === host) host.innerHTML = "";
  };

  // 初始化：读取当前 aiUsage 设置，填入表单与“当前”摘要。
  current = readCurrent();
  note = current.pricing?.note || "";
  fillForm(current);
  updateSummary();
  setStatus("");

  return { refresh, dispose };
}
