// When hosted inside the setup wizard iframe, let the page flow naturally and scroll
// instead of locking to 100dvh / squeezing the setup card.
if (window.self !== window.top) document.body.classList.add("is-embedded");

const $ = (id) => document.getElementById(id);
const esc = (value) => String(value ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

// 面向用户的标签全部中文；数据里的英文枚举在此统一映射（不把 kind/category/mode 等原样抛给用户）。
const KIND_LABELS = {
  character: "人物", location: "地点", item: "物品", faction: "势力", lore: "设定", event: "事件", world: "世界",
  ability: "能力", weapon: "武器", organization: "组织", concept: "概念", rule: "规则", npc: "人物", relation: "关系"
};
const RELATION_CATEGORY_LABELS = {
  kinship: "亲属", emotional: "情感", social: "社交", conflict: "冲突", transactional: "交易", acquaintance: "熟人",
  organization: "组织", spatial: "空间", other: "其他"
};
const PROVIDER_LABELS = { "st-worldbook": "世界书", "st-character-card": "人物卡", bundle: "书库合并" };
const SOURCE_FORMAT_LABELS = { "st-worldbook": "世界书", "st-character-card": "人物卡", chara_card_v2: "角色卡 v2", chara_card_v3: "角色卡 v3" };
const STAT_TYPE_LABELS = { number: "数值", percent: "百分比", enum: "枚举", rank: "等级", text: "文本", boolean: "布尔", resource: "资源", custom: "自定义" };
const FILE_TYPE_LABELS = { worldbook: "世界书", card: "人物卡", zip: "压缩包" };
const ACTIVATION_MODE_LABELS = { always: "常驻", keyword: "关键词", vector: "向量", manual: "手动" };
const SCOPE_LABELS = { global: "全局", character: "角色", scene: "场景" };
const LOGIC_LABELS = { primary: "主关键词", and_any: "主关键词 + 任一辅助", and_all: "全部关键词", not_any: "排除任一", not_all: "排除全部" };
const POSITION_LABELS = { before_char: "角色前", after_char: "角色后", at_depth: "指定深度", system: "系统", user: "用户", assistant: "助手" };
const ADJUSTMENT_OP_LABELS = {
  add_relation: "添加关系", link_relation: "关联关系", remove_relation: "移除关系", fill_state: "补全状态",
  fill_value: "补全字段", fill_stat: "补全属性", merge_entities: "合并实体", merge_stats: "合并属性",
  rename_entity: "重命名实体", drop_entity: "移除实体", update_field: "更新字段", add_stat: "添加属性",
  remove_stat: "移除属性", normalize: "规范化", dedupe: "去重"
};
const TAB_LABELS = { entities: "实体", relations: "关系", rules: "规则", worldbooks: "世界书", constraints: "约束", adjustments: "调整" };
const label = (map, value, fallback = "其他") => map[String(value ?? "").trim()] || fallback;
const kindLabel = (value) => label(KIND_LABELS, value, "其他");
const providerLabel = (value) => label(PROVIDER_LABELS, value, "未知来源");

let files = [];
let fileHashes = new Set();
let analysis = null;
let reviewed = new Set();
let reviewIndex = -1;
let entityIndex = -1;
let activeTab = "entities";
let selectedEntity = null;
let filterText = "";
let constraintsBusy = false;
let currentFlow = "setup";
let consistencyState = "idle";
let commitBusy = false;
let published = false;

// 向 setup 外层同步阶段，驱动底部“保存转换结果并进入下一步”按钮。
function notifyParent(phase, extra = {}) {
  if (window.self === window.top) return;
  window.parent?.postMessage({
    type: "vmodel:import-state",
    phase,
    saved: published,
    degraded: consistencyState === "failed",
    entities: analysis?.entities?.length || 0,
    relations: analysis?.relations?.length || 0,
    adjustments: analysis?.adjustments?.length || 0,
    ...extra
  }, "*");
}

async function post(url, body) {
  const response = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body)
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || data.ok === false) throw new Error(data.error || "HTTP " + response.status);
  return data;
}

function readText(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsText(file);
  });
}

function readDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

async function hashFile(file) {
  const buffer = await file.arrayBuffer();
  // crypto.subtle only exists in secure contexts. On phone LAN tests over plain HTTP
  // (http://192.168.x.x) it is undefined, which used to make every picked file fail
  // silently before it reached the list. Fall back to a fast FNV-1a digest for dedupe.
  try {
    if (globalThis.crypto?.subtle?.digest) {
      const digest = await globalThis.crypto.subtle.digest("SHA-256", buffer);
      return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
    }
  } catch (_) {}
  const bytes = new Uint8Array(buffer);
  let hash = 2166136261 >>> 0;
  const step = bytes.length > 4 * 1024 * 1024 ? 7 : 1;
  for (let index = 0; index < bytes.length; index += step) {
    hash ^= bytes[index];
    hash = Math.imul(hash, 16777619);
  }
  return "fnv1a-" + (hash >>> 0).toString(16).padStart(8, "0") + "-" + bytes.length;
}

async function classifyFile(file) {
  if (/\.zip$/i.test(file.name) || file.type === "application/zip") {
    return { type: "zip", fileName: file.name, buffer: await file.arrayBuffer() };
  }
  if (file.type === "image/png" || /\.png$/i.test(file.name)) {
    return { name: file.name.replace(/\.png$/i, ""), type: "card", image: await readDataUrl(file), fileName: file.name };
  }
  const text = (await readText(file)).replace(/^\uFEFF/, "");
  const data = JSON.parse(text);
  if (data && typeof data === "object" && data.entries) {
    return { name: file.name.replace(/\.json$/i, ""), type: "worldbook", data, fileName: file.name };
  }
  return { name: file.name.replace(/\.json$/i, ""), type: "card", data, fileName: file.name };
}

