// 发布页（landing v2）：手机竖屏首次打开 / #/landing 时展示豆包定稿版品牌、玩法、三步、安装与 FAQ；
// 横屏或点「进入应用」后隐藏，回到原来的标题/游戏流程。视觉/文案来自 docs/design/landing-v2/；平台分支与动效由本工程实现。
import { toast } from "/ui.js";
import { openInstallGuide, installContext } from "/install-guide.js";
import { INSTALL_STATE_KEY, installGuideSteps, readInstallState } from "/install-guide-core.js";
import { TITLE_MASCOT_HTML } from "/vendor/title-mascot-markup.js";
import { initTitleMascot } from "/vendor/title-mascot.js";

const root = document.documentElement;
const landing = document.getElementById("landing");
const BYPASS_KEY = "coal-e-landing-bypass";
let bypass = false;
try { bypass = sessionStorage.getItem(BYPASS_KEY) === "1"; } catch (_) {}
let initialized = false;
let buildLoaded = false;
let landingMascotCtrl = null;

const COPY = {
  ctaDefault: "用 iPhone Safari 或 Android Chrome 打开，添加到主屏幕后就能从图标全屏横屏进入；离线资源下完后，断网也能继续读之前的进度。",
  ctaInApp: "微信里没法直接添加到主屏幕，可以点右上角「…」选在浏览器打开，或者复制链接去 Safari / Chrome。",
  ctaDesktop: "电脑上不用安装，点「先进去看看」就能直接体验；如果想装到手机上，复制链接到手机浏览器打开就好。",
  ctaStandalone: "把手机横过来，就可以开始了。",
  subDefault: "装好后从桌面图标就能全屏横屏打开；首次约 35MB 离线资源下完后，断网也能进标题续玩。",
  subInApp: "当前是内置浏览器：先复制链接，到 Safari / Chrome 打开，再按步骤添加。",
  subDesktop: "在手机上打开本页，再按步骤添加到主屏幕；桌面可直接进入应用体验。"
};

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]));
}

function isMobileLike() {
  try {
    if (/Android|iPhone|iPad|iPod/i.test(navigator.userAgent || "")) return true;
    return window.matchMedia?.("(pointer: coarse)")?.matches === true && Math.min(window.screen?.width || 0, window.screen?.height || 0) < 900;
  } catch (_) { return false; }
}

function isPortrait() {
  try {
    if (window.matchMedia?.("(orientation: portrait)")?.matches === true) return true;
    return window.innerHeight > window.innerWidth;
  } catch (_) { return false; }
}

