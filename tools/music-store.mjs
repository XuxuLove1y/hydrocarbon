// 自定义背景音乐：用户上传的音频文件 + 场景/氛围绑定，保存在 content/custom/music/。
// 用户内容：不进 Git、不进发行包、release-guard 禁止；不写回用户书库/存档。
import { mkdir, readFile, writeFile, rename, rm, stat } from "node:fs/promises";
import { randomBytes } from "node:crypto";
import path from "node:path";
import {
  MUSIC_SCENE_LIMIT,
  normalizeBindings,
  validateBindings
} from "../packages/framework/src/music-bindings.js";

export const MUSIC_MAX_BYTES = 30 * 1024 * 1024;
export const MUSIC_FORMATS = Object.freeze({
  mp3: { mime: "audio/mpeg", ext: "mp3" },
  wav: { mime: "audio/wav", ext: "wav" },
  ogg: { mime: "audio/ogg", ext: "ogg" },
  m4a: { mime: "audio/mp4", ext: "m4a" },
  flac: { mime: "audio/flac", ext: "flac" }
});
const INDEX_FILE = "index.json";
const BINDINGS_FILE = "bindings.json";
const ID_RE = /^[a-z0-9][a-z0-9-]{0,39}$/;
const FILE_RE = /^[a-z0-9][a-z0-9-]{0,39}\.(?:mp3|wav|ogg|m4a|flac)$/;

function cleanText(value, max = 60) {
  return String(value ?? "").replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, max);
}

export function normalizeTrackName(name = "", filename = "") {
  const rawName = cleanText(name, 80);
  if (rawName) return rawName.slice(0, 60);
  const base = path.basename(String(filename || "").replace(/\\/g, "/")).replace(/\.[a-z0-9]{2,5}$/i, "");
  return cleanText(base, 60) || "自定义曲目";
}

// 通过文件头识别真实格式，不信任扩展名/Content-Type；只接受常见可解码音频。
export function detectAudioFormat(buffer) {
  if (!buffer || typeof buffer.length !== "number" || buffer.length < 12) return null;
  const head4 = buffer.subarray(0, 4).toString("ascii");
  const head3 = buffer.subarray(0, 3).toString("ascii");
  if (head4 === "RIFF" && buffer.subarray(8, 12).toString("ascii") === "WAVE") return "wav";
  if (head4 === "OggS") return "ogg";
  if (head4 === "fLaC") return "flac";
  if (buffer.subarray(4, 8).toString("ascii") === "ftyp") return "m4a";
  if (head3 === "ID3") return "mp3";
  if (buffer[0] === 0xff && (buffer[1] & 0xe0) === 0xe0) return "mp3";
  return null;
}

function publicTrack(track) {
  return {
    key: `custom:${track.id}`,
    id: track.id,
    name: track.name,
    src: "/content/custom/music/" + encodeURIComponent(track.file),
    mime: track.mime,
    size: track.size,
    createdAt: track.createdAt
  };
}

async function readJson(file, fallback) {
  try {
    const raw = JSON.parse(await readFile(file, "utf8"));
    return raw && typeof raw === "object" ? raw : fallback;
  } catch (_) {
    return fallback;
  }
}

async function writeJson(file, value) {
  const tmp = file + ".tmp-" + process.pid + "-" + randomBytes(3).toString("hex");
  await writeFile(tmp, JSON.stringify(value, null, 2) + "\n", "utf8");
  await rename(tmp, file);
}

function normalizeStoredTracks(raw) {
  const list = Array.isArray(raw?.tracks) ? raw.tracks : [];
  const seen = new Set();
  const tracks = [];
  for (const item of list) {
    if (!item || typeof item !== "object") continue;
    const id = String(item.id || "");
    const file = String(item.file || "");
    if (!ID_RE.test(id) || !FILE_RE.test(file) || seen.has(id)) continue;
    const format = MUSIC_FORMATS[file.split(".").pop()];
    if (!format) continue;
    seen.add(id);
    tracks.push({
      id,
      name: cleanText(item.name, 60) || "自定义曲目",
      file,
      mime: format.mime,
      size: Number(item.size) || 0,
      createdAt: String(item.createdAt || "")
    });
  }
  return tracks;
}

