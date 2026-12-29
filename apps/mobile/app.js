// 烃 / 移动版（独立横屏 PWA）— M1：标题 / 设置 / 前置处理（导入 + 书架）/ 开局 / 游戏占位。
import { resolveViewport } from "/viewport-logic.js";
import { playRouteFx, routeMotionDirection } from "/motion.js";
import { mountPerform } from "/perform.js";
// 设计逻辑对齐桌面端：空白启动 → 模型配置 → 导入世界书/人物卡 → 转换自洽 → 选书架 → 生成开局 → 进入游戏。
// 复用 /apps/web/offline/* 引擎与 /packages/* 规则；不复用桌面 DOM/CSS。
import { TITLE_MASCOT_HTML } from "/vendor/title-mascot-markup.js";
import { initTitleMascot } from "/vendor/title-mascot.js";
import { $, $$, esc, api, toast, openModal, confirmDialog, loadBuildInfo, getProviders, providerSummary, mountProviderPanel, friendlyAiError } from "/ui.js";
import { exportAll, importAll, resetAll } from "/apps/web/offline/offline-store.js";
import { loadVisualCatalog } from "/apps/web/features/visual-assets.js";
import { resolveAvatarFromCatalog } from "/apps/web/features/avatar-directory.js";
import { mountAssetMatcher } from "/assets.js";
import { mountGameScreen } from "/game.js";
import { initAudio, playForRoute, getAudioPrefs, setAudioPrefs, audioTrackLabel, playSfx } from "/audio.js";
import { usageView, clearSessionUsage } from "/usage.js";
import { mountPricingSettings } from "/pricing.js";
import { mountMusicSettings } from "/music.js";
import { startCoach, closeCoach } from "/coach.js";
import { initInstallGuide } from "/install-guide.js";

const app = $("#app");
initAudio();
initInstallGuide();
let cleanup = null;
let renderSeq = 0;

function routeName() {
  const raw = String(location.hash || "#/").replace(/^#\/?/, "").split("?")[0];
  return raw;
}

async function refreshTopbar(route = "") {
  const data = await getProviders();
  const summary = providerSummary(data);
  const chip = $("#topProviderChip");
  if (chip) {
    chip.textContent = summary.text;
    chip.classList.toggle("ok", summary.configured);
    chip.title = summary.configured ? "当前模型" : "尚未配置云端模型";
  }
  $("#topSettings")?.classList.toggle("on", route === "settings");
  $("#topSettings")?.setAttribute("href", "#/settings");
  $("#topPerform")?.classList.toggle("on", route === "perform");
  $("#topPerform")?.setAttribute("href", "#/perform");
  $("#topManage")?.classList.toggle("on", route === "manage");
  $("#topManage")?.setAttribute("href", "#/manage");
}

function showError(error) {
  app.innerHTML = `<section class="view title-view"><div class="title-copy">
    <span class="eyebrow">HYDROCARBON / MOBILE</span>
    <h1><span class="title-wordmark">烃</span></h1>
    <p class="title-note">页面初始化失败：${esc(error?.message || error)}</p>
    <div class="title-actions"><button type="button" class="btn primary" id="errRetry">重试</button><a class="btn" href="#/settings">设置</a></div>
  </div></section>`;
  $("#errRetry")?.addEventListener("click", () => render());
}

/* ============================================================
   标题 / 当前进度
   ============================================================ */
function flowStep(label, sub, index, active, done) {
  return `<div class="flow-step ${index === active ? "active" : ""} ${done ? "done" : ""}"><span class="num">0${index}</span><span><b>${esc(label)}</b><small>${esc(sub)}</small></span></div>`;
}

function scenarioTimeText(scenario) {
  const tp = scenario?.timePoint;
  if (!tp) return "—";
  if (typeof tp === "string") return tp;
  return tp.label || tp.time || tp.text || "—";
}

async function mountTitle() {
  const [bootData, providerData, build, catalog, savesData] = await Promise.all([
    api("/api/strict/bootstrap"),
    getProviders(),
    loadBuildInfo(),
    loadVisualCatalog({ force: true }).catch(() => ({ characters: [], packs: [], itemIcons: [] })),
    api("/api/strict/saves?all=1").catch(() => ({ entries: [] }))
  ]);
  const summary = providerSummary(providerData);
  const library = bootData.library || null;
  const bundle = bootData.bundle || null;
  const scenario = bootData.scenario || null;
  const actor = bootData.actor || null;
  const characterSources = (bootData.characterSources || []).filter((item) => item && item.id);
  const providerConfigured = summary.configured;
  const hasScenario = Boolean(scenario && library);
  const hasLibrary = Boolean(library);
  const activeStep = hasScenario ? 4 : hasLibrary ? 3 : 1;
  const contentName = hasScenario ? (scenario.title || "开场") : hasLibrary ? "等待生成开场" : "还没开始设置";
  const contentDesc = hasScenario
    ? (scenario.opening || scenario.description || `${scenario.actor?.name || actor?.name || "角色"} · 已就绪`)
    : hasLibrary
      ? `${library.name} · ${bundle?.name || "暂无剧本"}；下一步：${providerConfigured ? "生成开场" : "先配模型，再生成开场"}。`
      : "第一次使用？点主按钮开始：先填模型 Key，再导入世界书/人物卡。引擎不内置剧情。";
  const lines = [
    ["AI 模型", providerConfigured ? `${summary.text}` : "未配置"],
    ["当前书架", library?.name || "—"],
    ["当前剧本", bundle?.name || "—"],
    ["设定条目", bundle ? String(bundle.entities ?? "—") : "0"],
    ["世界书 / 条目", bundle ? `${bundle.worldbooks ?? "—"} / ${bundle.worldbookEntries ?? "—"}` : "—"],
    ["当前角色", (scenario?.actor?.name || actor?.name) || "—"],
    ["开局时间", scenarioTimeText(scenario)],
    ["开局场景", scenario?.title || "—"],
    ["存档点", `${(Array.isArray(savesData?.entries) ? savesData.entries : []).filter((entry) => !String(entry.key || "").includes("|e2e:")).length} 组`]
  ];

  const hasConfiguredProvider = (providerData.providers || []).some((item) => item.configured);
  let primaryLabel = "开始设置（4 步）";
  if (hasLibrary && !hasScenario) primaryLabel = providerConfigured ? "生成开局场景" : "配置云端模型";
  if (hasScenario) primaryLabel = "进入游戏";

  app.innerHTML = `<section class="view title-view">
    <div class="title-grid">
      <div class="title-copy">
        <span class="eyebrow">HYDROCARBON / NARRATIVE ENGINE</span>
        <h1><span class="title-wordmark">烃</span><small class="title-suffix">AI · TRPG 叙事引擎</small></h1>
        <div class="title-actions">
          <button type="button" class="btn primary" id="titlePrimary">${esc(primaryLabel)}</button>
          <a class="btn perform-entry" id="titlePerform" href="#/perform" title="写剧情脚本，AI 扩写成片；独立于 RPG，不需要世界书">演绎模式</a>
          ${hasScenario ? `<button type="button" class="btn" id="titleRegenerate">重新生成开局场景</button>` : ""}
          <button type="button" class="btn ghost" id="titleManage">资源与存档</button>
          <button type="button" class="btn ghost install-entry" id="titleInstall" data-install-open hidden>安装到主屏幕</button>
        </div>
        <p class="title-note" id="titleNote"></p>
        <p class="title-perform-hint">演绎模式：你写剧情脚本，AI 扩写成片；独立存档，不需要世界书。<a class="inline-link" href="#/perform">进入</a></p>
      </div>
      <div class="title-mascot-slot">${TITLE_MASCOT_HTML}</div>
      <aside class="progress-card" aria-label="当前进度">
        <span class="eyebrow">CURRENT PROGRESS</span>
        <h2>${esc(contentName)}</h2>
        <p>${esc(contentDesc)}</p>
        <div class="progress-lines">
          ${lines.map(([k, v]) => `<div class="progress-line"><span>${esc(k)}</span><b title="${esc(v)}">${esc(v)}</b>${k === "AI 模型" && hasConfiguredProvider ? `<button type="button" class="progress-inline-btn" id="titleModelSwitch" aria-label="切换模型">切换</button>` : ""}</div>`).join("")}
        </div>
      </aside>
    </div>
    <footer class="title-flow">
      <div class="flow-title"><b>CHANNEL FLOW</b><small>LINEAR PIPELINE</small></div>
      <div class="flow-steps">
        ${flowStep("设置模型", "SETUP", 1, activeStep, activeStep > 1)}
        ${flowStep("导入剧本", "IMPORT", 2, activeStep, activeStep > 2)}
        ${flowStep("生成开场", "START", 3, activeStep, activeStep > 3)}
        ${flowStep("开始游戏", "GAME", 4, activeStep, false)}
      </div>
    </footer>
  </section>`;

  const note = $("#titleNote");
  const GUIDE_TITLE_KEY = "coal-e-mobile-guide-title-v1";
  if (note) {
    if (!hasLibrary) {
      note.innerHTML = `<b>第一次使用？</b>跟着屏幕上的高亮走：填模型 Key → 导入你自己的世界书/人物卡 → 生成开场（约 3 分钟）。需要自备模型 Key 和世界书/人物卡（JSON/PNG）；引擎不内置剧情。${providerConfigured ? "" : ` 还没配模型？主按钮第 1 步会带你填，也可以先 <a class="inline-link" href="#/settings">填 API Key</a>。`} <button type="button" class="link-btn title-guide-link" id="titleGuideOpen">看引导</button>`;
    } else if (!hasScenario) {
      note.innerHTML = providerConfigured
        ? `剧本已就绪：点主按钮「生成开局场景」→ 选角色 → 写一句开场（可留默认）→ 进入游戏。 <button type="button" class="link-btn title-guide-link" id="titleGuideOpen">看引导</button>`
        : `剧本已就绪，但还没配模型。点主按钮先去 <a class="inline-link" href="#/settings">填 API Key</a>，保存并启用后回来生成开场。 <button type="button" class="link-btn title-guide-link" id="titleGuideOpen">看引导</button>`;
    } else {
      note.innerHTML = `开场已就绪：${esc(scenario.title || "开局场景")}。点「进入游戏」继续；每次行动后会自动存档。素材匹配与导入新剧本都在「资源与存档 → 管理书库」里。${providerConfigured ? "" : ` 还没配模型，行动前先 <a class="inline-link" href="#/settings">填 API Key</a>。`} <button type="button" class="link-btn title-guide-link" id="titleGuideOpen">看引导</button>`;
    }
  }

  function titleTourSteps() {
    const steps = [];
    if (!hasLibrary) {
      if (providerConfigured) {
        steps.push({ target: "#titlePrimary", kicker: "第 1 步 · 导入剧本", title: "导入你的剧本", text: "点这里开始 4 步向导：模型已就绪，选世界书/人物卡 → 点「分析并下一步」自动转换并加入书架 → 完成（图片素材可跳过）。需要自备文件，引擎不内置剧情。", placement: "below" });
      } else {
        steps.push({ target: "#titlePrimary", kicker: "第 1 步 · 配模型与导入", title: "从主按钮开始", text: "点这里进入 4 步向导：第 1 步填 API Key（推荐 DeepSeek），第 2 步选世界书/人物卡后点「分析并下一步」，其余自动完成。约 3 分钟，图片可跳过；需要自备 Key 和文件，引擎不内置剧情。顶栏「设置」也能单独配 Key。", placement: "below" });
      }
    } else if (!hasScenario) {
      if (providerConfigured) {
        steps.push({ target: "#titlePrimary", kicker: "第 1 步 · 生成开场", title: "生成开局场景", text: "点这里：选一个角色 → 写一句开场（可留默认）→ AI 会生成开场场景和行动卡。", placement: "below" });
      } else {
        steps.push({ target: "#titlePrimary", kicker: "第 1 步 · 配模型", title: "还差模型 Key", text: "点这里先去设置填写 API Key 并保存启用；回到标题后，主按钮会变成「生成开局场景」。", placement: "below" });
      }
    } else {
      steps.push({ target: "#titlePrimary", kicker: "第 1 步 · 开始游戏", title: "进入游戏", text: "点这里继续阅读与行动；每次行动后会自动存档，下次从标题或主屏继续。", placement: "below" });
    }
    steps.push({ target: ".progress-card", kicker: `第 ${steps.length + 1} 步 · 看进度`, title: "进度都在这张卡片", text: "当前模型、书架、剧本、角色、开场和存档点都会显示在这里；卡片标题会提示下一步该做什么。", placement: "left" });
    return steps;
  }

  function startTitleTour() {
    try { localStorage.setItem(GUIDE_TITLE_KEY, "1"); } catch (_) {}
    startCoach(titleTourSteps(), { kicker: "视觉引导", onDone: () => {}, onSkip: () => {} });
  }
  $("#titleGuideOpen")?.addEventListener("click", () => startTitleTour());
  let guideSeen = false;
  try { guideSeen = localStorage.getItem(GUIDE_TITLE_KEY) === "1"; } catch (_) {}
  if (!guideSeen) window.setTimeout(() => { if (!document.querySelector(".coach-layer") && !document.querySelector(".modal")) startTitleTour(); }, 420);

  const mascot = initTitleMascot(app);
  cleanup = () => { try { mascot?.dispose?.(); } catch (_) {} try { closeCoach(); } catch (_) {} };

  const openCreator = () => openScenarioCreator(bootData, catalog);

  $("#titlePrimary")?.addEventListener("click", () => {
    if (!hasLibrary) { location.hash = "#/setup"; return; }
    if (!hasScenario) {
      if (!providerConfigured) { location.hash = "#/settings"; return; }
      openCreator();
      return;
    }
    location.hash = "#/game";
  });
  $("#titleRegenerate")?.addEventListener("click", () => {
    if (!providerConfigured) { toast("请先在设置中配置云端模型", "error"); return; }
    openCreator();
  });
  $("#titleManage")?.addEventListener("click", () => { location.hash = "#/manage"; });
  $("#titleModelSwitch")?.addEventListener("click", () => {
    const providers = Array.isArray(providerData.providers) ? providerData.providers : [];
    const activeId = providerData.activeId || providerData.active?.provider || "";
    const rows = providers.map((provider) => {
      const current = provider.provider === activeId;
      const configured = Boolean(provider.configured);
      return `<button type="button" class="title-model-option${current ? " is-current" : ""}" data-title-provider="${esc(provider.provider)}" ${configured ? "" : "disabled"}>
        <span><b>${esc(provider.label || provider.provider)}</b><small>${esc(provider.model || "未填写模型")}</small></span>
        <em>${current ? "当前" : configured ? "切换" : "未配置"}</em>
      </button>`;
    }).join("");
    openModal({
      eyebrow: "MODEL / 切换模型",
      title: "切换模型",
      desc: "只列出已配置的提供商；密钥、接口地址与更多模型在设置中维护。",
      body: `<div class="title-model-list">${rows || `<p class="empty-note">没有可用的模型提供商。</p>`}</div><p class="status" id="titleModelStatus"></p>`,
      actions: `<a class="btn ghost" href="#/settings">完整模型设置</a><button type="button" class="btn" data-modal-close>关闭</button>`,
      onMount(wrap, close) {
        wrap.querySelectorAll("[data-modal-close]").forEach((button) => button.addEventListener("click", close));
        wrap.querySelector('a[href="#/settings"]')?.addEventListener("click", () => close());
        const statusNode = wrap.querySelector("#titleModelStatus");
        const setStatus = (text, tone = "") => { if (statusNode) { statusNode.textContent = text; statusNode.className = "status" + (tone ? " " + tone : ""); } };
        wrap.querySelectorAll("[data-title-provider]").forEach((button) => {
          button.addEventListener("click", async () => {
            const providerId = button.dataset.titleProvider;
            const target = providers.find((item) => item.provider === providerId);
            if (!target) return;
            if (!target.configured) { setStatus("该提供商尚未配置 API Key。", "error"); return; }
            if (providerId === activeId) { setStatus("这已是当前模型。", ""); return; }
            wrap.querySelectorAll("[data-title-provider]").forEach((item) => { item.disabled = true; });
            setStatus(`正在切换到 ${target.label || providerId}…`);
            try {
              await api("/api/models/provider", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ provider: providerId, activate: true }) });
              toast(`已切换到 ${target.label || providerId} · ${target.model || ""}`, "ok");
              close();
              window.setTimeout(() => {
                if (location.hash && location.hash !== "#/") location.hash = "#/";
                else window.dispatchEvent(new Event("hashchange"));
              }, 220);
            } catch (error) {
              setStatus("切换失败：" + error.message, "error");
              wrap.querySelectorAll("[data-title-provider]").forEach((item) => { item.disabled = false; });
            }
          });
        });
      }
    });
  });
  $("#topSettings")?.addEventListener("click", () => {});
}

