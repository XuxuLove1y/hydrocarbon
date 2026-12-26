import { readFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import path from "node:path";

const FILES = [
  "05-core.json",
  "06-sarkaz.json",
  "07-lungmen-penguin.json",
  "08-other.json"
];

function flatten(entry, file, index) {
  const uid = entry.uid ?? index;
  const keys = Array.isArray(entry.key) ? entry.key.filter(Boolean) : [];
  const title = String(entry.comment || keys[0] || "未命名条目").replace(/\s*·\s*外围人物\s*/g, "");
  return {
    id: file.replace(/\.json$/i, "") + "#" + uid,
    title,
    keys,
    content: String(entry.content || ""),
    group: String(entry.group || ""),
    order: Number(entry.order) || 0,
    enabled: entry.disable !== true
  };
}

export class StaticLorebook {
  constructor(root) {
    this.root = root;
    this.cache = null;
  }

  async load() {
    if (this.cache) return this.cache;
    const entries = [];
    for (const file of FILES) {
      let data;
      try {
        data = JSON.parse(await readFile(path.join(this.root, file), "utf8"));
      } catch (_) {
        continue;
      }
      const source = data.entries || {};
      Object.values(source).forEach((entry, index) => {
        const item = flatten(entry, file, index);
        if (item.enabled && item.content) entries.push(item);
      });
    }
    entries.sort((a, b) => a.order - b.order || a.title.localeCompare(b.title, "zh-CN"));
    this.cache = entries;
    return entries;
  }

  async list(query = "", limit = 80) {
    const all = await this.load();
    const q = String(query || "").trim().toLowerCase();
    const filtered = !q ? all : all.filter((entry) =>
      entry.title.toLowerCase().includes(q) ||
      entry.keys.some((key) => String(key).toLowerCase().includes(q)) ||
      entry.content.toLowerCase().includes(q)
    );
    return filtered.slice(0, Math.max(1, Math.min(200, Number(limit) || 80))).map((entry) => ({
      id: entry.id,
      title: entry.title,
      keys: entry.keys,
      group: entry.group,
      order: entry.order,
      excerpt: entry.content.replace(/\s+/g, " ").slice(0, 110)
    }));
  }

  async get(ids = []) {
    const wanted = new Set(ids.map(String));
    const all = await this.load();
    return all.filter((entry) => wanted.has(entry.id)).map((entry) => ({
      id: entry.id,
      title: entry.title,
      keys: entry.keys,
      content: entry.content
    }));
  }

  async all() {
    const all = await this.load();
    return all.map((entry) => ({
      id: entry.id,
      title: entry.title,
      keys: entry.keys,
      content: entry.content
    }));
  }

  async snapshot(ids = []) {
    const entries = await this.get(ids);
    return {
      entries,
      hash: createHash("sha256").update(JSON.stringify(entries)).digest("hex").slice(0, 16)
    };
  }
}
