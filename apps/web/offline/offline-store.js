// 独立手机版本地存储：IndexedDB 保存读档快照/设置/图鉴/供应商配置；localStorage 作为同步缓存。
// 无后端：不向任何服务器写入；导出/导入用于备份或与电脑版迁移。
import { migrateSta1nBaseUrl } from "./offline-util.js";

const DB_NAME = "coal-e-standalone";
const DB_VERSION = 1;
const FALLBACK_KEY = "coal-e-standalone-fallback-v1";

let dbPromise = null;
const seedFilePromises = new Map();
let seedData = null;

function openDb() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    if (!("indexedDB" in window)) { reject(new Error("IndexedDB unavailable")); return; }
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains("kv")) db.createObjectStore("kv");
      if (!db.objectStoreNames.contains("saves")) db.createObjectStore("saves");
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error("IndexedDB open failed"));
  });
  return dbPromise;
}

function fallbackRead() {
  try { return JSON.parse(localStorage.getItem(FALLBACK_KEY) || "{}"); } catch (_) { return {}; }
}
function fallbackWrite(data) {
  try { localStorage.setItem(FALLBACK_KEY, JSON.stringify(data || {})); } catch (_) {}
}

async function txGet(store, key) {
  try {
    const db = await openDb();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(store, "readonly");
      const req = tx.objectStore(store).get(key);
      req.onsuccess = () => resolve(req.result ?? null);
      req.onerror = () => reject(req.error);
    });
  } catch (_) {
    const data = fallbackRead();
    const bucket = store === "saves" ? data.saves : data.kv;
    return bucket && Object.prototype.hasOwnProperty.call(bucket, key) ? bucket[key] : null;
  }
}

async function txSet(store, key, value) {
  try {
    const db = await openDb();
    await new Promise((resolve, reject) => {
      const tx = db.transaction(store, "readwrite");
      tx.objectStore(store).put(value, key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error || new Error("IndexedDB write aborted"));
    });
    return true;
  } catch (_) {
    const data = fallbackRead();
    data[store === "saves" ? "saves" : "kv"] = data[store === "saves" ? "saves" : "kv"] || {};
    data[store === "saves" ? "saves" : "kv"][key] = value;
    fallbackWrite(data);
    return false;
  }
}