function actorAvatarMarkup(catalog, actor, bundleId = "") {
  try {
    const avatar = resolveAvatarFromCatalog(catalog || {}, { id: actor?.id || "", name: actor?.name || "", aliases: actor?.aliases || [] }, { bundleId });
    if ((avatar.type === "image" || avatar.type === "silhouette") && avatar.file) return `<img class="actor-avatar" alt="${esc(actor?.name || "")}" src="${esc(avatar.file)}">`;
    return `<span class="actor-avatar text-avatar">${esc(avatar.text || (actor?.name || "?").slice(0, 1))}</span>`;
  } catch (_) {
    return `<span class="actor-avatar text-avatar">${esc((actor?.name || "?").slice(0, 1))}</span>`;
  }
}

function openScenarioCreator(bootData, catalog = null) {
  const sources = (bootData.characterSources || []).filter((item) => item && item.id);
  const fallback = (bootData.entities || []).filter((item) => item?.kind === "character").map((item) => ({ id: item.id, name: item.name }));
  const actors = sources.length ? sources : fallback;
  const defaultActorId = bootData.scenario?.actor?.id || bootData.actor?.id || actors[0]?.id || "";
  const actorOptions = actors.map((item) => `<option value="${esc(item.id)}" ${item.id === defaultActorId ? "selected" : ""}>${esc(item.name || item.id)}</option>`).join("");
  const initialActor = actors.find((item) => item.id === defaultActorId) || actors[0] || null;
  const body = `
    <div class="field">
      <label for="scActor">开局角色</label>
      <div class="actor-select-row">
        <span data-sc-avatar>${actorAvatarMarkup(catalog, initialActor, bootData.bundle?.id || "")}</span>
        <select id="scActor">${actorOptions || `<option value="">书库中没有可玩角色</option>`}</select>
      </div>
    </div>
    <div class="field">
      <label for="scPrompt">开局描述</label>
      <textarea id="scPrompt" rows="3" placeholder="例如：抵达旧观测站的第一晚，窗外正在下盐碱雨。"></textarea>
    </div>
    <p class="status" id="scStatus">AI 会结合当前书库的时间、场景与角色，生成开局场景和行动卡。</p>
    <div class="modal-actions">
      <button type="button" class="btn" data-sc-cancel>取消</button>
      <button type="button" class="btn primary" data-sc-generate>AI 构建开局场景</button>
    </div>`;
  openModal({
    eyebrow: "START SCENE / 开局",
    title: "生成开局场景",
    desc: "选择角色并描述开场；生成后会保存到当前书架。",
    body,
    onMount(wrap, close) {
      const statusNode = wrap.querySelector("#scStatus");
      const setStatus = (text, tone = "") => { if (!statusNode) return; statusNode.textContent = text; statusNode.className = "status" + (tone ? " " + tone : ""); };
      wrap.querySelector("[data-sc-cancel]")?.addEventListener("click", close);
      const generate = wrap.querySelector("[data-sc-generate]");
      const actorSelect = wrap.querySelector("#scActor");
      const avatarSlot = wrap.querySelector("[data-sc-avatar]");
      actorSelect?.addEventListener("change", () => {
        const actor = actors.find((item) => item.id === actorSelect.value) || actors[0] || null;
        if (avatarSlot) avatarSlot.innerHTML = actorAvatarMarkup(catalog, actor, bootData.bundle?.id || "");
      });
      generate?.addEventListener("click", async () => {
        const actorId = actorSelect?.value || "";
        if (!actorId) { setStatus("当前书库没有可玩角色，请先回到「导入剧本」检查导入。", "error"); return; }
        generate.disabled = true;
        generate.textContent = "正在构建…";
        setStatus("正在调用模型构建开局场景（可能需要 10–60 秒）…");
        try {
          const result = await api("/api/strict/scenario/generate", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ actorId, prompt: wrap.querySelector("#scPrompt")?.value.trim() || "" })
          });
          close();
          toast(`开局场景已生成：${result.scenario?.title || "开局"}`, "ok");
          await render();
        } catch (error) {
          generate.disabled = false;
          generate.textContent = "再试一次";
          const raw = String(error?.message || error || "").trim();
          const friendly = friendlyAiError(error, "AI 开局生成失败");
          const tech = raw && !friendly.includes(raw) ? `（技术信息：${raw.slice(0, 220)}）` : "";
          setStatus(`生成失败：${friendly}${tech} 没有写入任何开局。请检查模型配置后重试；若反复失败，把这条技术信息发给作者。`, "error");
        }
      });
    }
  });
}