function renderFiles() {
  $("fileList").innerHTML = files.length
    ? files.map((file) => `<div class="file-row"><span>${esc(file.fileName)}</span><span>${esc(FILE_TYPE_LABELS[file.type] || file.type)}</span></div>`).join("")
    : `<div class="file-row"><span>选择 JSON 世界书、人物卡、PNG 或 ZIP</span><span>—</span></div>`;
  $("countLabel").textContent = files.length + " 个文件";
  const feedback = $("fileFeedback");
  if (feedback) {
    feedback.textContent = files.length ? `已添加 ${files.length} 个文件 · 可继续选择或开始分析` : "尚未添加文件";
    feedback.classList.toggle("has-files", files.length > 0);
  }
}

async function addFiles(list) {
  const beforeCount = files.length;
  const skipped = [];
  for (const file of list) {
    try {
      const hash = await hashFile(file);
      if (fileHashes.has(hash)) {
        skipped.push(file.name);
        continue;
      }
      fileHashes.add(hash);
      const entry = await classifyFile(file);
      entry.hash = hash;
      files.push(entry);
    } catch (error) {
      setSetupStatus("无法读取 " + file.name + "：" + error.message);
    }
  }
  const added = files.length - beforeCount;
  setSetupStatus(skipped.length
    ? `已添加 ${added} 个，跳过重复 ${skipped.length} 个。`
    : (added ? `已添加 ${added} 个文件。` : ""));
  renderFiles();
}

function setSetupStatus(text) {
  const node = $("setupStatus");
  if (!node) return;
  node.textContent = text || "";
  // Embedded setup hides non-error info (the file feedback already reports progress);
  // errors must stay visible at the top and may not push the action row off-screen.
  node.dataset.kind = /失败|无法|错误|至少|不能|只能|无效|过大|超时|异常|请先|缺少/.test(text || "") ? "error" : (text ? "info" : "");
}

function updateFlowNav() {
  const consistencyReady = isConsistencyReady();
  const available = {
    setup: true,
    convert: Boolean(analysis),
    review: Boolean(analysis) && consistencyReady,
    entity: Boolean(analysis) && selectedEntity !== null
  };
  document.querySelectorAll("#flowNav [data-flow]").forEach((button) => {
    const flow = button.dataset.flow;
    const active = flow === currentFlow;
    button.disabled = !available[flow] && !active;
    button.classList.toggle("on", active);
    button.setAttribute("aria-current", active ? "page" : "false");
    if (flow === "review") {
      button.title = consistencyReady ? "" : "数值自洽完成后才能继续";
    }
  });
  document.querySelectorAll("[data-flow-page]").forEach((page) => {
    page.hidden = page.dataset.flowPage !== currentFlow;
  });
}

function showFlow(flow) {
  if (!["setup", "convert", "review", "entity"].includes(flow)) return;
  if (flow !== "setup" && flow !== "convert" && !analysis) flow = "setup";
  if (flow === "review" && !isConsistencyReady()) flow = "convert";
  if (flow === "entity" && selectedEntity === null) flow = "convert";
  currentFlow = flow;
  const pageMode = flow === "setup" || flow === "review" || flow === "entity";
  document.body.classList.toggle("flow-page", pageMode);
  $("setup").hidden = flow !== "setup";
  $("reviewModal").hidden = flow !== "review";
  $("entityModal").hidden = flow !== "entity";
  updateFlowNav();
}

function openSetup() {
  setSetupStatus("");
  renderFiles();
  showFlow("setup");
}

function closeSetup() {
  showFlow(analysis ? "convert" : "setup");
}

function setStages(active = "review") {
  const order = ["ingest", "parse", "merge", "synthesize", "review", "publish"];
  const activeIndex = order.indexOf(active);
  document.querySelectorAll(".stage").forEach((stage, index) => {
    stage.classList.toggle("done", index < activeIndex);
    stage.classList.toggle("active", index === activeIndex);
    const dot = stage.querySelector(".dot");
    dot.textContent = index < activeIndex ? "✓" : String(index + 1).padStart(2, "0");
  });
}

function renderSource(result) {
  const source = result.bundle;
  const sources = result.sources || [];
  $("sourceList").innerHTML = `
    <div class="row"><span>书库</span><span>${esc(source.name)}</span></div>
    ${sources.map((item) => `<div class="row"><span>${esc(item.name)}</span><span>${item.type === "worldbook" ? "世界书" : "人物卡"} · ${item.entries} 条</span></div>`).join("")}
    <div class="row"><span>世界书</span><span>${result.counts.worldbooks}</span></div>
    <div class="row"><span>人物卡</span><span>${result.counts.cards}</span></div>
    <div class="row"><span>原始条目</span><span>${result.counts.drafts}</span></div>`;
  $("sourceCount").textContent = result.counts.drafts;
  $("sourceMetrics").innerHTML = [
    ["实体", result.counts.entities],
    ["关系", result.counts.relations],
    ["待处理问题", result.counts.issues],
    ["术语", Object.keys(result.glossary || {}).length]
  ].map(([key, value]) => `<div class="metric"><span>${esc(key)}</span><b>${value}</b></div>`).join("");
  $("leftIssues").textContent = result.adjustments?.length ? `${result.adjustments.length} 项自动调整。没有待办问题队列。` : "没有需要人工逐条处理的问题。";
}

