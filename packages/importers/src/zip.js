import { inflateRawSync } from "node:zlib";
import { createHash } from "node:crypto";

const EOCD = 0x06054b50;
const CENTRAL = 0x02014b50;
const LOCAL = 0x04034b50;
const MAX_FILES = 300;
const MAX_TOTAL = 80 * 1024 * 1024;
const MAX_FILE = 12 * 1024 * 1024;
const ALLOWED = /\.(json|png|webp|jpe?g)$/i;

function decodeName(buffer, utf8) {
  if (utf8) return buffer.toString("utf8").replace(/\\/g, "/");
  try {
    return new TextDecoder("gb18030").decode(buffer).replace(/\\/g, "/");
  } catch (_) {
    return buffer.toString("latin1").replace(/\\/g, "/");
  }
}

function safePath(name) {
  const path = String(name || "").replace(/\\/g, "/");
  if (!path || path.startsWith("/") || /^[a-zA-Z]:/.test(path)) return null;
  const parts = path.split("/").filter(Boolean);
  if (!parts.length || parts.some((part) => part === "." || part === ".." || part === "")) return null;
  return parts.join("/");
}

export function unzip(buffer, { maxFiles = MAX_FILES, maxTotal = MAX_TOTAL, maxFile = MAX_FILE, tolerant = false } = {}) {
  if (!Buffer.isBuffer(buffer)) buffer = Buffer.from(buffer);
  let eocd = -1;
  for (let index = buffer.length - 22; index >= Math.max(0, buffer.length - 22 - 65535); index -= 1) {
    if (buffer.readUInt32LE(index) === EOCD) { eocd = index; break; }
  }
  if (eocd < 0) throw new Error("zip: EOCD not found");
  const total = buffer.readUInt16LE(eocd + 10);
  const centralSize = buffer.readUInt32LE(eocd + 12);
  const centralOffset = buffer.readUInt32LE(eocd + 16);
  if (total > maxFiles) throw new Error("zip: too many files");
  if (centralOffset + centralSize > buffer.length) throw new Error("zip: invalid central directory");

  const entries = [];
  let offset = centralOffset;
  let totalSize = 0;
  for (let index = 0; index < total; index += 1) {
    if (buffer.readUInt32LE(offset) !== CENTRAL) throw new Error("zip: invalid central entry");
    const flags = buffer.readUInt16LE(offset + 8);
    const method = buffer.readUInt16LE(offset + 10);
    const compressedSize = buffer.readUInt32LE(offset + 20);
    const uncompressedSize = buffer.readUInt32LE(offset + 24);
    const nameLength = buffer.readUInt16LE(offset + 28);
    const extraLength = buffer.readUInt16LE(offset + 30);
    const commentLength = buffer.readUInt16LE(offset + 32);
    const external = buffer.readUInt32LE(offset + 38);
    const localOffset = buffer.readUInt32LE(offset + 42);
    const rawName = buffer.subarray(offset + 46, offset + 46 + nameLength);
    const name = decodeName(rawName, Boolean(flags & 0x0800));
    offset += 46 + nameLength + extraLength + commentLength;

    try {
      if (name.endsWith("/")) continue;
      const normalized = safePath(name);
      if (!normalized) throw new Error("zip: unsafe path: " + name);
      if (!ALLOWED.test(normalized)) continue;
      if (uncompressedSize > maxFile) throw new Error("zip: file too large: " + normalized);
      const type = (external >>> 16) & 0o170000;
      if (type === 0o120000) throw new Error("zip: symlink not allowed: " + normalized);
      if (localOffset + 30 > buffer.length || buffer.readUInt32LE(localOffset) !== LOCAL) throw new Error("zip: invalid local header");
      const localNameLength = buffer.readUInt16LE(localOffset + 26);
      const localExtraLength = buffer.readUInt16LE(localOffset + 28);
      const dataStart = localOffset + 30 + localNameLength + localExtraLength;
      const compressed = buffer.subarray(dataStart, dataStart + compressedSize);
      if (compressed.length !== compressedSize) throw new Error("zip: truncated data: " + normalized);
      let data;
      if (method === 0) data = Buffer.from(compressed);
      else if (method === 8) data = inflateRawSync(compressed, { maxOutputLength: maxFile });
      else throw new Error("zip: unsupported compression: " + method);
      if (data.length !== uncompressedSize) throw new Error("zip: size mismatch: " + normalized);
      totalSize += data.length;
      if (totalSize > maxTotal) throw new Error("zip: total size too large");
      entries.push({
        path: normalized,
        name: normalized.split("/").pop(),
        data,
        hash: createHash("sha256").update(data).digest("hex")
      });
    } catch (error) {
      if (!tolerant) throw error;
    }
  }
  return entries;
}