function hashIsLanding() {
  return String(location.hash || "").replace(/^#\/?/, "").split("?")[0] === "landing";
}

function shouldShowLanding() {
  if (hashIsLanding()) return true;
  return isMobileLike() && isPortrait() && !bypass;
}

function markAutoShown() {
  try {
    const state = readInstallState(localStorage.getItem(INSTALL_STATE_KEY));
    if (!state.autoShown) {
      localStorage.setItem(INSTALL_STATE_KEY, JSON.stringify({ ...state, autoShown: true, at: Date.now() }));
    }
  } catch (_) {}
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

function tryLandscape() {
  try {
    const docEl = document.documentElement;
    if (!document.fullscreenElement && docEl.requestFullscreen) {
      docEl.requestFullscreen().then(() => { try { screen.orientation?.lock?.("landscape")?.catch?.(() => {}); } catch (_) {} }).catch(() => {});
    } else {
      try { screen.orientation?.lock?.("landscape")?.catch?.(() => {}); } catch (_) {}
    }
  } catch (_) {}
}

function enterApp() {
  bypass = true;
  try { sessionStorage.setItem(BYPASS_KEY, "1"); } catch (_) {}
  if (hashIsLanding()) {
    try { history.replaceState(null, "", "#/"); } catch (_) { location.hash = "#/"; }
  }
  root.classList.remove("landing-on");
  try { window.__mobileSyncGate?.(); } catch (_) {}
  try { window.dispatchEvent(new Event("resize")); } catch (_) {}
  tryLandscape();
}

function handleInstallClick() {
  const context = installContext();
  if (context.standalone) { enterApp(); return; }
  if (!context.mobile || context.inApp || context.platform === "desktop") { copyLink(); return; }
  openInstallGuide({ auto: false });
}

function renderLanding() {
  if (!landing) return;
  const context = installContext();
  const standalone = context.standalone;
  const desktop = context.platform === "desktop";
  const inApp = context.inApp;
  landing.classList.toggle("is-standalone", standalone);

  const env = document.getElementById("landingPlatform");
  if (env) env.innerHTML = `检测到 <b>${escapeHtml(context.label)}</b>`;
  const stepsEl = document.getElementById("landingSteps");
  if (stepsEl) {
    const steps = standalone || desktop ? [] : installGuideSteps(context);
    stepsEl.innerHTML = steps.map((step) => `<li><div><p class="t">${escapeHtml(step.title)}</p><p class="d">${escapeHtml(step.desc)}</p></div></li>`).join("");
    stepsEl.hidden = !steps.length;
  }
  const installSection = document.getElementById("landingInstallSection");
  if (installSection) installSection.hidden = standalone;
  const installSub = document.getElementById("landingInstallSub");
  if (installSub) installSub.textContent = inApp ? COPY.subInApp : desktop ? COPY.subDesktop : COPY.subDefault;

  const primaryLabel = standalone ? "横屏开始" : (desktop || inApp) ? "复制链接" : "添加到主屏幕";
  document.querySelectorAll("[data-install-label]").forEach((node) => { node.textContent = primaryLabel; });
  for (const id of ["landingInstall", "landingInstallInline"]) {
    const node = document.getElementById(id);
    if (node) node.hidden = standalone;
  }
  const copyBtn = document.getElementById("landingCopy");
  if (copyBtn) copyBtn.hidden = standalone || desktop || inApp;
  const enterLabel = standalone ? "横屏开始" : "先进去看看";
  for (const id of ["landingEnter", "landingEnterInline"]) {
    const node = document.getElementById(id);
    if (node) node.textContent = enterLabel;
  }
  const topEnter = document.getElementById("landingEnterTop");
  if (topEnter) topEnter.innerHTML = `${standalone ? "横屏开始" : "进入应用"} <i>→</i>`;
  const footerEnter = document.getElementById("landingEnterFooter");
  if (footerEnter) footerEnter.textContent = `${standalone ? "横屏开始" : "进入应用"} →`;
  const note = document.getElementById("landingCtaNote");
  if (note) note.textContent = standalone ? COPY.ctaStandalone : inApp ? COPY.ctaInApp : desktop ? COPY.ctaDesktop : COPY.ctaDefault;
}

async function loadBuild() {
  if (buildLoaded) return;
  buildLoaded = true;
  const node = document.getElementById("landingBuild");
  try {
    const report = await fetch("/build-report.json?t=" + Date.now(), { cache: "no-store" }).then((r) => (r.ok ? r.json() : null));
    const buildId = String(report?.buildId || "");
    if (node) node.textContent = buildId ? `构建 ${buildId}` : "构建未知";
  } catch (_) {
    if (node && (!node.textContent || node.textContent === "构建加载中…")) node.textContent = "构建未知";
  }
}

function mountLandingMascot() {
  const slot = document.getElementById("landingMascotSlot");
  if (!slot) return;
  if (landingMascotCtrl) return;
  // 替换唯一 id，避免与标题页 #titleMascotButton 冲突
  const html = TITLE_MASCOT_HTML
    .replaceAll("id=\"titleMascot\"", "id=\"landingMascot\"")
    .replaceAll("id=\"titleMascotButton\"", "id=\"titleMascotButton\"")
    .replaceAll("id=\"titleMascotStatus\"", "id=\"titleMascotStatus\"");
  slot.innerHTML = html;
  landingMascotCtrl = initTitleMascot(slot);
}

function unmountLandingMascot() {
  if (!landingMascotCtrl) return;
  try { landingMascotCtrl.dispose?.(); } catch (_) {}
  landingMascotCtrl = null;
  const slot = document.getElementById("landingMascotSlot");
  if (slot) slot.innerHTML = "";
}

function syncLanding() {
  if (!landing) return;
  const on = shouldShowLanding();
  const was = root.classList.contains("landing-on");
  root.classList.toggle("landing-on", on);
  if (on) {
    renderLanding();
    mountLandingMascot();
    markAutoShown();
    void loadBuild();
  } else {
    unmountLandingMascot();
    if (was) {
      try { window.__mobileSyncGate?.(); } catch (_) {}
    }
  }
  landing.setAttribute("aria-hidden", String(!on));
}

export function initLanding() {
  if (initialized || !landing) return;
  initialized = true;
  document.getElementById("landingInstall")?.addEventListener("click", handleInstallClick);
  document.getElementById("landingInstallInline")?.addEventListener("click", handleInstallClick);
  document.getElementById("landingCopy")?.addEventListener("click", copyLink);
  for (const id of ["landingEnter", "landingEnterInline", "landingEnterTop", "landingEnterFooter"]) {
    document.getElementById(id)?.addEventListener("click", enterApp);
  }
  window.addEventListener("hashchange", syncLanding);
  window.addEventListener("resize", syncLanding);
  window.addEventListener("orientationchange", () => setTimeout(syncLanding, 160));
  window.visualViewport?.addEventListener("resize", syncLanding);
  try { screen.orientation?.addEventListener?.("change", () => setTimeout(syncLanding, 160)); } catch (_) {}
  window.addEventListener("appinstalled", () => { renderLanding(); syncLanding(); });
  syncLanding();
}

initLanding();