function entityRows(items) {
  const rows = items.map(({ entity, index }) => `
    <div class="tr ${selectedEntity === index ? "on" : ""}" data-index="${index}">
      <span class="kind">${esc(kindLabel(entity.kind))}</span>
      <span class="name">${esc(entity.name)}</span>
      <span class="alias">${esc((entity.aliases || []).join(" · ") || "—")}</span>
      <span class="source">${entity.mergedCount || 1} 个来源</span>
      <span class="conf">${Math.round((entity.confidence || 0) * 100)}%</span>
    </div>`).join("");
  return `<div class="tr head"><span>类型</span><span>实体</span><span>别名</span><span>合并来源</span><span>置信度</span></div>${rows}`;
}

function relationRows(relations, entities) {
  const byId = new Map(entities.map((entity) => [entity.id, entity.name]));
  return relations.map((relation, index) => `
    <div class="relation-row">
      <div><b>${esc(byId.get(relation.from) || relation.from)}</b> <span>→</span> <b>${esc(byId.get(relation.to) || relation.to)}</b> <span>· ${esc(label(RELATION_CATEGORY_LABELS, relation.category, "关系"))} / ${esc(relation.label || relation.subtype)}</span> <span>· 信任 ${relation.trust || 0} / 好感 ${relation.affection || 0} / 依赖 ${relation.dependence || 0}</span></div>
      <button data-delete-relation="${index}">移除</button>
    </div>`).join("");
}

function openEntity(index) {
  const entity = analysis?.entities[index];
  if (!entity) return;
  entityIndex = index;
  $("entityTitle").textContent = entity.name;
  $("entityMeta").innerHTML = [
    `<span>${esc(kindLabel(entity.kind))}</span>`,
    `<span>${Math.round((entity.confidence || 0) * 100)}%</span>`,
    `<span>${entity.mergedCount || 1} 个来源</span>`,
    `<span>${esc(providerLabel(entity.source?.provider))}</span>`
  ].join("");
  const sources = (entity.mergedFrom || []).map((item) => `${providerLabel(item.source?.provider)} · ${item.source?.bookId || ""} #${item.source?.entryId || ""}`).join("\n") || "—";
  $("entityBody").innerHTML = `
    <p><b>别名</b>：${esc((entity.aliases || []).join(" · ") || "—")}</p>
    <p><b>触发词</b>：${esc((entity.triggers || []).join(" · ") || "—")}</p>
    <p><b>描述</b>：${esc(entity.description || "—")}</p>
    <p><b>来源</b></p><pre>${esc(sources)}</pre>
    <p><b>关系边</b>：${(analysis.relations || []).filter((edge) => edge.from === entity.id || edge.to === entity.id).length}</p>`;
  $("entityStatus").textContent = "";
  showFlow("entity");
}

function excludeEntity() {
  if (!analysis || entityIndex < 0) return;
  const excluded = analysis.entities[entityIndex];
  analysis.entities.splice(entityIndex, 1);
  analysis.relations = analysis.relations.filter((edge) => edge.from !== excluded.id && edge.to !== excluded.id);
  analysis.counts.entities = analysis.entities.length;
  analysis.counts.relations = analysis.relations.length;
  reviewed = new Set([...reviewed].filter((index) => index !== entityIndex).map((index) => index > entityIndex ? index - 1 : index));
  entityIndex = -1;
  selectedEntity = null;
  showFlow("convert");
  renderSource(analysis);
  renderRight();
  setTabs();
  renderTab();
  $("footerCounts").textContent = `${analysis.counts.drafts} 条目 · ${analysis.counts.entities} 实体 · ${analysis.counts.relations} 关系 · ${analysis.adjustments?.length || 0} 调整`;
}

