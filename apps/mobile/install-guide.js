// “添加到主屏幕”引导 UI（豆包 v2 install-sheet 视觉）：平台识别 → 分步图示 / 复制链接 / Android 一键安装 /
// 首次访问自动引导一次（避开开场 coach、landing 与其它弹窗）；标题与设置常驻手动入口。
import { toast } from "/ui.js";
import {
  INSTALL_STATE_KEY,
  detectInstallContext,
  installGuideSteps,
  readInstallState,
  shouldAutoShowInstallGuide,
  shouldShowInstallEntry
} from "/install-guide-core.js";

let deferredPrompt = null;
let currentModal = null;
let currentContext = null;
let titleSince = 0;
let initialized = false;

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]));
}

function readState() {
  try { return readInstallState(localStorage.getItem(INSTALL_STATE_KEY)); } catch (_) { return readInstallState(null); }
}

function writeState(patch) {
  const next = { ...readState(), ...patch, at: Date.now() };
  try { localStorage.setItem(INSTALL_STATE_KEY, JSON.stringify(next)); } catch (_) {}
  refreshEntries();
  return next;
}

function isStandaloneNow() {
  try {
    if (window.matchMedia?.("(display-mode: standalone)")?.matches === true) return true;
    if (window.navigator.standalone === true) return true;
  } catch (_) {}
  return false;
}

export function installContext() {
  let landscape = false;
  try { landscape = window.matchMedia?.("(orientation: landscape)")?.matches === true || window.innerWidth > window.innerHeight; } catch (_) {}
  return detectInstallContext({
    ua: navigator.userAgent || "",
    standalone: isStandaloneNow(),
    maxTouchPoints: Number(navigator.maxTouchPoints) || 0,
    landscape
  });
}