async function txDelete(store, key) {
  try {
    const db = await openDb();
    await new Promise((resolve, reject) => {
      const tx = db.transaction(store, "readwrite");
      tx.objectStore(store).delete(key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch (_) {
    const data = fallbackRead();
    if (data[store === "saves" ? "saves" : "kv"]) delete data[store === "saves" ? "saves" : "kv"][key];
    fallbackWrite(data);
  }
}

async function txKeys(store) {
  try {
    const db = await openDb();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(store, "readonly");
      const req = tx.objectStore(store).getAllKeys();
      req.onsuccess = () => resolve(req.result || []);
      req.onerror = () => reject(req.error);
    });
  } catch (_) {
    const data = fallbackRead();
    return Object.keys(data[store === "saves" ? "saves" : "kv"] || {});
  }
}

export async function kvGet(key, fallback = null) {
  const value = await txGet("kv", key);
  return value === null || value === undefined ? fallback : value;
}
export async function kvSet(key, value) {
  return txSet("kv", key, value);
}
export async function kvDelete(key) {
  return txDelete("kv", key);
}

export async function readSeedFile(name) {
  if (seedFilePromises.has(name)) return seedFilePromises.get(name);
  const promise = (async () => {
    try {
      const response = await fetch(`/apps/web/offline/data/${name}`, { cache: "no-store" });
      if (!response.ok) return null;
      return await response.json();
    } catch (_) {
      return null;
    }
  })();
  seedFilePromises.set(name, promise);
  return promise;
}

export async function loadSeed() {
  if (seedData) return seedData;
  const [saves, defaults] = await Promise.all([readSeedFile("seed-saves.json"), readSeedFile("defaults.json")]);
  seedData = { saves: saves || { version: "", entries: {} }, defaults: defaults || {} };
  const seededVersion = await kvGet("seedVersion", "");
  if (seedData.saves.version && seededVersion !== seedData.saves.version) {
    for (const [key, entry] of Object.entries(seedData.saves.entries || {})) {
      const existing = await txGet("saves", key);
      if (!existing) await txSet("saves", key, { ...entry, seeded: true });
      // 已有本地进度时绝不覆盖；种子只负责首次安装。
    }
    await kvSet("seedVersion", seedData.saves.version);
  }
  return seedData;
}

export async function getProviderDefaults() {
  const seed = await loadSeed();
  const defaults = seed.defaults || {};
  const providerDefaults = defaults.providerDefaults || {};
  const builtin = {
    deepseek: { label: "DeepSeek", baseUrl: "https://api.deepseek.com", model: "deepseek-chat" },
    openai: { label: "OpenAI", baseUrl: "https://api.openai.com", model: "gpt-4o-mini" },
    custom: { label: "兼容OpenAI协议的自定义模型", baseUrl: "", model: "" }
  };
  for (const key of Object.keys(builtin)) {
    const preset = providerDefaults[key] || {};
    const presetBase = migrateSta1nBaseUrl(preset.baseUrl || "");
    builtin[key] = { ...builtin[key], ...(presetBase ? { baseUrl: presetBase } : {}), ...(preset.model ? { model: preset.model } : {}) };
  }
  return { active: defaults.activeProvider || "custom", providers: builtin, aiUsage: defaults.aiUsage || null, loreIds: defaults.loreIds || [] };
}

export async function readProviderState() {
  const stored = await kvGet("providerState", null);
  if (stored && stored.providers) {
    // 一次性迁移：旧 sta1n.ai 被墙后自动切到 cdn.sta1n.cn，用户无需手改；只迁移 sta1n.ai，不碰其他自定义地址。
    let changed = false;
    for (const item of Object.values(stored.providers)) {
      if (!item || typeof item !== "object") continue;
      const next = migrateSta1nBaseUrl(item.baseUrl || "");
      if (next && next !== item.baseUrl) { item.baseUrl = next; changed = true; }
    }
    if (changed) { try { await kvSet("providerState", stored); } catch (_) {} }
    return stored;
  }
  const defaults = await getProviderDefaults();
  return { active: defaults.active, providers: defaults.providers };
}

export async function writeProviderState(state) {
  return kvSet("providerState", state);
}

export async function readSettings() {
  const stored = await kvGet("settings", null);
  const defaults = await getProviderDefaults();
  const providerState = await readProviderState();
  const base = {
    intentProvider: defaults.active,
    loreIds: defaults.loreIds || [],
    aiUsage: defaults.aiUsage || null,
    deploymentMode: "standalone"
  };
  return { ...base, ...(stored || {}), intentProvider: providerState.active || base.intentProvider, deploymentMode: "standalone" };
}

export async function writeSettings(patch) {
  const current = await readSettings();
  const next = { ...current, ...(patch || {}) };
  await kvSet("settings", next);
  return next;
}

export async function listSaveKeys() {
  await loadSeed();
  const keys = new Set(await txKeys("saves"));
  return [...keys];
}

export async function getSaveRecord(key) {
  await loadSeed();
  return txGet("saves", key);
}

export async function putSaveRecord(key, record) {
  return txSet("saves", key, record);
}

export async function deleteSaveRecord(key) {
  return txDelete("saves", key);
}

export async function getAllSaveRecords() {
  const keys = await listSaveKeys();
  const rows = [];
  for (const key of keys) {
    const record = await getSaveRecord(key);
    if (record) rows.push([key, record]);
  }
  return rows;
}

export async function exportAll() {
  const saves = await getAllSaveRecords();
  const settings = await readSettings();
  const providerState = await readProviderState();
  const providers = {};
  for (const [id, config] of Object.entries(providerState.providers || {})) {
    providers[id] = { ...config };
    delete providers[id].apiKey;
  }
  const content = {
    libraries: await kvGet("content.libraries", []),
    bundles: await kvGet("content.bundles", {}),
    active: await kvGet("content.activeLibrary", "")
  };
  const assets = { packs: await kvGet("assets.packs", []) };
  return {
    schemaVersion: 3,
    kind: "coal-e-standalone-backup",
    exportedAt: new Date().toISOString(),
    saves: Object.fromEntries(saves),
    content,
    assets,
    settings: { ...settings, aiUsage: settings.aiUsage || null },
    providers
  };
}

export async function importAll(payload, { merge = false } = {}) {
  if (!payload || payload.kind !== "coal-e-standalone-backup" || !payload.saves || typeof payload.saves !== "object") {
    throw new Error("不是有效的独立版备份文件");
  }
  let imported = 0;
  for (const [key, record] of Object.entries(payload.saves)) {
    if (!record || !Array.isArray(record.saves)) continue;
    const existing = await getSaveRecord(key);
    if (merge && existing?.saves?.length) {
      const byId = new Map(existing.saves.map((item) => [item.id, item]));
      for (const save of record.saves) if (save?.id) byId.set(save.id, save);
      await putSaveRecord(key, { ...existing, saves: [...byId.values()], updatedAt: new Date().toISOString() });
    } else {
      await putSaveRecord(key, { saves: record.saves, tree: record.tree || null, updatedAt: new Date().toISOString() });
    }
    imported += 1;
  }
  if (payload.content && typeof payload.content === "object") {
    const libraries = Array.isArray(payload.content.libraries) ? payload.content.libraries : [];
    const bundles = payload.content.bundles && typeof payload.content.bundles === "object" && !Array.isArray(payload.content.bundles) ? payload.content.bundles : {};
    const existingLibraries = (await kvGet("content.libraries", [])) || [];
    const existingBundles = (await kvGet("content.bundles", {})) || {};
    if (merge) {
      const libMap = new Map(existingLibraries.map((item) => [item.id, item]));
      for (const library of libraries) if (library?.id) libMap.set(library.id, library);
      await kvSet("content.libraries", [...libMap.values()]);
      await kvSet("content.bundles", { ...existingBundles, ...bundles });
    } else {
      await kvSet("content.libraries", libraries);
      await kvSet("content.bundles", bundles);
    }
    await kvSet("content.activeLibrary", payload.content.active || libraries[0]?.id || "");
    await kvSet("content.initialized", true);
  }
  if (payload.assets && typeof payload.assets === "object" && Array.isArray(payload.assets.packs)) {
    if (merge) {
      const existingPacks = (await kvGet("assets.packs", [])) || [];
      const map = new Map(existingPacks.map((item) => [item.id, item]));
      for (const pack of payload.assets.packs) if (pack?.id) map.set(pack.id, pack);
      await kvSet("assets.packs", [...map.values()]);
    } else {
      await kvSet("assets.packs", payload.assets.packs);
    }
  }
  if (payload.settings && typeof payload.settings === "object") {
    const { intentProvider: _ignored, loreIds, aiUsage } = payload.settings;
    await writeSettings({ ...(Array.isArray(loreIds) ? { loreIds } : {}), ...(aiUsage !== undefined ? { aiUsage } : {}) });
  }
  if (payload.providers && typeof payload.providers === "object") {
    const current = await readProviderState();
    for (const [id, config] of Object.entries(payload.providers)) {
      if (!config || typeof config !== "object") continue;
      const previous = current.providers?.[id] || {};
      current.providers = current.providers || {};
      current.providers[id] = { ...previous, ...config, ...(previous.apiKey ? { apiKey: previous.apiKey } : {}) };
    }
    await writeProviderState(current);
  }
  return { ok: true, importedKeys: imported, importedLibraries: Array.isArray(payload.content?.libraries) ? payload.content.libraries.length : 0, importedBundles: payload.content?.bundles ? Object.keys(payload.content.bundles).length : 0, importedAssetPacks: Array.isArray(payload.assets?.packs) ? payload.assets.packs.length : 0 };
}

export async function resetAll({ keepProvider = true } = {}) {
  const keys = await listSaveKeys();
  for (const key of keys) await deleteSaveRecord(key);
  const kvKeys = await txKeys("kv");
  for (const key of kvKeys) {
    if (key.startsWith("codex:") || key === "codex" || key === "scenarioOverride") await kvDelete(key);
  }
  await kvDelete("content.libraries");
  await kvDelete("content.bundles");
  await kvDelete("content.activeLibrary");
  await kvDelete("content.initialized");
  await kvDelete("assets.packs");
  await kvDelete("settings");
  await kvDelete("seedVersion");
  if (!keepProvider) await kvDelete("providerState");
  seedData = null;
  seedFilePromises.clear();
  await loadSeed();
  return { ok: true };
}
