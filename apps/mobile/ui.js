// 烃 / 移动版 UI 基础：DOM 工具、API、Toast、弹窗、模型提供商表单、构建信息。
import { recordUsage } from "/usage.js";
import { playSfx } from "/audio.js";
export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
export const esc = (value) => String(value ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

export async function api(url, options = {}) {
  const response = await fetch(url, options);
  const data = await response.json().catch(() => ({}));
  if (!response.ok || data.ok === false) throw new Error(data.error || `HTTP ${response.status}`);
  return data;
}

// 把模型/网络错误翻译成人话：告诉用户「哪里错了 + 下一步点哪里」，不直接抛英文报错。
export function friendlyAiError(error, fallback = "AI 暂时没有返回结果") {
  const raw = String(error?.message || error || "").trim();
  const text = raw.toLowerCase();
  if (!raw) return `${fallback}。可以重试，或到「设置 → 云端模型」检查配置。`;
  if (/abort|timeout|timed out|超时/.test(text)) return "等待太久，AI 没有及时回应。可以再试一次；如果一直这样，请检查网络或换一个模型。";
  if (/402|429|quota|insufficient|balance|余额|额度|rate limit|too many|限流/.test(text)) {
    const extra = /剩余额度|remaining|balance|余额/i.test(raw) ? "（" + raw.slice(0, 140) + "）" : "";
    return "模型额度不足或请求太频繁。请检查账号余额/额度，稍等或更换 Key 后再试" + extra + "。";
  }
  if (/401|unauthor|invalid.*key|api[ _-]?key|authentication|密钥|鉴权/.test(text)) return "API Key 无效或已过期。请到「设置 → 云端模型」重新填写 Key，点「保存并启用」，再点「测试连接」确认。";
  if (/403|forbidden/.test(text)) return "接口拒绝请求（HTTP 403）：可能是 Key 无权限、该模型未开放，或额度不足。请到「设置 → 云端模型」检查 Key/接口并测试连接；详见技术信息。";
  if (/404|model.*not|not found|模型不存在|不支持|no such model/.test(text)) return "模型名或接口地址不对。请到「设置 → 云端模型」重新读取模型列表，或换一个模型名。";
  if (/failed to fetch|network|load failed|econn|enotfound|dns|连不上|网络/.test(text)) return "连不上模型服务。请检查手机网络，或确认接口地址填写正确（需要 HTTPS）。";
  if (/context length|maximum context|too many tokens|token limit|prompt.*too long|reduce.*length|上下文.*(长|超|不够)|超出.*上下文/.test(text)) return "模型的上下文长度不够（世界书/记忆太长）。请换用支持更长上下文的模型（推荐 DeepSeek），或减少世界书/记忆后再试；详见技术信息。";
  if (/截断|finish_reason=length|truncated/.test(text)) return "模型输出被截断（finish_reason=length）：可能是推理内容占用了输出上限。请换输出上限更大的模型，或减少世界书/记忆后重试；详见下方技术信息。";
  if (/返回为空|empty|finish_reason|reasoning|推理内容|没有返回正文/.test(text)) return "模型没有返回正文（输出可能被截断、被推理内容占用，或接口格式不兼容）。请换一个模型（如 DeepSeek）或重试；详见下方技术信息。";
  if (/max_tokens|max_completion_tokens|unsupported.*param|unknown.*param|invalid.*param/.test(text)) return "模型接口不支持当前请求参数（如 max_tokens）。请换用兼容 OpenAI 的模型/接口后重试；详见技术信息。";
  if (/json|parse|unexpected token|格式/.test(text)) return "AI 返回的内容格式不对。可以再试一次；连续出现请换一个模型；详见技术信息。";
  if (/cors|跨域/.test(text)) return "模型接口不允许浏览器直连（跨域）。请换一个支持浏览器直连的接口，或使用中转地址。";
  return `${fallback}：${raw}。可以重试，或到「设置 → 云端模型」检查配置。`;
}

export function toast(message, tone = "") {
  const host = $("#toastHost");
  if (!host) return;
  const node = document.createElement("div");
  node.className = "toast" + (tone ? " " + tone : "");
  node.textContent = message;
  host.appendChild(node);
  window.setTimeout(() => node.remove(), 2800);
}

export function openModal({ eyebrow = "", title = "", desc = "", body = "", actions = "", onMount } = {}) {
  const wrap = document.createElement("div");
  wrap.className = "modal";
  wrap.innerHTML = `<section class="modal-card" role="dialog" aria-modal="true" aria-label="${esc(title)}">
    <header class="modal-head">
      <div>
        ${eyebrow ? `<span class="eyebrow">${esc(eyebrow)}</span>` : ""}
        <h2>${esc(title)}</h2>
        ${desc ? `<p>${esc(desc)}</p>` : ""}
      </div>
      <button type="button" class="modal-close" data-modal-close data-sfx="none" aria-label="关闭">×</button>
    </header>
    <div data-modal-body>${body}</div>
    ${actions ? `<div class="modal-actions">${actions}</div>` : ""}
  </section>`;
  document.body.appendChild(wrap);
  let closing = false;
  const close = () => {
    if (closing) return;
    closing = true;
    document.removeEventListener("keydown", onKey);
    try { playSfx("uiClose"); } catch (_) {}
    let reduce = false;
    try { reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches === true; } catch (_) {}
    if (reduce) { wrap.remove(); return; }
    wrap.classList.add("is-closing");
    window.setTimeout(() => { try { wrap.remove(); } catch (_) {} }, 160);
  };
  const onKey = (event) => { if (event.key === "Escape") close(); };
  wrap.addEventListener("click", (event) => { if (event.target === wrap) close(); });
  wrap.querySelector("[data-modal-close]")?.addEventListener("click", close);
  document.addEventListener("keydown", onKey);
  try { onMount?.(wrap, close); } catch (error) { console.warn("modal mount failed", error); }
  return { wrap, close };
}

export function confirmDialog(message, { title = "请确认", okText = "确认", cancelText = "取消", danger = false } = {}) {
  return new Promise((resolve) => {
    openModal({
      eyebrow: "CONFIRM", title, desc: message,
      actions: `<button type="button" class="btn" data-confirm-no>${esc(cancelText)}</button><button type="button" class="btn ${danger ? "" : "primary"}" data-confirm-yes>${esc(okText)}</button>`,
      onMount(wrap, close) {
        wrap.querySelector("[data-confirm-no]")?.addEventListener("click", () => { close(); resolve(false); });
        wrap.querySelector("[data-confirm-yes]")?.addEventListener("click", () => { close(); resolve(true); });
      }
    });
  });
}

export async function loadBuildInfo() {
  try {
    const meta = await fetch("/apps/web/offline/data/precache-meta.json", { cache: "no-store" }).then((r) => r.json());
    return { buildId: String(meta?.buildId || ""), total: Number(meta?.total) || 0, totalBytes: Number(meta?.totalBytes) || 0 };
  } catch (_) { return { buildId: "", total: 0, totalBytes: 0 }; }
}

export async function getProviders() {
  try {
    const data = await api("/api/models/providers");
    const providers = Array.isArray(data.providers) ? data.providers : [];
    const active = providers.find((item) => item.provider === data.active) || providers[0] || null;
    return { providers, active, activeId: data.active || active?.provider || "" };
  } catch (_) {
    return { providers: [], active: null, activeId: "" };
  }
}

export function providerSummary(data) {
  const active = data?.active;
  if (!active) return { configured: false, text: "未配置" };
  if (!active.configured) return { configured: false, text: "未配置" };
  return { configured: true, text: active.model || active.label || active.provider };
}

/**
 * 模型提供商表单：设置页与前置处理第 1 步共用。
 * 逻辑沿用桌面/旧手机端：选择提供商 → 接口地址 / 模型 / Key → 保存并启用 → 测试连接。
 */
export async function mountProviderPanel(container, { onSaved, onChanged } = {}) {
  if (!container) return null;
  let data = await getProviders();
  const state = {
    current: data.activeId || "custom",
    providers: data.providers,
    active: data.active,
    data
  };

  function providerById(id) { return state.providers.find((item) => item.provider === id) || null; }

  function render() {
    const current = providerById(state.current) || state.providers[0] || { provider: "custom", label: "兼容OpenAI协议的自定义模型", baseUrl: "", model: "", configured: false };
    container.innerHTML = `
      <div class="provider-form">
        <div class="provider-guide" data-pv-guide>
          <b>第一次配置？按顺序填这 4 项，大约 1 分钟</b>
          <div class="provider-guide-steps">
            <span><b>① 提供商</b>有 DeepSeek Key 就选 DeepSeek；不确定就保持自定义</span>
            <span><b>② 接口地址</b>通常已填好，不用改</span>
            <span><b>③ 模型</b>不知道就点下方「从接口获取模型列表」，也可手动填写</span>
            <span><b>④ 接口密钥</b>只存本机，不会上传；没有 Key？<a href="https://platform.deepseek.com/api_keys" target="_blank" rel="noopener">去 DeepSeek 获取</a></span>
          </div>
          <p>填完先点「保存并启用」；想确认能否连通，再点「测试连接」。拿不准的项保持默认。</p>
        </div>
        <div class="field">
          <label for="pvSelect">① 提供商</label>
          <select id="pvSelect" data-pv-select>
            ${state.providers.map((item) => `<option value="${esc(item.provider)}" ${item.provider === state.current ? "selected" : ""}>${esc(item.label || item.provider)}${item.provider === state.data.activeId ? "（当前使用）" : ""}</option>`).join("")}
          </select>
        </div>
        <div class="field-row">
          <div class="field">
            <label for="pvBase">② 接口地址</label>
            <input id="pvBase" data-pv-base type="url" inputmode="url" autocomplete="off" spellcheck="false" placeholder="接口地址 https://…/v1" value="${esc(current.baseUrl || "")}">
          </div>
          <div class="field">
            <label for="pvModel">③ 模型</label>
            <input id="pvModel" data-pv-model type="text" autocomplete="off" spellcheck="false" placeholder="模型名称（如 deepseek-chat）" value="${esc(current.model || "")}">
          </div>
        </div>
        <div class="field">
          <label for="pvKey">④ 接口密钥（只保存在本机）</label>
          <div class="key-input-row">
            <input id="pvKey" data-pv-key class="key-masked" type="text" inputmode="text" autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false" enterkeyhint="done" data-1p-ignore data-lpignore="true" data-bwignore="true" placeholder="${current.configured ? "已配置，留空表示不修改" : "输入接口密钥"}" value="">
            <button type="button" class="key-btn" data-pv-paste aria-label="从剪贴板粘贴接口密钥">粘贴</button>
            <button type="button" class="key-btn" data-pv-reveal aria-pressed="false" aria-label="显示或隐藏接口密钥">显示</button>
          </div>
        </div>
        <div class="model-fetch-row">
          <button type="button" class="link-btn" data-pv-fetch-models>从接口获取模型列表</button>
          <span class="model-fetch-hint">也可直接手动填写模型名</span>
        </div>
        <div class="model-picks" data-pv-model-picks hidden></div>
        <div class="provider-actions">
          <button type="button" class="btn primary" data-pv-save>保存并启用</button>
          <button type="button" class="btn" data-pv-test>测试连接</button>
          <button type="button" class="link-btn provider-clear" data-pv-clear ${current.configured ? "" : "hidden"}>清除当前 Key</button>
          <span class="status" data-pv-status role="status">${current.configured ? `已配置：${esc(current.label || current.provider)} · ${esc(current.model || "")}` : "尚未配置 API Key"}</span>
        </div>
      </div>`;
    bind(current);
  }

  function status(text, tone = "") {
    const node = container.querySelector("[data-pv-status]");
    if (!node) return;
    node.textContent = text;
    node.className = "status" + (tone ? " " + tone : "");
  }

  function bind(current) {
    const keyInput = container.querySelector("[data-pv-key]");
    const pasteBtn = container.querySelector("[data-pv-paste]");
    const revealBtn = container.querySelector("[data-pv-reveal]");
    const setMasked = (masked) => {
      if (!keyInput) return;
      keyInput.classList.toggle("key-masked", masked);
      if (revealBtn) {
        revealBtn.textContent = masked ? "显示" : "隐藏";
        revealBtn.setAttribute("aria-pressed", masked ? "false" : "true");
      }
    };
    setMasked(true);
    revealBtn?.addEventListener("click", () => { setMasked(!keyInput.classList.contains("key-masked")); });
    pasteBtn?.addEventListener("click", async () => {
      if (!keyInput) return;
      let pasted = "";
      try {
        if (navigator.clipboard?.readText) pasted = String(await navigator.clipboard.readText() || "");
      } catch (_) {}
      if (pasted.trim()) {
        keyInput.value = pasted.trim();
        keyInput.dispatchEvent(new Event("input", { bubbles: true }));
        setMasked(true);
        status("已从剪贴板粘贴接口密钥；确认后点「保存并启用」。", "ok");
        return;
      }
      // 浏览器拒绝读剪贴板（或剪贴板为空）时，把焦点交还输入框，让用户长按粘贴。
      try { keyInput.focus(); keyInput.setSelectionRange(keyInput.value.length, keyInput.value.length); } catch (_) {}
      status("没有读到剪贴板文字。已把光标放回输入框：请长按输入框选择「粘贴」，或再点一次「粘贴」。", "warn");
    });
    const select = container.querySelector("[data-pv-select]");
    select?.addEventListener("change", () => {
      state.current = select.value;
      const picked = providerById(state.current);
      if (picked) {
        container.querySelector("[data-pv-base]").value = picked.baseUrl || "";
        container.querySelector("[data-pv-model]").value = picked.model || "";
        const keyInput = container.querySelector("[data-pv-key]");
        keyInput.value = "";
        keyInput.placeholder = picked.configured ? "已配置，留空表示不修改" : "输入接口密钥";
        setMasked(true);
        const picks = container.querySelector("[data-pv-model-picks]");
        if (picks) { picks.hidden = true; picks.innerHTML = ""; }
        const clearBtn = container.querySelector("[data-pv-clear]");
        if (clearBtn) clearBtn.hidden = !picked.configured;
        status(picked.configured ? `已配置：${picked.label || picked.provider} · ${picked.model || ""}` : "尚未配置 API Key");
        onChanged?.(picked);
      }
    });
    container.querySelector("[data-pv-fetch-models]")?.addEventListener("click", async () => {
      const provider = state.current || "custom";
      const baseUrl = container.querySelector("[data-pv-base]").value.trim();
      const apiKey = container.querySelector("[data-pv-key]").value.trim();
      const existing = providerById(provider);
      if (!baseUrl) { status("请先填写接口地址", "error"); return; }
      if (!apiKey && !existing?.configured) { status("请先填写接口密钥，再获取模型列表", "error"); return; }
      status("正在从接口获取模型列表…（可能需要几秒）");
      try {
        const payload = { provider, baseUrl };
        if (apiKey) payload.apiKey = apiKey;
        const result = await api('/api/models/catalog', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
        const models = Array.isArray(result.models) ? result.models.filter(Boolean) : [];
        const picks = container.querySelector('[data-pv-model-picks]');
        if (!models.length) { status('接口没有返回可用模型，请手动填写模型名。', 'warn'); if (picks) picks.hidden = true; return; }
        const modelInput = container.querySelector('[data-pv-model]');
        const currentModel = modelInput.value.trim();
        const selected = models.includes(currentModel) ? currentModel : models[0];
        if (!currentModel) modelInput.value = selected;
        if (picks) {
          picks.hidden = false;
          picks.innerHTML = `<label class="model-pick-label" for="pvModelPick">可用模型（${models.length}）</label><select id="pvModelPick" data-pv-model-pick>${models.map((name) => `<option value="${esc(name)}" ${name === (currentModel || selected) ? "selected" : ""}>${esc(name)}</option>`).join("")}</select>`;
          picks.querySelector('[data-pv-model-pick]')?.addEventListener('change', (event) => {
            modelInput.value = event.target.value;
            status(`已选择模型：${event.target.value}；记得保存并启用。`, 'ok');
          });
        }
        status(`已获取 ${models.length} 个模型，可从列表选择；也可手动填写。`, 'ok');
      } catch (error) {
        status('获取模型列表失败：' + friendlyAiError(error, '无法获取模型列表') + ' 也可继续手动填写模型名。', 'error');
      }
    });
    container.querySelector("[data-pv-save]")?.addEventListener("click", async () => {
      const provider = state.current || "custom";
      const baseUrl = container.querySelector("[data-pv-base]").value.trim();
      const model = container.querySelector("[data-pv-model]").value.trim();
      const keyInput = container.querySelector("[data-pv-key]");
      const apiKey = keyInput.value.trim();
      const existing = providerById(provider);
      if (!baseUrl) { status("请先填写接口地址", "error"); return; }
      if (!model) { status("请先填写模型", "error"); return; }
      if (!apiKey && !existing?.configured) { status("请填写接口密钥", "error"); return; }
      status("正在保存…");
      try {
        const payload = { provider, baseUrl, model, activate: true };
        if (apiKey) payload.apiKey = apiKey;
        const result = await api("/api/models/provider", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) });
        state.data = await getProviders();
        state.providers = state.data.providers;
        state.active = state.data.active;
        state.current = state.data.activeId || provider;
        keyInput.value = "";
        keyInput.placeholder = "已配置，留空表示不修改";
        setMasked(true);
        const clearBtn = container.querySelector("[data-pv-clear]");
        if (clearBtn) clearBtn.hidden = false;
        status(`已保存并启用：${result.provider?.label || provider} · ${result.provider?.model || model}`, "ok");
        onSaved?.(state.data);
      } catch (error) {
        status("保存失败：" + error.message, "error");
      }
    });
    container.querySelector("[data-pv-clear]")?.addEventListener("click", async () => {
      const provider = state.current || "custom";
      const picked = providerById(provider);
      if (!picked?.configured) { status("当前提供商没有已保存的 Key。", "warn"); return; }
      const ok = await confirmDialog(`清除「${picked.label || provider}」已保存的接口密钥？清除后需重新填写 Key 才能调用该提供商；不会影响存档与书库。`, { title: "清除当前 Key", okText: "清除 Key", danger: true });
      if (!ok) return;
      status("正在清除 Key…");
      try {
        await api(`/api/models/provider/${encodeURIComponent(provider)}`, { method: "DELETE" });
        state.data = await getProviders();
        state.providers = state.data.providers;
        state.active = state.data.active;
        const refreshed = providerById(provider);
        if (refreshed) {
          const keyInput = container.querySelector("[data-pv-key]");
          if (keyInput) { keyInput.value = ""; keyInput.placeholder = "输入接口密钥"; setMasked(true); }
          const clearBtn = container.querySelector("[data-pv-clear]");
          if (clearBtn) clearBtn.hidden = !refreshed.configured;
        }
        status("已清除当前提供商的已保存 Key；请重新填写后保存并启用。", "ok");
        onChanged?.(state.data);
      } catch (error) {
        status("清除失败：" + error.message, "error");
      }
    });
    container.querySelector("[data-pv-test]")?.addEventListener("click", async () => {
      status("正在测试连接（调用一次模型，可能需要几秒）…");
      try {
        const result = await api("/api/offline/test-ai", { method: "POST" });
        try { recordUsage(result.usage); } catch (_) {}
        if (result.ok) status(`连接成功：${String(result.reply || "").slice(0, 40) || "模型已响应"}`, "ok");
        else status(friendlyAiError(new Error(result.error || "模型没有响应"), "连接失败"), "error");
      } catch (error) {
        status("连接失败：" + friendlyAiError(error, "连接失败"), "error");
      }
    });
  }

  render();
  return {
    async refresh() {
      state.data = await getProviders();
      state.providers = state.data.providers;
      state.active = state.data.active;
      state.current = state.data.activeId || state.current;
      render();
    },
    get configured() { return Boolean(providerById(state.current)?.configured); }
  };
}