function titleRoute() {
  const raw = String(location.hash || "#/").replace(/^#\/?/, "").split("?")[0];
  return raw === "" || raw === "title";
}

export function refreshEntries() {
  let context = currentContext || installContext();
  const visible = shouldShowInstallEntry(context) && !readState().installed;
  document.querySelectorAll("[data-install-open]").forEach((node) => {
    try { node.hidden = !visible; } catch (_) {}
  });
}

function copyLink() {
  const url = location.href.split("#")[0];
  const fallback = () => {
    try {
      const input = document.createElement("textarea");
      input.value = url;
      input.setAttribute("readonly", "");
      input.style.position = "fixed";
      input.style.opacity = "0";
      document.body.appendChild(input);
      input.select();
      document.execCommand("copy");
      input.remove();
      toast("链接已复制，去 Safari / Chrome 粘贴打开就好。", "ok");
    } catch (_) { toast("没能自动复制，可以长按地址栏手动复制一下。", "error"); }
  };
  if (navigator.clipboard?.writeText) {
    navigator.clipboard.writeText(url).then(() => toast("链接已复制，去 Safari / Chrome 粘贴打开就好。", "ok")).catch(fallback);
  } else fallback();
}

export function openInstallGuide({ auto = false } = {}) {
  if (currentModal) return;
  const context = installContext();
  currentContext = context;
  if (context.standalone || context.platform === "desktop") {
    if (auto) writeState({ autoShown: true });
    return;
  }
  if (auto) writeState({ autoShown: true });
  const steps = installGuideSteps(context);
  const canNative = Boolean(deferredPrompt) && context.platform === "android-chrome";
  const primaryIsNative = canNative;
  const primaryLabel = primaryIsNative ? "立即安装" : "复制链接";
  const stepsHtml = steps.length ? `<ol class="isteps">${steps.map((step) => `<li><div><p class="t">${escapeHtml(step.title)}</p><p class="d">${escapeHtml(step.desc)}</p></div></li>`).join("")}</ol>` : `<ol class="isteps" hidden></ol>`;
  const layer = document.createElement("div");
  layer.className = "install-sheet-layer";
  layer.innerHTML = `<div class="install-sheet-scrim" data-install-close></div>
    <section class="install-sheet install-guide" role="dialog" aria-modal="true" aria-labelledby="installSheetTitle">
      <button class="sheet-close" type="button" data-install-close aria-label="关闭安装提示">✕</button>
      <div class="grab" aria-hidden="true"></div>
      <div class="layout">
        <div class="head-block">
          <p class="eyebrow">INSTALL / 主屏幕应用</p>
          <h2 id="installSheetTitle">把它装到主屏幕</h2>
          <p class="sub">装好从图标全屏横屏启动；首次约 35MB 离线资源下完，断网也能续玩。</p>
          <div class="plat">检测到 <b>${escapeHtml(context.label)}</b>${canNative ? " · 可直接一键安装" : ""}</div>
        </div>
        ${stepsHtml}
        <div class="ibtns">
          <button class="btn on-dark" type="button" ${primaryIsNative ? "data-install-native" : "data-install-copy"}>${primaryLabel}</button>
          ${primaryIsNative ? `<button class="btn on-dark-ghost" type="button" data-install-copy>复制链接</button>` : ""}
        </div>
        <p class="tip"><span>装之前可先「设置 → 导出存档备份」，装好再导入；<b>备份不含模型 Key</b>，需要重新填。</span></p>
        <div class="sheet-links">
          <button type="button" data-install-later>稍后</button>
          <button type="button" data-install-dismiss>不再提示</button>
        </div>
      </div>
    </section>`;
  document.body.appendChild(layer);

  const onKey = (event) => { if (event.key === "Escape") close(); };
  function close() {
    try { layer.remove(); } catch (_) {}
    document.removeEventListener("keydown", onKey);
    if (currentModal && currentModal.layer === layer) currentModal = null;
  }
  currentModal = { layer, close };
  document.addEventListener("keydown", onKey);
  layer.querySelectorAll("[data-install-close]").forEach((node) => node.addEventListener("click", close));
  layer.querySelector("[data-install-later]")?.addEventListener("click", close);
  layer.querySelector("[data-install-dismiss]")?.addEventListener("click", () => {
    writeState({ dismissed: true, autoShown: true });
    close();
    toast("已收起提示，后面想看步骤可以去「设置」里找。", "ok");
  });
  layer.querySelectorAll("[data-install-copy]").forEach((node) => node.addEventListener("click", copyLink));
  layer.querySelector("[data-install-native]")?.addEventListener("click", async () => {
    const promptEvent = deferredPrompt;
    if (!promptEvent) return;
    try {
      promptEvent.prompt();
      const choice = await promptEvent.userChoice;
      deferredPrompt = null;
      if (choice?.outcome === "accepted") {
        writeState({ installed: true, autoShown: true });
        close();
        toast("已开始安装，请从主屏幕图标打开", "ok");
      } else {
        toast("已取消安装；也可以按上面的步骤手动添加", "info");
        close();
      }
    } catch (_) {
      deferredPrompt = null;
      toast("一键安装不可用，请按步骤手动添加", "error");
      close();
    }
  });
  refreshEntries();
}

function tick() {
  refreshEntries();
  if (!titleRoute()) { titleSince = 0; return; }
  if (!titleSince) titleSince = Date.now();
  if (Date.now() - titleSince < 900) return;
  const context = currentContext || installContext();
  const state = readState();
  const overlay = Boolean(document.querySelector(".coach-layer, .modal, .install-sheet-layer")) || document.documentElement.classList.contains("landing-on");
  if (shouldAutoShowInstallGuide({ context, state, route: location.hash || "#/", hasOverlay: overlay })) {
    openInstallGuide({ auto: true });
  }
}

export function initInstallGuide() {
  if (initialized) return;
  initialized = true;
  window.addEventListener("beforeinstallprompt", (event) => {
    try { event.preventDefault(); } catch (_) {}
    deferredPrompt = event;
  });
  window.addEventListener("appinstalled", () => {
    deferredPrompt = null;
    writeState({ installed: true, autoShown: true });
    try { currentModal?.close?.(); } catch (_) {}
    currentModal = null;
    refreshEntries();
    toast("已安装到主屏幕，可从图标启动", "ok");
  });
  document.addEventListener("click", (event) => {
    const target = event.target?.closest?.("[data-install-open]");
    if (!target) return;
    event.preventDefault();
    openInstallGuide({ auto: false });
  });
  window.addEventListener("hashchange", () => { titleSince = 0; refreshEntries(); });
  window.setInterval(tick, 450);
  refreshEntries();
}
