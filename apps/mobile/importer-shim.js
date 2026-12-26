// 前置处理 / 导入工作台（iframe）的离线 API 接管：与移动版主页面共用同一套本机引擎与 IndexedDB。
import { handleOfflineApi } from "/apps/web/offline/offline-api.js";

window.__COAL_E_STANDALONE__ = true;
window.__COAL_MOBILE_V2__ = true;
const nativeFetch = window.fetch.bind(window);
window.fetch = async (input, init) => {
  let href = "";
  try { href = typeof input === "string" ? new URL(input, location.href).href : (input?.url || ""); } catch (_) { href = ""; }
  if (href) {
    const url = new URL(href);
    if (url.origin === location.origin && url.pathname.startsWith("/api/")) {
      let request;
      try {
        if (input instanceof Request) request = init ? new Request(input, init) : input;
        else request = new Request(href, init);
      } catch (_) {
        request = new Request(href, { method: init?.method || "GET", headers: init?.headers, body: init?.body });
      }
      return handleOfflineApi(request, url);
    }
  }
  return nativeFetch(input, init);
};
