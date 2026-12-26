function text(value, fallback = "") {
  return String(value ?? fallback).trim();
}

function object(value) {
  return value && typeof value === "object" && !Array.isArray(value) ? { ...value } : {};
}

export function normalizeEntityState(raw = {}) {
  const source = raw && typeof raw === "object" ? raw : {};
  const memory = object(source.memory);
  return {
    id: text(source.id || source.name || "entity"),
    name: text(source.name, "未命名实体"),
    kind: text(source.kind, "entity"),
    description: text(source.description || source.desc),
    ownerId: text(source.ownerId || source.owner || ""),
    ...(text(source.image) ? { image: text(source.image) } : {}),
    ...(source.visual && typeof source.visual === "object" ? { visual: source.visual } : {}),
    ...(text(source.art) ? { art: text(source.art) } : {}),
    ...(text(source.icon) ? { icon: text(source.icon) } : {}),
    location: text(source.location),
    tags: Array.isArray(source.tags) ? source.tags.map((item) => text(item)).filter(Boolean) : [],
    aliases: Array.isArray(source.aliases) ? source.aliases.map((item) => text(item)).filter(Boolean) : [],
    profile: object(source.profile),
    state: object(source.state),
    memory: {
      ...memory,
      facts: object(memory.facts),
      notes: Array.isArray(memory.notes) ? memory.notes.map((item) => text(item)).filter(Boolean) : []
    },
    relations: object(source.relations),
    facets: object(source.facets)
  };
}

export function normalizeEntityProposal(raw = {}) {
  const source = raw && typeof raw === "object" ? raw : {};
  const changes = (Array.isArray(source.changes) ? source.changes : []).map((change) => ({
    path: text(change?.path),
    value: change?.value
  })).filter((change) => change.path);
  return {
    entityId: text(source.entityId),
    description: text(source.description),
    facts: object(source.facts),
    changes,
    reason: text(source.reason)
  };
}

export function applyEntityProposal(entity, proposal) {
  if (!entity || !proposal) return { ok: false, reasons: ["缺少实体或提案"] };
  const reasons = [];
  for (const change of proposal.changes || []) {
    const path = String(change.path || "");
    const parts = path.split(".").filter(Boolean);
    if (!parts.length) continue;
    if (["inventory", "contents", "catalog"].includes(parts[0])) {
      reasons.push("禁止写入完整清单字段：" + path);
      continue;
    }
    if (!["profile", "state", "memory", "relations", "tags"].includes(parts[0]) && !["name", "kind", "location"].includes(parts[0])) {
      reasons.push("不允许的状态路径：" + path);
      continue;
    }
    if (!entity[parts[0]] || typeof entity[parts[0]] !== "object" || Array.isArray(entity[parts[0]])) {
      if (["name", "kind", "location"].includes(parts[0]) && parts.length === 1) {
        entity[parts[0]] = String(change.value ?? "");
        continue;
      }
      entity[parts[0]] = {};
    }
    let cursor = entity;
    for (let index = 0; index < parts.length - 1; index++) {
      const key = parts[index];
      if (!cursor[key] || typeof cursor[key] !== "object" || Array.isArray(cursor[key])) cursor[key] = {};
      cursor = cursor[key];
    }
    cursor[parts[parts.length - 1]] = change.value;
  }
  return { ok: reasons.length === 0, reasons };
}
