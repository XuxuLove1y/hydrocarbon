// “添加到主屏幕”引导的纯逻辑（无 DOM，可在 Node 单测）。
// 目标：不同平台给对不同步骤；内置浏览器（微信/QQ 等）先引导到系统浏览器；桌面只提示用手机打开。

export const INSTALL_STATE_KEY = "vmodel.mobile.install.v1";

const IN_APP_RE = /MicroMessenger|QQ\/|Weibo|DingTalk|AlipayClient|BytedanceWebview|aweme|Douyin|XiaoHongShu|Telegram|Line\/|FBAN|FBAV|Instagram|WeChat/i;
const IOS_RE = /iPhone|iPad|iPod/i;
const ANDROID_RE = /Android/i;

export function detectInstallContext({ ua = "", standalone = false, maxTouchPoints = 0, landscape = false } = {}) {
  const orient = landscape === true ? "landscape" : "portrait";
  if (standalone) {
    return { platform: "standalone", os: "", inApp: false, browser: "", mobile: true, standalone: true, landscape: landscape === true, label: "已从主屏幕打开" };
  }
  const u = String(ua || "");
  const ipadDesktop = /Macintosh/i.test(u) && Number(maxTouchPoints) > 1;
  const ios = IOS_RE.test(u) || ipadDesktop;
  const android = ANDROID_RE.test(u);
  const inApp = IN_APP_RE.test(u);
  if (inApp) {
    const os = ios ? "ios" : android ? "android" : "";
    return { platform: "inapp", os, inApp: true, browser: "", mobile: true, standalone: false, landscape: landscape === true, label: os === "ios" ? "iPhone · 内置浏览器" : os === "android" ? "Android · 内置浏览器" : "内置浏览器" };
  }
  if (ios) {
    // iOS 上只有 Safari 提供“添加到主屏幕”；Chrome/Edge/Firefox 等需先转到 Safari。
    const other = /CriOS|FxiOS|EdgiOS|OPiOS|GSA\//i.test(u);
    const safari = !other && /Safari\//i.test(u);
    return { platform: safari ? "ios-safari" : "ios-other", os: "ios", inApp: false, browser: safari ? "Safari" : "其他浏览器", mobile: true, standalone: false, landscape: landscape === true, label: safari ? "iPhone · Safari" : "iPhone · 其他浏览器" };
  }
  if (android) {
    const google = /Chrome\//i.test(u) && !/EdgA|OPR|SamsungBrowser|Firefox|FxiOS|MicroMessenger|QQ\//i.test(u);
    return { platform: google ? "android-chrome" : "android-other", os: "android", inApp: false, browser: google ? "Chrome" : "其他浏览器", mobile: true, standalone: false, landscape: landscape === true, label: google ? "Android · Chrome" : "Android · 其他浏览器" };
  }
  return { platform: "desktop", os: "", inApp: false, browser: "", mobile: false, standalone: false, landscape: landscape === true, label: "桌面浏览器" };
}

// 安装步骤文案采用豆包 v2 稿（copy.md §4.1）：Safari 分享位置同时写明竖屏底部/横屏顶部右侧，
// 不再依赖方向分支；各平台步骤数按真实路径收口（iOS 其他/内置 2 步、Android Chrome 3 步、桌面不展示步骤）。
const STEP_IOS_SHARE = { icon: "share", title: "点工具栏的分享按钮", desc: "竖屏在底部工具栏，横屏在顶部右侧；没看到就先轻点屏幕边缘。" };
const STEP_IOS_ADD = { icon: "add", title: "选「添加到主屏幕」", desc: "不同 iOS 版本的菜单可能写作 Add to Home Screen。" };
const STEP_IOS_CONFIRM = { icon: "home", title: "点右上角「添加」", desc: "回主屏幕，从图标启动——那就是全屏横屏的应用。" };
const STEP_IOS_OTHER = { icon: "browser", title: "先转到 Safari", desc: "iOS 上只有 Safari 能添加到主屏幕；点地址栏旁的「在 Safari 中打开」，或复制链接粘贴到 Safari。" };
const STEP_IOS_OTHER_2 = { icon: "share", title: "之后的步骤一样", desc: "到 Safari 里按上面的三步做即可。" };
const STEP_INAPP_1 = { icon: "browser", title: "点右上角「…」", desc: "选「在默认浏览器中打开」；没有这一项就直接复制链接。" };
const STEP_INAPP_2 = { icon: "browser", title: "在 Safari / Chrome 里打开", desc: "粘贴链接，再按对应系统的步骤添加。" };
const STEP_ANDROID_MENU = { icon: "menu", title: "点右上角的 ⋮", desc: "在菜单里找「安装应用」或「添加到主屏幕」。" };
const STEP_ANDROID_CONFIRM = { icon: "download", title: "确认安装", desc: "名称可能略有不同；若页面出现「立即安装」，可以直接一键装。" };
const STEP_ANDROID_LAUNCH = { icon: "home", title: "从桌面图标启动", desc: "全屏横屏打开，和 App 一致。" };
const STEP_ANDROID_OTHER_1 = { icon: "browser", title: "改用 Chrome 打开", desc: "点当前浏览器菜单，选「在 Chrome 中打开」；或复制链接后粘贴到 Chrome。" };

export function installGuideSteps(context = {}) {
  const c = context || {};
  switch (c.platform) {
    case "ios-safari":
      return [STEP_IOS_SHARE, STEP_IOS_ADD, STEP_IOS_CONFIRM];
    case "ios-other":
      return [STEP_IOS_OTHER, STEP_IOS_OTHER_2];
    case "inapp":
      return [STEP_INAPP_1, STEP_INAPP_2];
    case "android-chrome":
      return [STEP_ANDROID_MENU, STEP_ANDROID_CONFIRM, STEP_ANDROID_LAUNCH];
    case "android-other":
      return [STEP_ANDROID_OTHER_1, STEP_ANDROID_MENU, STEP_ANDROID_CONFIRM];
    case "desktop":
    default:
      return [];
  }
}

export function readInstallState(value) {
  let raw = value;
  if (typeof raw === "string") {
    try { raw = JSON.parse(raw); } catch (_) { raw = null; }
  }
  const data = raw && typeof raw === "object" ? raw : {};
  return {
    autoShown: data.autoShown === true,
    dismissed: data.dismissed === true,
    installed: data.installed === true,
    at: Number(data.at) || 0
  };
}

export function shouldAutoShowInstallGuide({ context, state, route = "", hasOverlay = false } = {}) {
  const c = context || {};
  const s = state || {};
  if (!c.mobile || c.standalone || c.platform === "desktop") return false;
  if (s.autoShown || s.dismissed || s.installed) return false;
  if (hasOverlay) return false;
  const name = String(route || "").replace(/^#\/?/, "").split("?")[0];
  return name === "" || name === "title";
}

// 是否展示“安装到主屏幕”入口（标题/设置按钮）：手机浏览器里显示；已安装/桌面隐藏。
export function shouldShowInstallEntry(context) {
  const c = context || {};
  return Boolean(c.mobile) && !c.standalone && c.platform !== "desktop";
}