function renderTab() {
  if (!analysis) return;
  if (activeTab === "entities") {
    const query = filterText.trim().toLowerCase();
    const items = analysis.entities
      .map((entity, index) => ({ entity, index }))
      .filter(({ entity }) => !query || entity.name.toLowerCase().includes(query) || (entity.aliases || []).join(" ").toLowerCase().includes(query));
    $("table").innerHTML = entityRows(items);
    $("table").querySelectorAll("[data-index]").forEach((row) => {
      row.addEventListener("click", () => {
        selectedEntity = Number(row.dataset.index);
        $("selectionLabel").textContent = "已选择：" + analysis.entities[selectedEntity].name;
        openEntity(selectedEntity);
      });
    });
    $("filterLabel").textContent = items.length + " / " + analysis.entities.length + " 项";
    return;
  }
  if (activeTab === "relations") {
    $("table").innerHTML = relationRows(analysis.relations, analysis.entities) || `<div class="issue-row">没有解析出关系。</div>`;
    $("table").querySelectorAll("[data-delete-relation]").forEach((button) => {
      button.addEventListener("click", () => {
        analysis.relations.splice(Number(button.dataset.deleteRelation), 1);
        analysis.counts.relations = analysis.relations.length;
        setTabs();
        renderTab();
      });
    });
    return;
  }
  if (activeTab === "rules") {
    const stats = analysis.rulePack.stats || [];
    const rules = analysis.rulePack.rules || [];
    const unresolved = analysis.rulePack.unresolvedRules || [];
    const rows = [
      ...stats.map((stat, index) => `<div class="rule-row"><div><b>${esc(stat.label)}</b> <span>${esc(label(STAT_TYPE_LABELS, stat.type, "属性"))} · ${esc(stat.unit || "—")} · ${stat.min ?? "?"}..${stat.max ?? "?"}</span></div><button data-delete-stat="${index}">移除</button></div>`),
      ...rules.map((rule, index) => `<div class="rule-row"><div><b>规则</b> <span>若 ${esc(rule.condition)} 则 ${esc(rule.effect)}</span></div><button data-delete-rule="${index}">移除</button></div>`),
      ...unresolved.map((rule, index) => `<div class="rule-row"><div><b>未解析</b> <span>${esc(rule.text)}</span></div><button data-delete-unresolved="${index}">移除</button></div>`)
    ];
    $("table").innerHTML = rows.join("") || `<div class="issue-row">来源里没有可提取的规则。</div>`;
    $("table").querySelectorAll("[data-delete-stat]").forEach((button) => button.addEventListener("click", () => {
      analysis.rulePack.stats.splice(Number(button.dataset.deleteStat), 1);
      setTabs(); renderTab();
    }));
    $("table").querySelectorAll("[data-delete-rule]").forEach((button) => button.addEventListener("click", () => {
      analysis.rulePack.rules.splice(Number(button.dataset.deleteRule), 1);
      setTabs(); renderTab();
    }));
    $("table").querySelectorAll("[data-delete-unresolved]").forEach((button) => button.addEventListener("click", () => {
      analysis.rulePack.unresolvedRules.splice(Number(button.dataset.deleteUnresolved), 1);
      setTabs(); renderTab();
    }));
    return;
  }
  if (activeTab === "constraints") {
    renderConstraintsTab();
    return;
  }
  if (activeTab === "worldbooks") {
    const books = analysis.worldbooks || [];
    const rows = books.flatMap((book) => (book.entries || []).map((entry) => {
      const a = entry.activation || {};
      const keys = (a.keys || []).join(" / ") || "—";
      const secondary = (a.secondaryKeys || []).join(" / ");
      return `<div class="rule-row"><div><b>${esc(book.name)} · ${esc(entry.title)}</b><span>触发：${esc(label(ACTIVATION_MODE_LABELS, a.mode, "手动"))} · ${esc(label(SCOPE_LABELS, a.scope, "全局"))} · ${esc(label(LOGIC_LABELS, a.logic, "主关键词"))} · 关键词：${esc(keys)}${secondary ? " · 次要关键词：" + esc(secondary) : ""} · 扫描深度：${a.scanDepth ?? "继承"} · 插入：${esc(label(POSITION_LABELS, a.insertion?.position || "before_char", "角色前"))}/${a.insertion?.depth ?? 0}/${a.insertion?.order ?? 100}${a.probability != null ? " · 概率 " + a.probability : ""}</span></div></div>`;
    }));
    $("table").innerHTML = rows.length ? rows.join("") : `<div class="issue-row">没有世界书触发规则。</div>`;
    return;
  }

  if (activeTab === "adjustments") {
    const adjustments = analysis.adjustments || [];
    $("table").innerHTML = adjustments.map((item) => `<div class="issue-row"><b>${esc(label(ADJUSTMENT_OP_LABELS, item.op, "调整"))}</b> ${esc(item.reason || "")}${item.evidence?.length ? ` · ${esc(item.evidence.join(" / "))}` : ""}</div>`).join("") || `<div class="issue-row">AI 没有提出自动调整，保留原始结果。</div>`;
  }
}

function parseConstraintList(textValue) {
  const parsed = JSON.parse(String(textValue || "[]"));
  if (!Array.isArray(parsed)) throw new Error("必须是数组");
  return parsed;
}

async function loadConstraints() {
  if (!analysis || constraintsBusy) return;
  constraintsBusy = true;
  $("table").innerHTML = `<div class="constraint-empty">正在从世界书与角色资料中自动提取「必须 / 允许 / 禁止」…</div>`;
  $("footerStatus").textContent = "● 角色约束提取中…";
  try {
    const result = await post("/api/import/bundle/constraints", {
      entities: analysis.entities,
      worldbooks: analysis.worldbooks || []
    });
    analysis.constraints = result.characters && typeof result.characters === "object" ? result.characters : {};
    analysis.constraintsOriginal = JSON.parse(JSON.stringify(analysis.constraints));
    analysis.constraintsGeneratedBy = result.generatedBy || "ai";
    $("footerStatus").textContent = "● 角色约束已提取，可人工修正后保存";
  } catch (error) {
    analysis.constraints = analysis.constraints || {};
    analysis.constraintsGeneratedBy = "error";
    $("footerStatus").textContent = "● 约束提取不可用；保存时会回退为空";
  } finally {
    constraintsBusy = false;
    setTabs();
    renderTab();
  }
}

function constraintCard(entity, constraint, modified = false) {
  const value = constraint || { must: [], allow: [], deny: [], personaContext: "" };
  const field = (kind, label) => `<label class="constraint-field"><span>${label}</span><textarea data-constraint-id="${esc(entity.id)}" data-constraint-kind="${kind}" spellcheck="false">${esc(JSON.stringify(value[kind] || [], null, 2))}</textarea></label>`;
  return `<section class="constraint-card ${modified ? "modified" : ""}" data-constraint-card="${esc(entity.id)}">
    <div class="constraint-head"><b>${esc(entity.name)}</b><span>${esc(entity.role || kindLabel(entity.kind))} · ${esc(entity.id)}</span>${modified ? `<em class="constraint-modified">已修改</em>` : ""}</div>
    <div class="constraint-fields">${field("must", "必须")}${field("allow", "允许")}${field("deny", "禁止")}<label class="constraint-field constraint-context"><span>上下文参考</span><textarea data-persona-context="${esc(entity.id)}" spellcheck="false">${esc(value.personaContext || "")}</textarea></label></div>
  </section>`;
}