/* ============================================================
   设置 / 控制台
   ============================================================ */
async function mountSettings() {
  const fromGame = /(?:^|[?&])from=game(?:&|$)/.test(String(location.hash || ""));
  const [build, settingsData] = await Promise.all([
    loadBuildInfo(),
    api("/api/settings").catch(() => ({ ok: true, settings: { aiUsage: null } }))
  ]);
  let aiUsageSettings = settingsData?.settings?.aiUsage || null;
  let pricingController = null;
  let musicController = null;
  app.innerHTML = `<section class="view scroll-view">
    <header class="room-head">
      <div>
        <span class="eyebrow">CONTROL ROOM / SETTINGS</span>
        <h1>设置</h1>
        <p>日常只需要改「云端模型」里的 Key；其余选项都可以先保持默认。</p>
      </div>
      <div class="room-head-actions">
        ${fromGame ? `<a class="btn primary" id="settingsBackGame" href="#/game">返回游戏</a>` : ""}
        <a class="btn ghost" href="#/">返回标题</a>
      </div>
    </header>
    <div class="settings-guide"><b>先改这一处就够了：</b>云端模型 → 填 API Key → 保存并启用。AI 花费估算、背景音乐、世界书启用、数据与更新都可以先不管；需要时再回来调整。</div>
    <div class="room-grid">
      <section class="panel">
        <span class="panel-tag">MODEL PROVIDER</span>
        <h2>云端模型（必填）</h2>
        <p class="panel-sub">直接连接模型接口；Key 只保存在本机，不会上传。选好提供商后填 ④ API Key，再点「保存并启用」。</p>
        <div id="settingsProvider"></div>
      </section>
      <section class="panel">
        <span class="panel-tag">LOCAL DATA / BUILD</span>
        <h2>本机数据与更新（可选）</h2>
        <div class="build-line" id="settingsBuild">当前构建：${esc(build.buildId || "未知")} · ${build.total || "—"} 个离线文件 · ${build.totalBytes ? (build.totalBytes / 1048576).toFixed(1) + "MB" : "—"}</div>
        <div class="data-actions">
          <button type="button" class="btn small install-entry" id="settingsInstall" data-install-open hidden>安装到主屏幕</button>
          <a class="btn small" href="#/landing">打开发布页</a>
          <button type="button" class="btn small" id="settingsExport">导出存档备份</button>
          <button type="button" class="btn small" id="settingsImport">导入备份文件</button>
          <button type="button" class="btn small" id="settingsUpdate">检查更新</button>
          <button type="button" class="btn small" id="settingsReinstall">重装离线资源</button>
          <button type="button" class="btn small" id="settingsReset">重置本机进度</button>
        </div>
        <p class="status" id="settingsStatus"></p>
        <p class="data-note">备份包含存档、书架/书库、素材包与模型配置（不含 API Key）；重置会清除本机存档、书架/书库、素材包与图鉴，保留模型 Key。移动版旧数据不迁移。</p>
      </section>
    </div>
    <div class="room-grid" style="margin-top:12px">
      <section class="panel">
        <span class="panel-tag">AUDIO / BGM & SFX</span>
        <h2>声音</h2>
        <p class="panel-sub">内置 6 首背景音乐 + 本机自定义曲目 + 场景/氛围绑定 + 轻量合成音效；首次点按页面后开始播放（iOS 限制）。曲目只保存在本机，不进存档与备份包。</p>
        <div class="sound-row">
          <div class="sound-info"><b>背景音乐</b><small data-audio-now>标题 / 游戏自动切换</small></div>
          <div class="sound-actions"><button type="button" class="toggle-btn" data-audio-toggle="bgm" id="audioBgmToggle">开</button></div>
        </div>
        <div class="sound-row">
          <div class="sound-info"><b>音量</b><small>0 – 100</small></div>
          <div class="sound-actions"><input type="range" id="audioVolume" min="0" max="100" step="1" aria-label="背景音乐音量"></div>
        </div>
        <div class="sound-row">
          <div class="sound-info"><b>操作音效</b><small>点击 / 行动 / 结果提示音</small></div>
          <div class="sound-actions"><button type="button" class="toggle-btn" data-audio-toggle="sfx" id="audioSfxToggle">开</button></div>
        </div>
        <div class="sound-row">
          <div class="sound-info"><b>音效音量</b><small>0 – 100 · 默认 55</small></div>
          <div class="sound-actions"><input type="range" id="audioSfxVolume" min="0" max="100" step="1" aria-label="操作音效音量"></div>
        </div>
        <div class="sound-row">
          <div class="sound-info"><b>试听音效</b><small>使用当前音效音量</small></div>
          <div class="sound-actions"><button type="button" class="btn small" id="audioSfxTest">试听</button></div>
        </div>
        <p class="status" id="audioStatus"></p>
        <div id="settingsMusic"></div>
      </section>
      <section class="panel">
        <span class="panel-tag">AI USAGE / SESSION</span>
        <h2>AI 花费估算（可选）</h2>
        <p class="panel-sub">统计本次会话里 AI 裁决、叙述、检查、切页、终端与连接测试的用量；价格按本机「AI 价格」设置估算，不代表实际账单。</p>
        <div class="usage-grid" id="usageGrid"></div>
        <div class="data-actions"><button type="button" class="btn small" id="usageClear">清空本次统计</button></div>
        <p class="data-note" id="usageNote"></p>
      </section>
    </div>
    <div class="room-grid" style="margin-top:12px">
      <section class="panel">
        <span class="panel-tag">LORE / 世界书启用</span>
        <h2>世界书启用</h2>
        <p class="panel-sub">勾选要参与生成的全局世界书条目；当前书库的世界书由导入剧本时自动带入并默认参与，下方没有条目时不用管。</p>
        <div id="settingsLore"></div>
        <p class="status" id="settingsLoreStatus"></p>
      </section>
    </div>
    <div id="settingsPricing" style="margin-top:12px"></div>
  </section>`;

  const statusNode = $("#settingsStatus");
  const setStatus = (text, tone = "") => { if (!statusNode) return; statusNode.textContent = text; statusNode.className = "status" + (tone ? " " + tone : ""); };
  await mountProviderPanel($("#settingsProvider"), {
    onSaved: async () => { setStatus("模型已保存并启用。", "ok"); await refreshTopbar("settings"); },
    onChanged: async () => { await refreshTopbar("settings"); }
  });
  // 视觉引导：还没配 Key 时，直接高亮 Key 输入框与保存按钮（不弹面板）。
  try {
    const guideKey = "coal-e-mobile-guide-settings-v1";
    const currentProviders = await getProviders();
    const needsKey = !currentProviders.active?.configured;
    let settingsGuideSeen = false;
    try { settingsGuideSeen = localStorage.getItem(guideKey) === "1"; } catch (_) {}
    if (needsKey && !settingsGuideSeen) {
      window.setTimeout(() => {
        if (document.querySelector(".coach-layer") || document.querySelector(".modal") || !document.querySelector("#settingsProvider [data-pv-key]")) return;
        try { localStorage.setItem(guideKey, "1"); } catch (_) {}
        startCoach([
          { target: "#settingsProvider [data-pv-key]", kicker: "第 1 步 · 填 Key", title: "只填 API Key 就行", text: "这里是 ④ 接口密钥，只保存在本机。推荐在 ① 提供商 选 DeepSeek，地址和模型会自动带出；没有 Key 点面板里的「去 DeepSeek 获取」。", placement: "below" },
          { target: "#settingsProvider [data-pv-save]", kicker: "第 2 步 · 保存", title: "保存并启用", text: "填完先点这里「保存并启用」；想确认能否连通，再点旁边「测试连接」，出错会用中文说明原因和下一步。", placement: "above" }
        ], { kicker: "设置 · 视觉引导", onDone: () => { try { refreshTopbar("settings"); } catch (_) {} } });
      }, 650);
    }
  } catch (_) {}

  $("#settingsExport")?.addEventListener("click", async () => {
    try {
      setStatus("正在导出备份…");
      const data = await exportAll();
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = `coal-e-mobile-backup-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 4000);
      setStatus("备份已导出（不含 API Key）。", "ok");
    } catch (error) { setStatus("导出失败：" + error.message, "error"); }
  });
  const fileInput = $("#backupFile");
  $("#settingsImport")?.addEventListener("click", () => fileInput?.click());
  if (fileInput) {
    fileInput.value = "";
    fileInput.onchange = async () => {
      const file = fileInput.files?.[0];
      if (!file) return;
      try {
        setStatus("正在导入备份…");
        const payload = JSON.parse(await file.text());
        const result = await importAll(payload, { merge: true });
        setStatus(`已导入 ${result.importedKeys} 组存档；页面即将刷新。`, "ok");
        setTimeout(() => location.reload(), 800);
      } catch (error) { setStatus("导入失败：" + error.message, "error"); }
      finally { fileInput.value = ""; }
    };
  }
  $("#settingsUpdate")?.addEventListener("click", async () => {
    setStatus("正在检查更新…");
    try { await window.__mobileCheckForUpdate?.(); setStatus("已检查更新；如有新版本会在顶部提示「新版本已就绪」。", "ok"); }
    catch (_) { setStatus("检查更新失败，请稍后重试。", "error"); }
  });
  $("#settingsReinstall")?.addEventListener("click", async () => {
    const ok = await confirmDialog("清理离线缓存并重新下载最新版？不会清除存档、书库、素材包与 API Key；页面会刷新。", { title: "重装离线资源", okText: "清理并重装" });
    if (!ok) return;
    try {
      if ("serviceWorker" in navigator) for (const reg of await navigator.serviceWorker.getRegistrations()) await reg.unregister();
      if ("caches" in window) {
        const keys = await caches.keys();
        await Promise.all(keys.filter((key) => key.startsWith("coal-e-mobile-next-")).map((key) => caches.delete(key)));
      }
      setStatus("已清理缓存，正在重载…", "ok");
      setTimeout(() => location.reload(), 350);
    } catch (error) { setStatus("重装失败：" + error.message, "error"); }
  });
  $("#settingsReset")?.addEventListener("click", async () => {
    const ok = await confirmDialog("重置本机进度？将清除手机上的存档、书架/书库、素材包与图鉴（保留模型 Key）。此操作不可撤销，建议先导出备份。", { title: "重置本机进度", okText: "重置", danger: true });
    if (!ok) return;
    try {
      await resetAll({ keepProvider: true });
      toast("本机进度已重置", "ok");
      location.hash = "#/";
      setTimeout(() => location.reload(), 250);
    } catch (error) { setStatus("重置失败：" + error.message, "error"); }
  });
  // 声音设置
  const audioStatus = $("#audioStatus");
  const setAudioStatus = (text, tone = "") => { if (audioStatus) { audioStatus.textContent = text; audioStatus.className = "status" + (tone ? " " + tone : ""); } };
  function renderAudioUI() {
    const prefs = getAudioPrefs();
    const bgmBtn = $("#audioBgmToggle");
    const sfxBtn = $("#audioSfxToggle");
    const volume = $("#audioVolume");
    if (bgmBtn) { bgmBtn.textContent = prefs.enabled ? "开" : "关"; bgmBtn.classList.toggle("on", prefs.enabled); }
    if (sfxBtn) { sfxBtn.textContent = prefs.sfx ? "开" : "关"; sfxBtn.classList.toggle("on", prefs.sfx); }
    if (volume) volume.value = String(Math.round(prefs.volume * 100));
    const sfxVolume = $("#audioSfxVolume");
    if (sfxVolume) sfxVolume.value = String(Math.round((Number(prefs.sfxVolume ?? 0.55)) * 100));
    const now = $("[data-audio-now]");
    if (now) now.textContent = prefs.enabled ? `当前：${audioTrackLabel() || "等待首次点按解锁"}` : "已关闭";
  }
  renderAudioUI();
  try {
    musicController = mountMusicSettings($("#settingsMusic"), {
      toast: (text, tone) => setAudioStatus(text, tone || "ok"),
      onChange: () => renderAudioUI()
    });
  } catch (error) { console.warn("music settings failed", error); }
  $("#audioBgmToggle")?.addEventListener("click", () => {
    const next = setAudioPrefs({ enabled: !getAudioPrefs().enabled });
    renderAudioUI();
    setAudioStatus(next.enabled ? "背景音乐已开启；首次点按后开始播放。" : "背景音乐已关闭。", "ok");
  });
  $("#audioSfxToggle")?.addEventListener("click", () => {
    const next = setAudioPrefs({ sfx: !getAudioPrefs().sfx });
    renderAudioUI();
    setAudioStatus(next.sfx ? "操作音效已开启。" : "操作音效已关闭。", "ok");
  });
  $("#audioVolume")?.addEventListener("input", (event) => {
    const value = Math.max(0, Math.min(100, Number(event.target.value) || 0)) / 100;
    setAudioPrefs({ volume: value });
    renderAudioUI();
    setAudioStatus(`音量已设为 ${Math.round(value * 100)}%。`);
  });
  $("#audioSfxVolume")?.addEventListener("input", (event) => {
    const value = Math.max(0, Math.min(100, Number(event.target.value) || 0)) / 100;
    setAudioPrefs({ sfxVolume: value });
    renderAudioUI();
    setAudioStatus(`音效音量已设为 ${Math.round(value * 100)}%。`);
  });
  $("#audioSfxTest")?.addEventListener("click", () => {
    if (!getAudioPrefs().sfx) { setAudioPrefs({ sfx: true }); renderAudioUI(); }
    playSfx("success");
    setAudioStatus("已试听操作音效。", "ok");
  });
  // 世界书启用：与桌面 /api/lore + settings.loreIds 对齐；无全局条目时给出说明。
  async function mountLoreSettings() {
    const host = $("#settingsLore");
    const statusNode = $("#settingsLoreStatus");
    if (!host) return;
    const setLoreStatus = (text, tone = "") => { if (statusNode) { statusNode.textContent = text; statusNode.className = "status" + (tone ? " " + tone : ""); } };
    let entries = [];
    let selected = new Set();
    try {
      const [lore, cfg] = await Promise.all([
        api("/api/lore?limit=200").catch(() => ({ entries: [] })),
        api("/api/settings").catch(() => ({ settings: {} }))
      ]);
      entries = Array.isArray(lore.entries) ? lore.entries : [];
      selected = new Set(Array.isArray(cfg.settings?.loreIds) ? cfg.settings.loreIds.map(String) : []);
    } catch (error) {
      host.innerHTML = `<p class="data-note">读取世界书失败：${esc(error.message)}</p>`;
      return;
    }
    if (!entries.length) {
      host.innerHTML = `<p class="data-note">当前没有可选的全局世界书条目；当前书库的世界书由导入剧本时自动带入并默认参与生成。</p>`;
      return;
    }
    const renderLore = () => {
      host.innerHTML = `<div class="lore-select-list">${entries.map((entry) => {
        const id = String(entry.id || entry.title || "");
        return `<label class="lore-select-item"><input type="checkbox" data-lore-id="${esc(id)}" ${selected.has(id) ? "checked" : ""}><span><b>${esc(entry.title || id)}</b><small>${esc(entry.group || "")}${entry.keys?.length ? " · " + esc(entry.keys.join(" / ")) : ""}</small><em>${esc(String(entry.excerpt || entry.content || "").slice(0, 100))}</em></span></label>`;
      }).join("")}</div>
      <div class="data-actions"><button type="button" class="btn small" id="loreSelectAll">全选</button><button type="button" class="btn small" id="loreSelectNone">清空</button><button type="button" class="btn small primary" id="loreSave">保存启用项</button><span class="status" id="loreInlineStatus">已选 ${selected.size} / ${entries.length}</span></div>`;
      host.querySelectorAll("[data-lore-id]").forEach((input) => {
        input.addEventListener("change", () => {
          if (input.checked) selected.add(input.dataset.loreId); else selected.delete(input.dataset.loreId);
          const inline = host.querySelector("#loreInlineStatus");
          if (inline) inline.textContent = `已选 ${selected.size} / ${entries.length}`;
        });
      });
      host.querySelector("#loreSelectAll")?.addEventListener("click", () => { selected = new Set(entries.map((entry) => String(entry.id || entry.title || ""))); renderLore(); });
      host.querySelector("#loreSelectNone")?.addEventListener("click", () => { selected = new Set(); renderLore(); });
      host.querySelector("#loreSave")?.addEventListener("click", async () => {
        setLoreStatus("正在保存世界书启用项…");
        try {
          await api("/api/settings", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ loreIds: [...selected] }) });
          setLoreStatus(`已保存：启用 ${selected.size} / ${entries.length} 条世界书。`, "ok");
        } catch (error) {
          setLoreStatus("保存失败：" + error.message, "error");
        }
      });
    };
    renderLore();
  }
  await mountLoreSettings();
  // AI 用量
  function renderUsageUI() {
    const view = usageView(aiUsageSettings);
    const grid = $("#usageGrid");
    if (grid) {
      grid.innerHTML = `
        <div class="usage-stat"><span>调用</span><b>${esc(view.calls)} 次</b></div>
        <div class="usage-stat"><span>总 token</span><b>${esc(view.totalText)}</b></div>
        <div class="usage-stat"><span>输入 / 输出</span><b>${esc(view.inputText)} / ${esc(view.outputText)}</b></div>
        <div class="usage-stat"><span>估算费用</span><b>${esc(view.costText)}</b></div>`;
    }
    const note = $("#usageNote");
    if (note) note.textContent = view.calls ? `价格：${view.rateText}。${view.pricing ? "按本机价格估算，不代表账单。" : "未设置价格时只统计 token。"}` : "尚无调用。进行一次行动、终端消息或模型连接测试后会出现在这里。";
  }
  renderUsageUI();
  try {
    pricingController = mountPricingSettings($("#settingsPricing"), {
      getSettings: () => aiUsageSettings,
      onSaved: (next) => { aiUsageSettings = next || null; renderUsageUI(); },
      toast: (text, tone) => setAudioStatus(text, tone || "ok")
    });
  } catch (error) { console.warn("pricing settings failed", error); }
  $("#usageClear")?.addEventListener("click", () => {
    clearSessionUsage(); renderUsageUI(); setAudioStatus("已清空本次 AI 用量统计。", "ok");
    try { pricingController?.refresh?.(); } catch (_) {}
  });
  cleanup = () => {
    if (fileInput) fileInput.onchange = null;
    try { pricingController?.dispose?.(); } catch (_) {}
    try { musicController?.dispose?.(); } catch (_) {}
  };
}

/* ============================================================
   前置处理向导：01 模型 → 02 导入文件 → 03 素材（可选） → 04 完成（M2）
   ============================================================ */
async function mountSetup() {
  const providerData = await getProviders();
  let providerConfigured = Boolean(providerData.active?.configured);
  let step = 1;
  let importerState = { phase: "idle", saved: false, degraded: false, error: "" };
  let importedBundle = null;
  let importerLoaded = false;
  let libraries = [];
  let selectedLibraryId = "";
  let added = false;
  let libraryBusy = false;
  let assetController = null;
  let assetMounted = false;

  app.innerHTML = `<section class="view setup-view">
    <header class="setup-head">
      <div>
        <span class="eyebrow">SETUP / 导入剧本</span>
        <h1>导入剧本</h1>
        <p>把世界书/人物卡变成可玩的剧本：填模型 → 导入文件 → 素材（可跳过） → 完成。共 4 步，约 3 分钟；第 2 步只需选文件、点一次「分析并下一步」，其余自动完成。</p>
      </div>
      <a class="btn ghost" href="#/">返回标题</a>
    </header>
    <nav class="setup-steps" aria-label="导入剧本步骤">
      <button type="button" class="setup-step" data-setup-step="1" data-sfx="none"><span class="num">01</span>填模型 Key</button>
      <button type="button" class="setup-step" data-setup-step="2" data-sfx="none"><span class="num">02</span>导入文件</button>
      <button type="button" class="setup-step" data-setup-step="3" data-sfx="none"><span class="num">03</span>素材匹配 <em>可选</em></button>
      <button type="button" class="setup-step" data-setup-step="4" disabled data-sfx="none"><span class="num">04</span>完成</button>
    </nav>
    <div class="setup-progress" aria-hidden="true"><i></i></div>
    <div class="setup-body">
      <section class="setup-panel" data-setup-panel="1">
        <div class="setup-scroll">
          <div class="panel">
            <span class="panel-tag">STEP 01 / MODEL</span>
            <h2>填模型 Key</h2>
            <p class="panel-sub">第 1 步只需要准备好 API Key；推荐 DeepSeek，在 ① 提供商 选好后地址和模型会自动带出，拿不准就保持默认。Key 只保存在本机，不会上传。</p>
            <div id="setupProvider"></div>
          </div>
        </div>
        <footer class="setup-footer">
          <span class="status" id="setupModelStatus">${providerConfigured ? "模型已配置，可以继续。" : "请先保存并启用一个模型。"}</span>
          <div class="setup-footer-actions">
            <button type="button" class="btn" id="setupBack1">返回标题</button>
            <button type="button" class="btn primary" id="setupNext1" data-sfx="none" ${providerConfigured ? "" : "disabled"}>下一步：导入文件</button>
          </div>
        </footer>
      </section>

      <section class="setup-panel setup-import-panel" data-setup-panel="2" hidden>
        <div class="setup-import-simple" id="setupImportSimple">
          <div class="setup-import-head">
            <span class="panel-tag">STEP 02 / IMPORT</span>
            <h2>导入剧本文件</h2>
            <p>把世界书或人物卡放进来（JSON / PNG / ZIP，可多选）。点一次「分析并下一步」，转换、保存、加入书架都会自动完成。</p>
          </div>
          <label class="setup-import-drop" id="setupImportDrop" for="setupImportFiles">
            <input id="setupImportFiles" type="file" multiple accept=".json,.png,.zip,application/json,image/png,application/zip">
            <span class="setup-import-plus" aria-hidden="true">＋</span>
            <span class="setup-import-drop-copy"><b>选择文件</b><small>世界书 / 人物卡 · JSON、PNG、ZIP · 可多选</small></span>
          </label>
          <div class="setup-import-files" id="setupFileList" hidden></div>
          <div class="setup-import-actions">
            <button type="button" class="btn primary" id="setupAnalyzeNext" disabled>分析并下一步</button>
            <span class="status" id="setupImportStatus">还没有选择文件</span>
          </div>
          <button type="button" class="btn ghost small setup-import-back" id="setupBack2" data-sfx="none">返回上一步</button>
          <div class="importer-wrap" id="setupImporterWrap" hidden><iframe id="importerFrame" title="世界书导入与转换" src="about:blank"></iframe></div>
        </div>
      </section>

      <section class="setup-panel" data-setup-panel="3" hidden>
        <div class="setup-assets-hint"><b>可选步骤</b><span>给角色/场景配图片用的；不导入也能正常文字游玩。建议先只导入人物包，场景/物品可稍后在「更多素材」补充；完成后也能在「资源与存档 → 管理书库 → 素材匹配」修改。</span></div>
        <div class="setup-assets-host" id="setupAssetsHost"></div>
      </section>

      <section class="setup-panel" data-setup-panel="4" hidden>
        <div class="setup-scroll" id="setupFinishBody"></div>
      </section>
    </div>
  </section>`;

  const stepButtons = $$("[data-setup-step]");
  const panels = $$("[data-setup-panel]");
  const importStatus = $("#setupImportStatus");
  const analyzeBtn = $("#setupAnalyzeNext");
  const importFileInput = $("#setupImportFiles");
  const importFileList = $("#setupFileList");
  const importDrop = $("#setupImportDrop");
  let selectedImportFiles = [];
  let importBusy = false;
  let autoSaving = false;
  let autoAdding = false;
  let importError = "";
  let importWatchdog = 0;

  function updateStepGates() {
    stepButtons.forEach((button) => {
      const index = Number(button.dataset.setupStep);
      const ready = index === 1 || (index === 2 && providerConfigured) || ((index === 3 || index === 4) && Boolean(importedBundle && added));
      button.disabled = !ready;
      button.classList.toggle("locked", !ready);
    });
  }

  function setSetupProgress() {
    const bar = app.querySelector(".setup-progress i");
    if (bar) bar.style.width = Math.round((Math.max(1, step) / 4) * 100) + "%";
  }

  function goStep(next) {
    if (next < 1 || next > 4) return;
    if (next === 2 && !providerConfigured) { toast("请先保存并启用模型", "error"); return; }
    if ((next === 3 || next === 4) && !(importedBundle && added)) { toast("请先完成步骤 02 的文件导入（会自动加入书架）", "error"); return; }
    const prevStep = step;
    const direction = next >= prevStep ? "forward" : "back";
    step = next;
    panels.forEach((panel) => {
      const on = Number(panel.dataset.setupPanel) === step;
      panel.hidden = !on;
      panel.classList.remove("is-step-enter");
      if (on && prevStep !== step) {
        // 步骤内过渡：前进从右、返回从左，只做 transform/opacity；与路由协议条同一节拍。
        panel.dataset.stepDir = direction;
        void panel.offsetWidth;
        panel.classList.add("is-step-enter");
        window.setTimeout(() => { try { panel.classList.remove("is-step-enter"); } catch (_) {} }, 480);
      }
    });
    if (prevStep !== step) {
      try { playSfx("uiStep"); } catch (_) {}
      setSetupProgress();
    }
    stepButtons.forEach((button) => {
      const index = Number(button.dataset.setupStep);
      button.classList.toggle("on", index === step);
      button.classList.toggle("done", index < step);
    });
    updateStepGates();
    if (step === 2) {
      ensureImporterFrame();
      updateSimpleImportUI();
      maybeStartSetupImportCoach();
    }
    if (step === 3) void ensureAssetStep();
    if (step === 4) void renderFinishStep();
  }

  stepButtons.forEach((button) => {
    const index = Number(button.dataset.setupStep);
    button.addEventListener("click", () => {
      if (button.disabled) {
        if (index === 2) toast("请先保存并启用模型", "error");
        else if (index === 3 || index === 4) toast("请先完成步骤 02 的文件导入（会自动加入书架）", "error");
        return;
      }
      goStep(index);
    });
  });

  // 第 1 步：模型
  const providerPanel = await mountProviderPanel($("#setupProvider"), {
    onSaved: async (data) => {
      providerConfigured = Boolean(data.active?.configured);
      $("#setupNext1").disabled = !providerConfigured;
      $("#setupModelStatus").textContent = providerConfigured ? "模型已保存并启用，可以继续。" : "请先保存并启用一个模型。";
      $("#setupModelStatus").className = "status " + (providerConfigured ? "ok" : "");
      updateStepGates();
      await refreshTopbar("setup");
    }
  });
  updateStepGates();
  setSetupProgress();
  $("#setupNext1")?.addEventListener("click", () => { if (providerConfigured) goStep(2); });
  $("#setupBack1")?.addEventListener("click", () => { location.hash = "#/"; });
  $("#setupBack2")?.addEventListener("click", () => { if (!importBusy && !autoAdding) goStep(1); });

  // 第 2 步：极简导入——一个文件入口 + 一个「分析并下一步」，转换/保存/加入书架自动完成
  function ensureImporterFrame() {
    if (importerLoaded) return;
    importerLoaded = true;
    const frame = $("#importerFrame");
    if (frame) frame.src = "/apps/importer/?v=mobile-next-3";
  }
  function importFileSize(bytes) {
    const n = Number(bytes) || 0;
    if (n >= 1048576) return (n / 1048576).toFixed(1) + " MB";
    if (n >= 1024) return Math.round(n / 1024) + " KB";
    return Math.max(0, n) + " B";
  }
  function setImportStatus(text, tone = "") {
    if (!importStatus) return;
    importStatus.textContent = text || "";
    importStatus.className = "status" + (tone ? " " + tone : "");
  }
  function renderImportFileList() {
    if (!importFileList) return;
    importFileList.hidden = !selectedImportFiles.length;
    importFileList.innerHTML = selectedImportFiles.map((file) => `<span class="setup-file-chip"><b>${esc(file.name)}</b><small>${esc(importFileSize(file.size))}</small></span>`).join("");
  }
  function updateSimpleImportUI() {
    if (analyzeBtn) {
      analyzeBtn.disabled = importBusy || autoSaving || autoAdding || (!selectedImportFiles.length && !(importedBundle && importerState.saved));
      analyzeBtn.textContent = autoAdding ? "正在加入书架…" : (autoSaving ? "正在保存转换结果…" : (importBusy ? "正在分析并整理…" : (importError ? "重试分析并下一步" : "分析并下一步")));
    }
    if (importBusy || autoSaving || autoAdding) {
      const phase = importerState.phase;
      if (autoAdding) setImportStatus("正在加入书架…");
      else if (autoSaving || phase === "saving" || phase === "saved") setImportStatus("转换完成，正在自动保存…");
      else if (phase === "working") setImportStatus("正在检查并整理数据…");
      else setImportStatus("正在分析并转换…");
      if (importStatus && !importError) importStatus.className = "status";
    } else if (importError) {
      setImportStatus(importError, "error");
    } else {
      setImportStatus(selectedImportFiles.length ? `已选择 ${selectedImportFiles.length} 个文件，点「分析并下一步」` : "还没有选择文件", selectedImportFiles.length ? "ok" : "");
    }
    renderImportFileList();
    return;
  }
  function resetImportAttempt() {
    clearTimeout(importWatchdog);
    importBusy = false; autoSaving = false; autoAdding = false; importError = "";
    importedBundle = null; added = false;
    importerState = { phase: "idle", saved: false, degraded: false, error: "" };
    updateStepGates();
  }
  function acceptImportFiles(list) {
    if (importBusy || autoSaving || autoAdding) { toast("正在处理当前文件，请稍候", "error"); return; }
    const files = Array.from(list || []).filter(Boolean);
    if (!files.length) return;
    selectedImportFiles = files.slice(0, 16);
    resetImportAttempt();
    updateSimpleImportUI();
  }
  importFileInput?.addEventListener("change", () => { acceptImportFiles(importFileInput.files); });
  ["dragenter", "dragover"].forEach((type) => importDrop?.addEventListener(type, (event) => { event.preventDefault(); importDrop.classList.add("is-dragover"); }));
  ["dragleave", "drop"].forEach((type) => importDrop?.addEventListener(type, (event) => { event.preventDefault(); importDrop.classList.remove("is-dragover"); }));
  importDrop?.addEventListener("drop", (event) => { acceptImportFiles(event.dataTransfer?.files); });
  function waitForImporter() {
    return new Promise((resolve, reject) => {
      const started = Date.now();
      const tick = () => {
        const win = $("#importerFrame")?.contentWindow;
        const doc = win?.document;
        const input = doc?.querySelector("#files");
        const start = doc?.querySelector("#startAnalyze");
        if (win && doc && input && start && doc.readyState !== "loading") { resolve({ win, doc, input, start }); return; }
        if (Date.now() - started > 15000) { reject(new Error("导入台加载超时，请返回上一步再试")); return; }
        window.setTimeout(tick, 160);
      };
      tick();
    });
  }
  async function analyzeAndNext() {
    if (importBusy || autoSaving || autoAdding) return;
    if (importedBundle && importerState.saved) { void addBundleToShelfAndNext(); return; }
    if (!selectedImportFiles.length) { toast("先选择要导入的文件", "error"); return; }
    clearTimeout(importWatchdog);
    importBusy = true; autoSaving = false; importError = ""; importedBundle = null; added = false;
    importerState = { phase: "analyzing", saved: false, degraded: false, error: "" };
    updateStepGates(); updateSimpleImportUI();
    importWatchdog = window.setTimeout(() => { if (importBusy && !autoSaving && !autoAdding) { importBusy = false; importError = "分析超时，请重试"; updateSimpleImportUI(); } }, 300000);
    try {
      ensureImporterFrame();
      const { win, doc, input, start } = await waitForImporter();
      const dt = new win.DataTransfer();
      for (const file of selectedImportFiles) {
        let payload;
        try { payload = await file.arrayBuffer(); } catch (_) { payload = file; }
        dt.items.add(new win.File([payload], file.name, { type: file.type || "application/octet-stream", lastModified: file.lastModified || Date.now() }));
      }
      input.files = dt.files;
      input.dispatchEvent(new win.Event("change", { bubbles: true }));
      const nameInput = doc.querySelector("#bundleName");
      if (nameInput && !nameInput.value.trim()) {
        nameInput.value = selectedImportFiles[0].name.replace(/\.[^.]+$/, "").slice(0, 30) || "我的书库";
        nameInput.dispatchEvent(new win.Event("input", { bubbles: true }));
      }
      // 等导入台真正把文件读完（计数到位）再点开始分析，避免异步分类还没结束就点击。
      const wantCount = selectedImportFiles.length;
      const waitStart = Date.now();
      let filesReady = false;
      while (Date.now() - waitStart < 20000) {
        const countText = String(doc.querySelector("#countLabel")?.textContent || "");
        const feedback = String(doc.querySelector("#fileFeedback")?.textContent || "");
        const counted = Number((countText.match(/(\d+)\s*个文件/) || [])[1] || 0);
        if (counted >= wantCount || feedback.includes(`已添加 ${wantCount} 个文件`)) { filesReady = true; break; }
        await new Promise((resolve) => window.setTimeout(resolve, 120));
      }
      if (!filesReady) throw new Error("文件没有读入，请重试或换一个文件");
      start.click();
    } catch (error) {
      clearTimeout(importWatchdog);
      importBusy = false; autoSaving = false;
      importError = "分析失败：" + (error?.message || error);
      updateSimpleImportUI();
    }
  }
  analyzeBtn?.addEventListener("click", () => { void analyzeAndNext(); });
  async function loadLibraries() {
    try {
      const data = await api("/api/libraries");
      libraries = Array.isArray(data.libraries) ? data.libraries : [];
      if (selectedLibraryId && !libraries.some((item) => item.id === selectedLibraryId)) selectedLibraryId = "";
    } catch (_) { libraries = []; }
  }
  async function activateSelected() {
    if (!selectedLibraryId) return;
    try { await api(`/api/libraries/${encodeURIComponent(selectedLibraryId)}/activate`, { method: "POST" }); } catch (_) {}
  }
  async function addBundleToShelfAndNext() {
    if (!importedBundle || autoAdding) return;
    autoAdding = true; importError = ""; updateSimpleImportUI();
    try {
      await loadLibraries();
      let shelf = libraries.find((library) => (library.bundles || []).includes(importedBundle.id))
        || libraries.find((library) => library.id === selectedLibraryId)
        || libraries[0] || null;
      if (!shelf) {
        const name = `${importedBundle.name || "我的书库"} 书架`;
        const result = await api("/api/libraries", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name }) });
        await loadLibraries();
        shelf = libraries.find((library) => library.id === (result.library?.id || result.id)) || libraries.find((library) => library.name === name) || libraries[libraries.length - 1] || null;
      }
      if (!shelf) throw new Error("无法创建书架");
      selectedLibraryId = shelf.id;
      if (!(shelf.bundles || []).includes(importedBundle.id)) {
        await api(`/api/libraries/${encodeURIComponent(shelf.id)}/add`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ bundleId: importedBundle.id }) });
      }
      await activateSelected();
      clearTimeout(importWatchdog);
      added = true; autoAdding = false; autoSaving = false; importBusy = false; importError = "";
      updateStepGates();
      updateSimpleImportUI();
      toast("导入完成，已加入书架", "ok");
      goStep(3);
    } catch (error) {
      autoAdding = false; autoSaving = false; importBusy = false;
      importError = "加入书架失败：" + (error?.message || error);
      updateSimpleImportUI();
    }
  }
  function onMessage(event) {
    if (event.origin !== location.origin) return;
    const data = event.data || {};
    if (data.type === "vmodel:import-state") {
      const phase = String(data.phase || "idle");
      if (phase !== "idle") { try { closeCoach(); } catch (_) {} }
      importerState = { phase, saved: data.saved === true, degraded: data.degraded === true, error: String(data.error || "") };
      if (phase === "idle") {
        if (!importBusy && !autoSaving && !autoAdding) { importedBundle = null; added = false; importError = ""; updateStepGates(); }
      } else if (phase === "analyzing" || phase === "working") {
        importBusy = true; autoSaving = false; importError = "";
      } else if (phase === "ready") {
        if (importerState.error) {
          clearTimeout(importWatchdog);
          importBusy = false; autoSaving = false; importError = importerState.error;
        } else if (!autoSaving && !autoAdding && !importerState.saved) {
          autoSaving = true;
          const frame = $("#importerFrame");
          frame?.contentWindow?.postMessage({ type: "vmodel:save-bundle" }, location.origin);
        }
      } else if (phase === "saving" || phase === "saved") {
        autoSaving = true;
      } else if (phase === "error") {
        clearTimeout(importWatchdog);
        importBusy = false; autoSaving = false; importError = importerState.error || "转换失败，请重试";
      }
      updateSimpleImportUI();
      return;
    }
    if (data.type === "vmodel:bundle-published") {
      clearTimeout(importWatchdog);
      importedBundle = data.bundle || null;
      importerState = { ...importerState, saved: true, phase: "saved", degraded: false, error: "" };
      added = false;
      autoSaving = false; importBusy = false;
      updateSimpleImportUI();
      updateStepGates();
      void addBundleToShelfAndNext();
    }
  }
  window.addEventListener("message", onMessage);
  updateSimpleImportUI();

  // 第 3 步：可选素材（嵌入式精简面板）
  async function ensureAssetStep() {
    if (assetMounted) return;
    assetMounted = true;
    const host = $("#setupAssetsHost");
    if (!host) return;
    assetController = await mountAssetMatcher(host, { embedded: true, onDone: () => goStep(4), onBack: () => goStep(2) });
  }

  // 第 4 步：完成 / 返回
  async function renderFinishStep() {
    const body = $("#setupFinishBody");
    if (!body) return;
    body.innerHTML = `<div class="finish-panel"><span class="eyebrow">STEP 04 / FINISH</span><h2>正在整理导入结果…</h2></div>`;
    try {
      const [boot, packData, provider] = await Promise.all([
        api("/api/strict/bootstrap"),
        api("/api/asset-packs").catch(() => ({ packs: [] })),
        getProviders()
      ]);
      const packs = Array.isArray(packData.packs) ? packData.packs : [];
      const baseIds = new Set(packs.filter((pack) => pack.isBase).map((pack) => pack.id));
      const custom = packs.filter((pack) => !baseIds.has(pack.id));
      const charPacks = custom.filter((pack) => pack.category === "character");
      const charCount = charPacks.reduce((sum, pack) => sum + (Number(pack.characterCount) || 0), 0);
      const otherPacks = custom.filter((pack) => pack.category !== "character");
      const library = boot.library || {};
      const bundle = boot.bundle || {};
      const modelText = providerSummary(provider).configured ? providerSummary(provider).text : "未配置";
      body.innerHTML = `<div class="finish-panel">
        <div class="finish-main">
          <span class="eyebrow">STEP 04 / FINISH</span>
          <h2>剧本已就绪</h2>
          <p>模型、剧本和素材都准备好了。下一步返回标题，点「生成开局场景」开始。</p>
          <div class="finish-facts">
            <div><span>当前书架</span><b>${esc(library.name || "—")}</b></div>
            <div><span>当前剧本</span><b>${esc(bundle.name || "—")}</b></div>
            <div><span>设定条目 / 关系</span><b>${esc(bundle.entities ?? "—")} / ${esc(bundle.relations ?? "—")}</b></div>
            <div><span>模型</span><b>${esc(modelText)}</b></div>
            <div><span>人物图片</span><b>${charCount ? `${esc(charCount)} 人（${esc(charPacks.length)} 包）` : "未导入（可选）"}</b></div>
            <div><span>场景 / 物品图片</span><b>${otherPacks.length ? `${esc(otherPacks.length)} 个自定义包` : "默认基础包"}</b></div>
          </div>
          <div class="finish-actions">
            <button type="button" class="btn primary" id="finishDone">完成并返回标题</button>
            <button type="button" class="btn" id="finishWorldbook">查看世界书条目</button>
            <button type="button" class="btn" id="finishAssets">返回素材匹配</button>
          </div>
          <p class="finish-note">返回标题后点「生成开局场景」，选角色、写一句开场即可；进入游戏后每次行动会自动存档。游戏里的「高级规则」不熟悉先别动。</p>
        </div>
      </div>`;
      $("#finishDone")?.addEventListener("click", () => { location.hash = "#/"; });
      $("#finishAssets")?.addEventListener("click", () => goStep(3));
      $("#finishWorldbook")?.addEventListener("click", () => openWorldbookModal(boot));
    } catch (error) {
      body.innerHTML = `<div class="finish-panel"><span class="eyebrow">STEP 04 / FINISH</span><h2>整理失败</h2><p>${esc(error.message || error)}</p><div class="finish-actions"><button type="button" class="btn primary" id="finishRetry">重试</button><button type="button" class="btn" id="finishDone">完成并返回标题</button></div></div>`;
      $("#finishRetry")?.addEventListener("click", () => { void renderFinishStep(); });
      $("#finishDone")?.addEventListener("click", () => { location.hash = "#/"; });
    }
  }

  function openWorldbookModal(boot) {
    const entries = [];
    for (const book of boot?.worldbooks || []) {
      for (const entry of book.entries || []) {
        if (entry?.title || entry?.content) entries.push({ book: book.name || book.title || "", title: entry.title || entry.name || "条目", content: String(entry.content || "") });
      }
    }
    const bodyHtml = entries.length
      ? `<div class="worldbook-list">${entries.map((entry) => `<article class="worldbook-entry"><header><b>${esc(entry.title)}</b><span>${esc(entry.book || "世界书")}</span></header><p>${esc(entry.content.slice(0, 900))}</p></article>`).join("")}</div>`
      : `<p class="asset-empty">当前书库没有世界书条目。</p>`;
    openModal({ eyebrow: "WORLDBOOK / 世界书", title: "世界书条目", desc: `共 ${entries.length} 条；这里只作查看，不影响流程。`, body: bodyHtml });
  }

  const GUIDE_SETUP_KEY = "coal-e-mobile-guide-setup-v1";
  const GUIDE_SETUP2_KEY = "coal-e-mobile-guide-setup2-v2";
  function maybeStartSetupCoach() {
    let seen = false;
    try { seen = localStorage.getItem(GUIDE_SETUP_KEY) === "1"; } catch (_) {}
    if (seen || document.querySelector(".coach-layer") || document.querySelector(".modal")) return;
    if (!document.querySelector("#setupNext1")) return;
    try { localStorage.setItem(GUIDE_SETUP_KEY, "1"); } catch (_) {}
    const steps = [];
    if (!providerConfigured) {
      steps.push({ target: "#setupProvider [data-pv-key]", kicker: "第 1 步 · 填 Key", title: "只填 API Key 就行", text: "只填 ④ 接口密钥就能用；推荐在 ① 提供商 选 DeepSeek，地址和模型会自动带出。Key 只保存在本机，没有就点「去 DeepSeek 获取」。", placement: "below" });
      steps.push({ target: "#setupProvider [data-pv-save]", kicker: "保存", title: "保存并启用", text: "填完先点这里「保存并启用」；想确认连通，再点旁边「测试连接」，出错会用中文说明原因。", placement: "above" });
    }
    steps.push({ target: "#setupNext1", kicker: providerConfigured ? "下一步 · 导入" : "第 2 步 · 导入", title: "去导入你的剧本", text: "模型保存后点这里：选世界书/人物卡文件 → 点「分析并下一步」→ 自动转换并加入书架（约 1–3 分钟，图片可跳过）。", placement: "above" });
    startCoach(steps, { kicker: "导入剧本 · 视觉引导" });
  }
  function maybeStartSetupImportCoach() {
    let seen = false;
    try { seen = localStorage.getItem(GUIDE_SETUP2_KEY) === "1"; } catch (_) {}
    if (seen || document.querySelector(".coach-layer") || document.querySelector(".modal")) return;
    window.setTimeout(() => {
      const wrap = document.querySelector("#setupImportSimple");
      const panel = wrap?.closest("[data-setup-panel]");
      if (!wrap || !panel || panel.hidden || document.querySelector(".coach-layer") || document.querySelector(".modal")) return;
      try { localStorage.setItem(GUIDE_SETUP2_KEY, "1"); } catch (_) {}
      startCoach([{ target: "#setupImportDrop", kicker: "第 2 步 · 导入文件", title: "选文件，再点「分析并下一步」", text: "点这里选择世界书/人物卡（JSON / PNG / ZIP，可多选），然后点下方「分析并下一步」。转换、保存、加入书架会自动完成，不用看其他选项。", placement: "above", doneLabel: "知道了" }], { kicker: "导入剧本 · 视觉引导" });
    }, 750);
  }

  cleanup = () => {
    try { closeCoach(); } catch (_) {}
    window.removeEventListener("message", onMessage);
    try { providerPanel?.dispose?.(); } catch (_) {}
    try { assetController?.dispose?.(); } catch (_) {}
  };
  goStep(1);
  window.setTimeout(maybeStartSetupCoach, 650);
}

/* ============================================================
   资源与存档（G3 + G8）：书架 / 书库 / 存档 / 审核历史
   ============================================================ */
async function mountManageRoute() {
  const mod = await import("/manage.js");
  const controller = await mod.mountManage(app, {});
  cleanup = () => { try { controller?.dispose?.(); } catch (_) {} };
}

/* ============================================================
   素材匹配（M2）：独立页面；从标题 / 前置处理第 4 步进入
   ============================================================ */
async function mountAssets() {
  const controller = await mountAssetMatcher(app, { onBack: () => { location.hash = "#/"; } });
  cleanup = () => { try { controller?.dispose?.(); } catch (_) {} };
}

/* ============================================================
   游戏 HUD（M3）：独立横屏游戏界面
   ============================================================ */
async function mountGame() {
  const controller = await mountGameScreen(app);
  cleanup = () => { try { controller?.dispose?.(); } catch (_) {} };
}

/* ============================================================
   壳层视口 / 滚动锁（所有路由）
   iOS PWA 冷启动、切出重进、旋转、从游戏返回标题时，可能残留旧 scrollY 或旧视觉视口高度，
   表现为整页向上偏移。壳层固定定位 + --app-vh + 每次路由/回前台重置滚动，避免整页被顶上去。
   ============================================================ */
function shellEditableFocused() {
  try {
    const el = document.activeElement;
    if (!el || el === document.body || el === document.documentElement) return false;
    const tag = String(el.tagName || "").toUpperCase();
    return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || el.isContentEditable === true;
  } catch (_) { return false; }
}

function resetDocumentScroll() {
  try {
    if (window.scrollY || window.scrollX || document.documentElement.scrollTop || (document.body && document.body.scrollTop)) {
      window.scrollTo(0, 0);
      document.documentElement.scrollTop = 0;
      if (document.body) document.body.scrollTop = 0;
    }
  } catch (_) {}
}

function iosLandscapeScreenHeight() {
  // iPhone 横屏 Safari：动态工具栏会把 innerHeight/visualViewport 压小（如 440 屏只剩 395），
  // 未输入时用屏幕高度补齐，避免标题/阅读器整体上移、底部留白。iPad/桌面不套用。
  try {
    const ua = navigator.userAgent || "";
    const iphone = /iPhone|iPod/.test(ua) || (/Macintosh/.test(ua) && (navigator.maxTouchPoints || 0) > 1);
    if (!iphone) return 0;
    const land = window.matchMedia?.("(orientation: landscape)")?.matches === true || window.innerWidth > window.innerHeight;
    if (!land) return 0;
    const screenH = Math.round((window.screen && window.screen.height) || 0);
    return screenH > 0 && screenH <= 700 ? screenH : 0;
  } catch (_) { return 0; }
}

function shellViewportState() {
  try {
    const vv = window.visualViewport;
    const innerHeight = Math.round(window.innerHeight || document.documentElement.clientHeight || 0);
    const vvHeight = Math.round((vv && vv.height) || 0);
    const focused = shellEditableFocused();
    const screenH = iosLandscapeScreenHeight();
    const state = resolveViewport({ focused, vvHeight, innerHeight, screenHeight: screenH, iphoneLandscape: screenH > 0 });
    return { ...state, offsetTop: Math.max(0, Math.round((vv && vv.offsetTop) || 0)) };
  } catch (_) { return { height: 0, keyboardOpen: false, offsetTop: 0 }; }
}

function shellVisibleHeight() {
  return shellViewportState().height;
}

function syncShellViewport() {
  try {
    const state = shellViewportState();
    const height = state.height;
    if (height > 0) document.documentElement.style.setProperty("--app-vh", height + "px");
    // 只有软键盘真的打开时才跟随 visualViewport.offsetTop；工具栏/重新进入后的 374px 陈旧高度不算键盘，回退整屏并归零。
    const kbTop = state.keyboardOpen ? state.offsetTop : 0;
    document.documentElement.style.setProperty("--kb-top", kbTop + "px");
    try { document.body.classList.toggle("kb-open", state.keyboardOpen); } catch (_) {}
    if (!state.keyboardOpen) {
      resetDocumentScroll();
      const vv = window.visualViewport;
      if (vv && (vv.offsetTop || 0) > 0) { try { window.scrollTo(0, 0); } catch (_) {} }
    }
  } catch (_) {}
}

function resumeShellViewport() {
  if (shellEditableFocused()) { try { document.activeElement.blur(); } catch (_) {} }
  resetDocumentScroll();
  syncShellViewport();
  for (const delay of [90, 300, 750, 1500]) {
    window.setTimeout(() => {
      if (shellEditableFocused()) return;
      resetDocumentScroll();
      syncShellViewport();
    }, delay);
  }
}

function onShellFocusOut() {
  for (const delay of [80, 260, 650]) {
    window.setTimeout(() => {
      if (shellEditableFocused()) return;
      resetDocumentScroll();
      syncShellViewport();
    }, delay);
  }
}

// 输入框聚焦（尤其是 iOS 软键盘弹出/下拉时）：重算可视高度，并把焦点控件滚到可视区域中间。
// 键盘被手势下拉、但焦点仍留在输入框时，iOS 可能不派发 focusout / visualViewport resize；
// 因此额外用 400ms 看门狗对非游戏壳层做视口自愈，避免 --app-vh 停在键盘高度导致内容/输入框消失。
function onShellFocusIn(event) {
  const el = event.target;
  if (!(el instanceof HTMLElement)) return;
  const tag = String(el.tagName || "").toUpperCase();
  if (!(tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || el.isContentEditable)) return;
  if (document.body.dataset.route === "game") return;
  syncShellViewport();
  for (const delay of [120, 320, 700, 1100]) {
    window.setTimeout(() => {
      if (document.body.dataset.route === "game") return;
      syncShellViewport();
      if (!document.contains(el)) return;
      try { el.scrollIntoView({ block: "center", inline: "nearest" }); } catch (_) {}
    }, delay);
  }
}

// 软键盘弹出导致可视区变小时，把焦点控件重新滚进可视区（避免输入框被键盘/系统条挡住）。
function revealFocusedShellControl() {
  if (document.body.dataset.route === "game") return;
  if (!shellEditableFocused()) return;
  const el = document.activeElement;
  if (!(el instanceof HTMLElement)) return;
  for (const delay of [80, 260]) {
    window.setTimeout(() => {
      if (document.body.dataset.route === "game" || !shellEditableFocused()) return;
      syncShellViewport();
      if (!document.contains(el)) return;
      try { el.scrollIntoView({ block: "center", inline: "nearest" }); } catch (_) {}
    }, delay);
  }
}

let shellViewportWatchdog = 0;
function startShellViewportWatchdog() {
  if (shellViewportWatchdog) return;
  shellViewportWatchdog = window.setInterval(() => {
    try {
      if (document.visibilityState !== "visible") return;
      if (document.body.dataset.route === "game") return;
      if (!shellEditableFocused()) resetDocumentScroll();
      syncShellViewport();
    } catch (_) {}
  }, 400);
}

/* ============================================================
   路由
   ============================================================ */
async function render() {
  const seq = ++renderSeq;
  if (typeof cleanup === "function") { try { cleanup(); } catch (_) {} }
  cleanup = null;
  try { if (shellEditableFocused()) document.activeElement.blur(); } catch (_) {}
  resetDocumentScroll();
  syncShellViewport();
  const route = routeName();
  const prevRoute = document.body.dataset.route || "";
  document.body.dataset.route = route || "title";
  try { playForRoute(route || "title"); } catch (_) {}
  if (!location.hash) history.replaceState(null, "", "#/");
  try { await refreshTopbar(route); } catch (_) {}
  if (seq !== renderSeq) return;
  try {
    if (route === "settings") await mountSettings();
    else if (route === "manage") await mountManageRoute();
    else if (route === "setup") await mountSetup();
    else if (route === "assets") await mountAssets();
    else if (route === "perform") cleanup = (await mountPerform(app)) || null;
    else if (route === "game") await mountGame();
    else await mountTitle();
  } catch (error) {
    if (seq === renderSeq) showError(error);
  }
  if (seq === renderSeq) {
    resetDocumentScroll();
    syncShellViewport();
    // 功能过渡：路由变化/首次挂载时播放协议条，并让内容区做方向性进入（只做 transform/opacity）。
    try {
      const nextRoute = route || "title";
      const direction = routeMotionDirection(prevRoute, nextRoute);
      document.body.dataset.motionDir = direction;
      const routeChanged = Boolean(prevRoute && prevRoute !== nextRoute);
      if (routeChanged || !prevRoute) {
        playRouteFx({ from: prevRoute || "title", to: nextRoute });
        const entering = document.querySelector(".game-view, .view");
        if (entering) {
          entering.classList.add("is-route-enter");
          window.setTimeout(() => { try { entering.classList.remove("is-route-enter"); } catch (_) {} }, 620);
        }
      }
    } catch (_) {}
    // 路由切换/首次挂载后 iOS 仍可能异步改写 scroll 或视口，补几次校正。
    for (const delay of [80, 320, 900]) {
      window.setTimeout(() => {
        if (seq !== renderSeq) return;
        if (!shellEditableFocused()) resetDocumentScroll();
        syncShellViewport();
      }, delay);
    }
  }
}

window.addEventListener("hashchange", () => { render(); });
window.addEventListener("resize", syncShellViewport);
window.addEventListener("orientationchange", () => {
  resetDocumentScroll();
  syncShellViewport();
  for (const delay of [120, 360, 800]) window.setTimeout(() => { syncShellViewport(); if (!shellEditableFocused()) resetDocumentScroll(); }, delay);
});
window.visualViewport?.addEventListener("resize", syncShellViewport);
window.visualViewport?.addEventListener("resize", revealFocusedShellControl);
window.addEventListener("resize", revealFocusedShellControl);
window.visualViewport?.addEventListener("scroll", () => { if (!shellEditableFocused()) resetDocumentScroll(); syncShellViewport(); });
window.addEventListener("scroll", () => { if (!shellEditableFocused()) resetDocumentScroll(); }, { passive: true });
window.addEventListener("pageshow", resumeShellViewport);
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") resumeShellViewport(); });
document.addEventListener("focusin", onShellFocusIn);
document.addEventListener("focusout", onShellFocusOut);
startShellViewportWatchdog();
window.addEventListener("focus", () => {
    try { window.__mobileCheckForUpdate?.(); } catch (_) {}
    // 重新进入/切回前台：清掉可能残留的焦点与滚动；若 focus 仍被保留，视口判定也会按“非键盘”回退整屏。
    if (document.body.dataset.route === "game") return;
    resetDocumentScroll();
    syncShellViewport();
    for (const delay of [120, 360, 900]) window.setTimeout(() => {
      if (document.body.dataset.route === "game") return;
      if (!shellEditableFocused()) resetDocumentScroll();
      syncShellViewport();
    }, delay);
  });
syncShellViewport();
render();
