// 浏览器端 ZIP 解包（世界书/人物卡导入）。优先用 DecompressionStream("deflate-raw")。
// 只解允许的 json/png/webp/jpg；限制数量/单文件/总大小，拒绝路径穿越与符号链接。
const EOCD = 0x06054b50;
const CENTRAL = 0x02014b50;
const LOCAL = 0x04034b50;
const MAX_FILES = 300;
const MAX_TOTAL = 80 * 1024 * 1024;
const MAX_FILE = 12 * 1024 * 1024;
const ALLOWED = /\.(json|png|webp|jpe?g)$/i;

function u16(bytes, offset) { return bytes[offset] | (bytes[offset + 1] << 8); }
function u32(bytes, offset) { return (bytes[offset] | (bytes[offset + 1] << 8) | (bytes[offset + 2] << 16) | (bytes[offset + 3] << 24)) >>> 0; }

function decodeName(bytes, utf8) {
  if (utf8) return new TextDecoder("utf-8").decode(bytes).replace(/\\/g, "/");
  try { return new TextDecoder("gb18030").decode(bytes).replace(/\\/g, "/"); }
  catch (_) { return new TextDecoder("latin1").decode(bytes).replace(/\\/g, "/"); }
}

function normalizePath(path) {
  const clean = String(path || "").replace(/\\/g, "/").replace(/^\/+/, "");
  if (!clean || clean.startsWith("/") || /^[a-zA-Z]:/.test(clean)) return null;
  const parts = clean.split("/").filter(Boolean);
  if (!parts.length || parts.some((part) => part === "." || part === ".." || part === "")) return null;
  return parts.join("/");
}

async function hashBytes(bytes) {
  try {
    if (globalThis.crypto?.subtle?.digest) {
      const digest = await crypto.subtle.digest("SHA-256", bytes);
      return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
    }
  } catch (_) {}
  let hash = 2166136261 >>> 0;
  for (let i = 0; i < bytes.length; i += 1) { hash ^= bytes[i]; hash = Math.imul(hash, 16777619); }
  return "fnv1a-" + (hash >>> 0).toString(16).padStart(8, "0") + "-" + bytes.length;
}

async function inflateRaw(bytes) {
  if (typeof DecompressionStream === "undefined") throw new Error("当前浏览器不支持解压 ZIP（请升级 iOS/Safari，或改用单个 JSON/PNG 文件导入）");
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

// 返回 [{ name, path, data: Uint8Array, hash }]，只包含允许的文本/图片文件。
export async function unzipBrowser(input) {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  if (bytes.length < 22) throw new Error("ZIP 文件为空或损坏");
  let eocd = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 65557); i -= 1) {
    if (u32(bytes, i) === EOCD) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error("不是有效的 ZIP 文件");
  const count = u16(bytes, eocd + 10);
  const centralOffset = u32(bytes, eocd + 16);
  if (count > MAX_FILES) throw new Error(`ZIP 文件数过多（最多 ${MAX_FILES} 个）`);
  if (centralOffset >= bytes.length) throw new Error("ZIP 中央目录损坏");
  const entries = [];
  let cursor = centralOffset;
  let total = 0;
  for (let index = 0; index < count; index += 1) {
    if (u32(bytes, cursor) !== CENTRAL) throw new Error("ZIP 中央目录损坏");
    const flags = u16(bytes, cursor + 8);
    const method = u16(bytes, cursor + 10);
    const compressedSize = u32(bytes, cursor + 20);
    const uncompressedSize = u32(bytes, cursor + 24);
    const nameLength = u16(bytes, cursor + 28);
    const extraLength = u16(bytes, cursor + 30);
    const commentLength = u16(bytes, cursor + 32);
    const externalAttrs = u32(bytes, cursor + 38);
    const localOffset = u32(bytes, cursor + 42);
    const rawName = bytes.subarray(cursor + 46, cursor + 46 + nameLength);
    const name = decodeName(rawName, (flags & 0x800) !== 0);
    cursor += 46 + nameLength + extraLength + commentLength;
    const normalized = normalizePath(name);
    if (!normalized) continue;
    if ((externalAttrs & 0o120000) === 0o120000) throw new Error("ZIP 不允许符号链接：" + normalized);
    if (!ALLOWED.test(normalized)) continue;
    if (uncompressedSize > MAX_FILE || compressedSize > MAX_FILE) throw new Error("ZIP 单文件过大（最大 12MB）：" + normalized);
    if (localOffset + 30 > bytes.length || u32(bytes, localOffset) !== LOCAL) throw new Error("ZIP 本地文件头损坏：" + normalized);
    const localName = u16(bytes, localOffset + 26);
    const localExtra = u16(bytes, localOffset + 28);
    const dataStart = localOffset + 30 + localName + localExtra;
    const compressed = bytes.subarray(dataStart, dataStart + compressedSize);
    let data;
    if (method === 0) data = compressed;
    else if (method === 8) data = await inflateRaw(compressed);
    else throw new Error("ZIP 使用了不支持的压缩方式 " + method + "：" + normalized);
    if (data.length > MAX_FILE) throw new Error("ZIP 单文件过大（最大 12MB）：" + normalized);
    total += data.length;
    if (total > MAX_TOTAL) throw new Error("ZIP 解压后总大小过大（最大 80MB）");
    entries.push({ name: normalized.split("/").pop(), path: normalized, data, hash: await hashBytes(data) });
  }
  return entries;
}