function renderConstraintsTab() {
  if (!analysis) return;
  const characters = (analysis.entities || []).filter((entity) => entity.kind === "character");
  if (constraintsBusy) return;
  if (!analysis.constraints) {
    $("table").innerHTML = `<div class="constraint-toolbar"><button id="extractConstraints">自动提取约束</button><span>从世界书和角色资料中提取「必须 / 允许 / 禁止」；没有明确依据则为空。</span></div><div class="constraint-empty">尚未提取。点击按钮开始，或直接保存让服务端自动提取。</div>`;
    $("table").querySelector("#extractConstraints")?.addEventListener("click", loadConstraints);
    return;
  }
  const changed = characters.filter((entity) => JSON.stringify(analysis.constraints[entity.id] || {}) !== JSON.stringify(analysis.constraintsOriginal?.[entity.id] || {}));
  const rows = characters.map((entity) => constraintCard(entity, analysis.constraints[entity.id], changed.some((item) => item.id === entity.id))).join("");
  $("table").innerHTML = `<div class="constraint-toolbar"><button id="extractConstraints">重新提取约束</button>${analysis.constraintsOriginal ? `<button id="resetConstraints">恢复自动提取</button>` : ""}<span>来源：${analysis.constraintsGeneratedBy === "ai" || !analysis.constraintsGeneratedBy ? "AI" : analysis.constraintsGeneratedBy === "error" ? "提取失败" : "本地规则"} · 已修改 ${changed.length} 个角色 · 可修改 JSON 后保存</span></div>${rows || `<div class="constraint-empty">没有角色实体。</div>`}`;
  $("table").querySelector("#extractConstraints")?.addEventListener("click", loadConstraints);
  $("table").querySelector("#resetConstraints")?.addEventListener("click", () => {
    if (!analysis.constraintsOriginal) return;
    analysis.constraints = JSON.parse(JSON.stringify(analysis.constraintsOriginal));
    $("footerStatus").textContent = "● 已恢复自动提取的角色约束";
    setTabs(); renderTab();
  });
  $("table").querySelectorAll("[data-persona-context]").forEach((textarea) => {
    textarea.addEventListener("change", () => {
      const id = textarea.dataset.personaContext;
      analysis.constraints[id] = analysis.constraints[id] || { must: [], allow: [], deny: [] };
      analysis.constraints[id].personaContext = textarea.value;
      $("footerStatus").textContent = "● 已更新上下文参考：" + id;
    });
  });
  $("table").querySelectorAll("[data-constraint-id]").forEach((textarea) => {
    textarea.addEventListener("change", () => {
      try {
        const parsed = parseConstraintList(textarea.value);
        const id = textarea.dataset.constraintId;
        const kind = textarea.dataset.constraintKind;
        analysis.constraints[id] = analysis.constraints[id] || { must: [], allow: [], deny: [] };
        analysis.constraints[id][kind] = parsed;
        textarea.classList.remove("invalid");
        $("footerStatus").textContent = "● 已更新角色约束：" + id + " / " + kind;
      } catch (error) {
        textarea.classList.add("invalid");
        $("footerStatus").textContent = "● 约束 JSON 无效：" + error.message;
      }
    });
  });
}

function glossaryGroups(glossary) {
  const normalize = (value) => String(value || "").toLowerCase().replace(/[\s_·\-—,，。.!！?？【】\[\]()（）]/g, "");
  const groups = new Map();
  for (const [key, value] of Object.entries(glossary || {})) {
    const name = String(value || key || "").trim();
    if (!name) continue;
    if (!groups.has(name)) groups.set(name, { name, aliases: [] });
    if (key && normalize(key) !== normalize(name) && !groups.get(name).aliases.includes(key)) {
      groups.get(name).aliases.push(key);
    }
  }
  return [...groups.values()].sort((a, b) => a.name.localeCompare(b.name, "zh-Hans-CN"));
}

function renderRight() {
  if (!analysis) return;
  $("ruleList").innerHTML = (analysis.rulePack.stats || []).map((stat) => `
    <div class="rule"><b>${esc(stat.label)}</b><span>${esc(label(STAT_TYPE_LABELS, stat.type, "属性"))} ${stat.min != null ? `0–${stat.max ?? "?"}` : ""}</span></div>`).join("") || `<div class="rule"><span>暂无附加属性</span></div>`;
  const glossary = analysis.glossary || {};
  const groups = glossaryGroups(glossary);
  const aliasCount = Object.keys(glossary).length;
  $("glossCount").textContent = `${groups.length} 组`;
  $("glossCount").title = `${groups.length} 组术语 · ${aliasCount} 个别名`;
  $("gloss").innerHTML = groups.map((group) => {
    const shown = group.aliases.slice(0, 2);
    const more = group.aliases.length > shown.length ? ` · +${group.aliases.length - shown.length}` : "";
    const aliases = group.aliases.length ? `<span>${esc(shown.join(" · "))}${esc(more)}</span>` : "";
    return `<div class="gloss-entry" title="${esc([group.name, ...group.aliases].join("\n"))}"><b>${esc(group.name)}</b>${aliases}</div>`;
  }).join("") || `<div class="gloss-entry empty">暂无术语</div>`;
}

function isConsistencyReady() {
  return consistencyState === "done" || consistencyState === "failed";
}