async function readRawLibrary(baseDir) {
  await mkdir(baseDir, { recursive: true });
  const index = await readJson(path.join(baseDir, INDEX_FILE), { tracks: [] });
  const stored = normalizeStoredTracks(index);
  const existing = [];
  for (const track of stored) {
    try {
      const info = await stat(path.join(baseDir, track.file));
      if (!info.isFile()) continue;
      existing.push({ ...track, size: info.size });
    } catch (_) {
      // 文件被手动删掉时不再展示这条曲目；绑定由 customKeys 过滤。
    }
  }
  const customKeys = existing.map((track) => `custom:${track.id}`);
  const rawBindings = await readJson(path.join(baseDir, BINDINGS_FILE), {});
  return { tracks: existing, bindings: normalizeBindings(rawBindings, customKeys), rawBindings };
}

async function writeIndex(baseDir, tracks) {
  await writeJson(path.join(baseDir, INDEX_FILE), { schemaVersion: 1, tracks });
}

async function writeBindings(baseDir, bindings) {
  await writeJson(path.join(baseDir, BINDINGS_FILE), { schemaVersion: 1, ...bindings });
}

export function musicLibraryView(library) {
  return {
    tracks: (library?.tracks || []).map(publicTrack),
    bindings: library?.bindings || { moods: {}, scenes: {} }
  };
}

export async function readMusicLibrary(baseDir) {
  const library = await readRawLibrary(baseDir);
  return musicLibraryView(library);
}

export async function addMusicTrack(baseDir, { buffer, filename = "", name = "" } = {}) {
  if (!buffer || typeof buffer.length !== "number") throw new Error("缺少音频文件内容");
  const bytes = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer);
  if (!bytes.length) throw new Error("音频文件为空");
  if (bytes.length > MUSIC_MAX_BYTES) throw new Error("音乐文件不能超过 30MB");
  const format = detectAudioFormat(bytes);
  if (!format || !MUSIC_FORMATS[format]) throw new Error("仅支持 MP3 / WAV / OGG / M4A / FLAC 音频文件");
  await mkdir(baseDir, { recursive: true });
  const library = await readRawLibrary(baseDir);
  const id = "m" + Date.now().toString(36) + "-" + randomBytes(3).toString("hex");
  const file = id + "." + MUSIC_FORMATS[format].ext;
  const track = {
    id,
    name: normalizeTrackName(name, filename),
    file,
    mime: MUSIC_FORMATS[format].mime,
    size: bytes.length,
    createdAt: new Date().toISOString()
  };
  await writeFile(path.join(baseDir, file), bytes);
  const tracks = [...library.tracks, track];
  await writeIndex(baseDir, tracks);
  return { track: publicTrack(track), ...musicLibraryView({ tracks, bindings: library.bindings }) };
}

export async function removeMusicTrack(baseDir, id) {
  const trackId = String(id || "").replace(/^custom:/, "");
  if (!ID_RE.test(trackId)) return null;
  const library = await readRawLibrary(baseDir);
  const target = library.tracks.find((track) => track.id === trackId);
  if (!target) return null;
  await rm(path.join(baseDir, target.file), { force: true });
  const tracks = library.tracks.filter((track) => track.id !== trackId);
  await writeIndex(baseDir, tracks);
  const customKeys = tracks.map((track) => `custom:${track.id}`);
  const cleaned = normalizeBindings(library.rawBindings, customKeys);
  await writeBindings(baseDir, cleaned);
  return { removed: publicTrack(target), ...musicLibraryView({ tracks, bindings: cleaned }) };
}

export async function saveMusicBindings(baseDir, rawBindings) {
  const library = await readRawLibrary(baseDir);
  const customKeys = library.tracks.map((track) => `custom:${track.id}`);
  const checked = validateBindings(rawBindings, customKeys);
  if (!checked.ok) throw new Error(checked.error || "绑定数据无效");
  if (Object.keys(checked.bindings.scenes).length > MUSIC_SCENE_LIMIT) throw new Error(`场景绑定最多 ${MUSIC_SCENE_LIMIT} 条`);
  await writeBindings(baseDir, checked.bindings);
  return { ...musicLibraryView({ tracks: library.tracks, bindings: checked.bindings }) };
}

export const MUSIC_STORE_FILES = Object.freeze({ INDEX_FILE, BINDINGS_FILE });