function renderConsistency(state, detail = {}) {
  const footer = $("footerStatus");
  const retry = $("consistencyRetry");
  const check = $("sourceCheck");
  const convertButton = document.querySelector('#flowNav [data-flow="convert"]');
  const entities = detail.entities ?? analysis?.entities?.length ?? 0;
  const relations = detail.relations ?? analysis?.relations?.length ?? 0;
  const adjustments = detail.adjustments ?? analysis?.adjustments?.length ?? 0;
  convertButton?.classList.toggle("is-consistent", state === "done");
  convertButton?.classList.toggle("is-degraded", state === "failed");
  if (check) check.hidden = state !== "done";
  if (retry) retry.hidden = state !== "failed";
  if (!footer) return;
  footer.dataset.state = state;
  if (state === "running") {
    footer.textContent = "◌ 数值自洽中…";
  } else if (state === "done") {
    footer.textContent = `✓ 数值自洽完成 · ${entities} 实体 / ${relations} 关系 / 调整 ${adjustments} 项`;
  } else if (state === "failed") {
    footer.textContent = "自洽不可用 · 可重试或降级保存";
  } else {
    footer.textContent = "等待来源";
  }
}

function setConsistencyState(state, detail = {}) {
  consistencyState = state;
  renderConsistency(state, detail);
  updateFlowNav();
  notifyParent(state === "running" ? "working" : (state === "done" || state === "failed" ? "ready" : "idle"), detail);
}

async function runConsistency() {
  if (!analysis) return;
  setConsistencyState("running");
  $("analyze").disabled = true;
  try {
    const result = await post("/api/import/bundle/consistency", {
      bundle: analysis.bundle,
      entities: analysis.entities,
      relations: analysis.relations,
      rulePack: analysis.rulePack,
      issues: analysis.issues
    });
    analysis.entities = result.entities || analysis.entities;
    analysis.relations = result.relations || analysis.relations;
    analysis.rulePack = result.rulePack || analysis.rulePack;
    analysis.adjustments = result.adjustments || [];
    analysis.rejected = result.rejected || [];
    analysis.constraints = null;
    analysis.constraintsGeneratedBy = "";
    analysis.counts.entities = analysis.entities.length;
    analysis.counts.relations = analysis.relations.length;
    reviewed = new Set();
    if (analysis.relations.length) {
      $("footerStatus").textContent = "◌ 关系数值解析中…";
      try {
        const dimensions = await post("/api/import/bundle/relations/dimensions", {
          entities: analysis.entities,
          relations: analysis.relations
        });
        analysis.relations = dimensions.relations || analysis.relations;
        analysis.relationsNeutral = dimensions.neutral || 0;
      } catch (error) {
        analysis.relationsNeutral = analysis.relations.length;
      }
    }
    renderSource(analysis);
    renderRight();
    setTabs();
    renderTab();
    $("footerCounts").textContent = `${analysis.counts.drafts} 条目 · ${analysis.counts.entities} 实体 · ${analysis.counts.relations} 关系 · ${analysis.adjustments?.length || 0} 调整`;
    setConsistencyState("done", {
      entities: analysis.entities.length,
      relations: analysis.relations.length,
      adjustments: analysis.adjustments?.length || 0
    });
  } catch (error) {
    setConsistencyState("failed");
  } finally {
    $("analyze").disabled = false;
    updateFlowNav();
  }
}

function renderAnalysis(result) {
  analysis = result;
  published = false;
  commitBusy = false;
  analysis.adjustments = result.adjustments || [];
  analysis.constraints = null;
  analysis.constraintsOriginal = null;
  analysis.constraintsGeneratedBy = "";
  analysis.rejected = result.rejected || [];
  selectedEntity = null;
  $("bundleLabel").textContent = result.bundle.name;
  $("countLabel").textContent = `${result.counts.worldbooks + result.counts.cards} 个来源 · ${result.counts.entities} 个实体`;
  $("footerCounts").textContent = `${result.counts.drafts} 条目 · ${result.counts.entities} 实体 · ${result.counts.relations} 关系 · ${result.adjustments?.length || 0} 调整`;
  $("centerTitle").textContent = "先收全，再统一转换";
  $("centerSub").textContent = `${result.bundle.name} · ${result.counts.drafts} 条目合并为 ${result.counts.entities} 个实体`;
  $("analyze").textContent = "重新分析";
  $("exportBundle").disabled = false;
  notifyParent("analyzing");
  setConsistencyState("running");
  renderSource(result);
  renderRight();
  setTabs();
  renderTab();
  setStages("review");
  showFlow("convert");
  updateFlowNav();
  setTimeout(runConsistency, 0);
}

function setTabs() {
  const counts = analysis ? {
    entities: analysis.entities.length,
    relations: analysis.relations.length,
    rules: (analysis.rulePack?.stats?.length || 0) + (analysis.rulePack?.rules?.length || 0) + (analysis.rulePack?.unresolvedRules?.length || 0),
    adjustments: analysis.adjustments?.length || 0,
    worldbooks: (analysis.worldbooks || []).reduce((sum, book) => sum + (book.entries?.length || 0), 0),
    constraints: analysis.constraints ? Object.keys(analysis.constraints).length : 0
  } : { entities: 0, relations: 0, rules: 0, adjustments: 0, worldbooks: 0, constraints: 0 };
  $("tabs").querySelectorAll("[data-tab]").forEach((button) => {
    const tab = button.dataset.tab;
    button.textContent = (TAB_LABELS[tab] || tab) + " " + (counts[tab] || 0);
    button.classList.toggle("on", tab === activeTab);
  });
}

function reset() {
  files = [];
  fileHashes = new Set();
  analysis = null;
  constraintsBusy = false;
  selectedEntity = null;
  activeTab = "entities";
  filterText = "";
  reviewed = new Set();
  reviewIndex = -1;
  entityIndex = -1;
  $("bundleLabel").textContent = "未选择书库";
  $("countLabel").textContent = "0 个文件";
  $("exportBundle").disabled = true;
  $("analyze").textContent = "分析书库";
  $("footerCounts").textContent = "—";
  $("sourceList").innerHTML = `<div class="empty">还没有文件</div>`;
  $("sourceMetrics").innerHTML = "";
  $("leftIssues").textContent = "选择世界书或人物卡，然后分析。";
  $("ruleList").innerHTML = "";
  $("gloss").innerHTML = "";
  $("table").innerHTML = "";
  $("selectionLabel").textContent = "未选择实体";
  consistencyState = "idle";
  published = false;
  commitBusy = false;
  renderConsistency("idle");
  setStages("ingest");
  openSetup();
  updateFlowNav();
  notifyParent("idle");
}

async function analyze() {
  if (!files.length) {
    setSetupStatus("至少选择一个文件。");
    return;
  }
  const name = $("bundleName").value.trim() || "未命名书库";
  const zipFiles = files.filter((file) => file.type === "zip");
  if (zipFiles.length > 1) {
    setSetupStatus("一次只能提交一个压缩包。");
    return;
  }
  if (zipFiles.length && files.length > 1) {
    setSetupStatus("压缩包不能和单个 JSON/PNG 混用。");
    return;
  }
  $("startAnalyze").disabled = true;
  $("analyze").disabled = true;
  published = false;
  notifyParent("analyzing");
  setSetupStatus("解析与合并中…");
  setStages("parse");
  try {
    let result;
    if (zipFiles.length) {
      const response = await fetch("/api/import/bundle/zip?name=" + encodeURIComponent(name), {
        method: "POST",
        headers: { "Content-Type": "application/zip" },
        body: zipFiles[0].buffer
      });
      result = await response.json().catch(() => ({}));
      if (!response.ok || result.ok === false) throw new Error(result.error || "HTTP " + response.status);
      if (result.zip?.duplicates?.length) {
        setSetupStatus("压缩包内跳过重复文件：" + result.zip.duplicates.map((item) => item.path).join(", "));
      }
    } else {
      const worldbooks = files.filter((file) => file.type === "worldbook").map(({ fileName, data }) => ({ name: fileName.replace(/\.json$/i, ""), data }));
      const cards = files.filter((file) => file.type === "card").map(({ fileName, data, image }) => ({
        name: fileName.replace(/\.(json|png)$/i, ""),
        ...(image ? { image } : { data })
      }));
      result = await post("/api/import/bundle/preview", { name, worldbooks, cards });
      if (result.duplicates?.length) {
        setSetupStatus("服务器跳过重复输入：" + result.duplicates.map((item) => item.name).join(", "));
      }
    }
    renderAnalysis(result);
  } catch (error) {
    setSetupStatus("失败：" + error.message);
    setStages("ingest");
  } finally {
    $("startAnalyze").disabled = false;
    $("analyze").disabled = false;
  }
}

function reportRows() {
  const stamp = analysis.bundle.stamp || {};
  const validation = (analysis.issues || []).filter((issue) => issue.kind === "missing_required" || issue.kind === "source_error");
  return [
    ["源格式", SOURCE_FORMAT_LABELS[stamp.sourceFormat] || stamp.sourceFormat || "未知"],
    ["转换器", stamp.converter?.id === "vmodel-st-importer" ? `世界书导入器 ${stamp.converter?.version || ""}`.trim() : `${stamp.converter?.id || "导入器"} ${stamp.converter?.version || ""}`.trim()],
    ["源哈希", stamp.sourceHash || "—"],
    ["目标结构", stamp.translation?.targetSchema || stamp.targetSchema ? "角色状态结构 v1" : "角色状态结构 v1"],
    ["翻译", stamp.translation?.status === "structural" ? "结构转换 · 未进行语言翻译" : (stamp.translation?.status || "未翻译")],
    ["条目 / 实体", `${analysis.counts.drafts} / ${analysis.counts.entities}`],
    ["关系", analysis.counts.relations],
    ["自动调整", analysis.adjustments?.length || 0],
    ["保留观察", analysis.rejected?.length || 0],
    ["校验错误", validation.length]
  ];
}

function renderReviewList() {
  $("reviewList").innerHTML = analysis.entities.map((entity, index) => `
    <div class="review-item ${reviewIndex === index ? "on" : ""}" data-review-index="${index}">
      <b>${esc(entity.name)}</b><span>${reviewed.has(index) ? "已查看" : esc(kindLabel(entity.kind))}</span>
    </div>`).join("");
  $("reviewList").querySelectorAll("[data-review-index]").forEach((item) => {
    item.addEventListener("click", () => {
      reviewIndex = Number(item.dataset.reviewIndex);
      renderReviewList();
      renderReviewDetail();
    });
  });
  $("reviewCount").textContent = `已查看 ${reviewed.size} / ${analysis.entities.length}`;
}

function renderReviewDetail() {
  const entity = analysis.entities[reviewIndex];
  if (!entity) {
    $("reviewDetail").innerHTML = `<div class="empty">选择一个实体</div>`;
    return;
  }
  const sources = (entity.mergedFrom || []).map((item) => `${providerLabel(item.source?.provider)} · ${item.source?.bookId || ""} #${item.source?.entryId || ""}`).join("\n") || "—";
  $("reviewDetail").innerHTML = `
    <h3>${esc(entity.name)}</h3>
    <div><span class="tag">${esc(kindLabel(entity.kind))}</span><span class="tag">${Math.round((entity.confidence || 0) * 100)}%</span><span class="tag">${entity.mergedCount || 1} 个来源</span></div>
    <p>别名：${esc((entity.aliases || []).join(" · ") || "—")}</p>
    <p>触发词：${esc((entity.triggers || []).slice(0, 12).join(" · ") || "—")}</p>
    <p>描述：${esc((entity.description || "").slice(0, 400) || "—")}</p>
    <p>来源：</p><pre>${esc(sources)}</pre>
    <button class="${reviewed.has(reviewIndex) ? "done" : ""}" id="markReviewed">${reviewed.has(reviewIndex) ? "已查看" : "标记已查看"}</button>`;
  $("markReviewed").addEventListener("click", () => {
    reviewed.add(reviewIndex);
    renderReviewList();
    renderReviewDetail();
  });
}

function openReview() {
  if (!analysis || !isConsistencyReady()) return;
  reviewIndex = analysis.entities.length ? 0 : -1;
  renderReviewList();
  renderReviewDetail();
  showFlow("review");
}

function closeReview() {
  showFlow("convert");
}

async function commitBundle() {
  if (!analysis || !isConsistencyReady() || commitBusy) return;
  commitBusy = true;
  $("footerStatus").textContent = "◌ 正在保存转换结果…";
  $("footerStatus").dataset.state = "running";
  notifyParent("saving");
  try {
    const result = await post("/api/import/bundle/commit", {
      bundle: analysis.bundle,
      entities: analysis.entities,
      relations: analysis.relations,
      rulePack: analysis.rulePack,
      glossary: analysis.glossary,
      worldbooks: analysis.worldbooks || [],
      characterCards: analysis.characterCards || [],
      adjustments: analysis.adjustments || [],
      ...(analysis.constraints ? { characterConstraints: analysis.constraints } : {}),
      ...(analysis.constraints ? (() => {
        const changedIds = Object.keys(analysis.constraints).filter((id) => JSON.stringify(analysis.constraints[id] || {}) !== JSON.stringify(analysis.constraintsOriginal?.[id] || {}));
        return changedIds.length ? {
          constraintReview: {
            changedCharacters: changedIds,
            original: Object.fromEntries(changedIds.map((id) => [id, analysis.constraintsOriginal?.[id] || null])),
            reviewed: Object.fromEntries(changedIds.map((id) => [id, analysis.constraints[id] || null]))
          }
        } : {};
      })() : {}),
      // 外层“保存转换结果并进入下一步”本身就是用户确认，不再单独勾选确认框。
      review: {
        acknowledged: true,
        status: reviewed.size === 0 ? "machine" : reviewed.size >= analysis.entities.length ? "reviewed" : "partial",
        reviewedEntities: [...reviewed].map((index) => analysis.entities[index]?.id).filter(Boolean)
      }
    });
    published = true;
    $("footerStatus").textContent = "✓ 已保存转换结果 · " + result.id;
    $("footerStatus").dataset.state = "done";
    setStages("review");
    showFlow("convert");
    notifyParent("saved", { bundleId: result.id });
    window.parent?.postMessage({
      type: "vmodel:bundle-published",
      bundle: {
        id: result.id,
        name: analysis.bundle?.name || result.id,
        path: result.path,
        counts: analysis.counts,
        libraryId: result.libraryId || ""
      }
    }, "*");
  } catch (error) {
    $("footerStatus").textContent = "保存失败：" + error.message;
    $("footerStatus").dataset.state = "failed";
    notifyParent("ready", { error: error.message, saved: false });
  } finally {
    commitBusy = false;
  }
}

$("files").addEventListener("change", (event) => addFiles(event.target.files));
$("drop").addEventListener("dragover", (event) => event.preventDefault());
$("drop").addEventListener("drop", (event) => {
  event.preventDefault();
  addFiles(event.dataTransfer.files);
});
$("startAnalyze").addEventListener("click", analyze);
$("analyze").addEventListener("click", () => {
  if (analysis) reset();
  else openSetup();
});
$("reset").addEventListener("click", reset);
$("closeSetup").addEventListener("click", closeSetup);
$("cancelSetup").addEventListener("click", closeSetup);
$("consistencyRetry").addEventListener("click", runConsistency);
$("flowNav").addEventListener("click", (event) => {
  const button = event.target.closest("[data-flow]");
  if (!button || button.disabled) return;
  const flow = button.dataset.flow;
  if (flow === "setup") openSetup();
  else if (flow === "convert") showFlow("convert");
  else if (flow === "review") openReview();
});
$("closeEntity").addEventListener("click", () => showFlow("convert"));
$("excludeEntity").addEventListener("click", excludeEntity);
$("closeReview").addEventListener("click", closeReview);
$("reviewClose2").addEventListener("click", closeReview);
window.addEventListener("message", (event) => {
  if (event.origin !== location.origin) return;
  if (event.data?.type !== "vmodel:save-bundle") return;
  void commitBundle();
});
$("filter").addEventListener("input", (event) => { filterText = event.target.value; renderTab(); });
$("tabs").addEventListener("click", (event) => {
  const button = event.target.closest("[data-tab]");
  if (!button) return;
  activeTab = button.dataset.tab;
  setTabs();
  renderTab();
  if (activeTab === "constraints" && analysis && !analysis.constraints && !constraintsBusy) loadConstraints();
});
$("exportBundle").addEventListener("click", () => {
  if (!analysis) return;
  const blob = new Blob([JSON.stringify(analysis, null, 2)], { type: "application/json" });
  const link = document.createElement("a");
  link.href = URL.createObjectURL(blob);
  link.download = (analysis.bundle.name || "bundle") + ".json";
  link.click();
  URL.revokeObjectURL(link.href);
});
reset();
updateFlowNav();
