export const RELATION_CATEGORIES = ["kinship", "social", "organization", "spatial", "emotional", "transactional", "conflict", "acquaintance"];

const NOUNS = [
  { word: "夫妻", category: "kinship", symmetric: true, power: 0 },
  { word: "父子", category: "kinship", symmetric: false, power: 1 },
  { word: "母女", category: "kinship", symmetric: false, power: 1 },
  { word: "兄弟", category: "kinship", symmetric: true, power: 0 },
  { word: "姐妹", category: "kinship", symmetric: true, power: 0 },
  { word: "亲戚", category: "kinship", symmetric: true, power: 0 },
  { word: "家人", category: "kinship", symmetric: true, power: 0 },
  { word: "同学", category: "social", symmetric: true, power: 0 },
  { word: "上下级", category: "organization", symmetric: false, power: 1 },
  { word: "青梅竹马", category: "social", symmetric: true, power: 0 },
  { word: "同事", category: "social", symmetric: true, power: 0 },
  { word: "搭档", category: "social", symmetric: true, power: 0 },
  { word: "同伴", category: "social", symmetric: true, power: 0 },
  { word: "队友", category: "social", symmetric: true, power: 0 },
  { word: "同僚", category: "organization", symmetric: true, power: 0 },
  { word: "随从", category: "organization", symmetric: false, power: -1 },
  { word: "护卫", category: "organization", symmetric: false, power: 0 },
  { word: "导师", category: "organization", symmetric: false, power: 1 },
  { word: "学徒", category: "organization", symmetric: false, power: -1 },
  { word: "宿敌", category: "conflict", symmetric: true, power: 0 },
  { word: "死敌", category: "conflict", symmetric: true, power: 0 },
  { word: "室友", category: "social", symmetric: true, power: 0 },
  { word: "邻居", category: "spatial", symmetric: true, power: 0 },
  { word: "同乡", category: "spatial", symmetric: true, power: 0 },
  { word: "朋友", category: "social", symmetric: true, power: 0 },
  { word: "好友", category: "social", symmetric: true, power: 0 },
  { word: "挚友", category: "social", symmetric: true, power: 0 },
  { word: "熟人", category: "acquaintance", symmetric: true, power: 0 },
  { word: "恋人", category: "social", symmetric: true, power: 0 },
  { word: "青梅竹马", category: "social", symmetric: true, power: 0 },
  { word: "上司", category: "organization", symmetric: false, power: 1 },
  { word: "下属", category: "organization", symmetric: false, power: -1 },
  { word: "老师", category: "organization", symmetric: false, power: 1 },
  { word: "学生", category: "organization", symmetric: false, power: -1 },
  { word: "雇主", category: "transactional", symmetric: false, power: 1 },
  { word: "雇员", category: "transactional", symmetric: false, power: -1 },
  { word: "盟友", category: "organization", symmetric: true, power: 0 },
  { word: "敌人", category: "conflict", symmetric: true, power: 0 },
  { word: "对手", category: "conflict", symmetric: true, power: 0 },
  { word: "线人", category: "transactional", symmetric: false, power: 0 },
  { word: "恋人", category: "social", symmetric: true, power: 0 }
];

const VERBS = [
  { word: "信任", category: "emotional", trust: 1 },
  { word: "怀疑", category: "emotional", trust: -1 },
  { word: "依赖", category: "emotional", dependence: 1 },
  { word: "喜欢", category: "emotional", affection: 1 },
  { word: "好感", category: "emotional", affection: 1 },
  { word: "爱慕", category: "emotional", affection: 1 },
  { word: "暗恋", category: "emotional", affection: 1 },
  { word: "憎恨", category: "emotional", affection: -1 },
  { word: "敌视", category: "conflict", affection: -1 },
  { word: "保护", category: "emotional", dependence: 1 },
  { word: "照顾", category: "emotional", dependence: 1 },
  { word: "认识", category: "acquaintance" },
  { word: "尊敬", category: "emotional", power: 1 },
  { word: "畏惧", category: "emotional", power: -1 },
  { word: "追随", category: "organization", power: 1 },
  { word: "背叛", category: "conflict", trust: -1 }
];

const RELATION_LABELS = new Set(["关系", "人际", "社会关系", "人际关系", "亲属关系", "同伴关系", "称呼"]);

const clean = (value) => String(value || "")
  .replace(/^[与和跟]\s*/, "")
  .replace(/^同\s+/, "")
  .replace(/^对\s*/, "")
  .replace(/[。；;，,]+$/, "")
  .trim();

function classifyNoun(text) {
  return NOUNS.find((item) => text.includes(item.word)) || null;
}

function classifyVerb(text) {
  return VERBS.find((item) => text.startsWith(item.word)) || null;
}

function makeEdge(from, to, category, subtype, source, evidence, options = {}) {
  return {
    id: "relation-" + Math.random().toString(36).slice(2, 8),
    from,
    to,
    toKind: options.toKind || "character",
    category,
    subtype,
    directed: options.directed !== false,
    mutual: options.mutual === true,
    trust: options.trust || 0,
    affection: options.affection || 0,
    dependence: options.dependence || 0,
    power: options.power || 0,
    intimacy: options.intimacy || 0,
    visibility: options.visibility || "public",
    status: "explicit",
    evidence,
    source: source || {},
    confidence: options.confidence || 0.65,
    inferred: false
  };
}

function parseLine(line, from, source, allowBare = true) {
  const raw = String(line || "").trim();
  if (!raw || raw.length > 160) return null;
  const hasCue = NOUNS.some((item) => raw.includes(item.word)) || VERBS.some((item) => raw.includes(item.word)) || /(时敌时友|亦敌亦友|为敌|为友|[「“].+[」”]|——|—)/.test(raw) || /^(?:与|和|跟|同)/.test(raw);
  if (!allowBare && !hasCue) return null;
  if (/^[\d\s:：%]+$/.test(raw)) return null;
  if (/^(感染度|污染度|精神污染度|好感度|信任度|依赖度|体力值|生命值)\s*[：:]\s*\d/.test(raw)) return null;

  let target = "";
  let category = "acquaintance";
  let subtype = "认识";

  if (!target) {
    const match = raw.match(/^(.+?)[「“](.+?)[」”]$/);
    if (match) {
      target = clean(match[1]);
      subtype = "称呼";
      category = "acquaintance";
    }
  }

  if (!target) {
    const match = raw.match(/^(.+?)(?:——|—|--)(.+)$/);
    if (match) {
      target = clean(match[1]);
      subtype = match[2].trim() || "认识";
      if (/孩子|带大|父|母|亲/.test(subtype)) category = "kinship";
      else if (/旧账|债|交易|合作/.test(subtype)) category = "transactional";
      else if (/信任|怀疑|依赖|观察|好感|喜欢/.test(subtype)) category = "emotional";
      else category = "acquaintance";
    }
  }

  if (!target) {
    const match = raw.match(/^(.+?)(?:直呼|称呼)$/);
    if (match) {
      target = clean(match[1]);
      subtype = "称呼";
      category = "acquaintance";
    }
  }

  const setNoun = (value) => {
    const found = classifyNoun(value);
    if (found) {
      category = found.category;
      subtype = found.word;
      return true;
    }
    return false;
  };

  if (!target) {
    const match = raw.match(/^(.+?)[：:](.+)$/);
    if (match) {
      const prefix = clean(match[1]);
      const value = match[2].trim();
      if (setNoun(prefix)) target = clean(value);
      else if (classifyVerb(prefix)) {
        const verb = classifyVerb(prefix);
        category = verb.category;
        subtype = verb.word;
        target = clean(value);
      } else if (RELATION_LABELS.has(prefix) && !/[%\d]/.test(value)) {
        target = clean(value);
      }
    }
  }

  if (!target) {
    const match = raw.match(/(?:与|和|跟|同)(.+?)(搭档|同伴|队友|同僚|随从|护卫|导师|学徒|同学|同事|室友|上下级|上司|下属|朋友|敌人|对手|宿敌|死敌)(.*)$/);
    if (match) {
      target = clean(match[1]);
      category = classifyNoun(match[2])?.category || "social";
      subtype = match[2];
    }
  }

  if (!target) {
    const match = raw.match(/(?:与|和|跟|同)(.+?)(时敌时友|亦敌亦友|为敌|为友)$/);
    if (match) {
      target = clean(match[1]);
      category = match[2] === "为友" ? "social" : "conflict";
      subtype = match[2];
    }
  }

  if (!target) {
    const match = raw.match(/^(?:与|和|跟|同)(.+?)(?:是|为)(.+)$/);
    if (match) {
      target = clean(match[1]);
      if (!setNoun(match[2].trim())) subtype = match[2].trim() || subtype;
    }
  }

  if (!target) {
    const match = raw.match(/^(.+?)(?:是|为)(.+?)的(.+)$/);
    if (match) {
      const subject = clean(match[1]);
      const other = clean(match[2]);
      target = subject === from || subject === "我" ? other : subject;
      if (!setNoun(match[3].trim())) subtype = match[3].trim() || subtype;
    }
  }

  if (!target) {
    const match = raw.match(/^(.+?)的(.+)$/);
    if (match && setNoun(match[2].trim())) target = clean(match[1]);
  }

  if (!target) {
    const match = raw.match(/^对(.+?)(?:有|抱有|产生)(.+)$/);
    if (match) {
      target = clean(match[1]);
      subtype = match[2].trim() || "好感";
      category = "emotional";
    }
  }

  if (!target) {
    const verb = classifyVerb(raw);
    if (verb) {
      target = clean(raw.slice(verb.word.length));
      category = verb.category;
      subtype = verb.word;
    }
  }

  if (!target) {
    let match = raw.match(/^(?:住在|住|居住在)(.+?)(?:隔壁|附近|楼上|楼下)$/);
    if (!match) match = raw.match(/^(.+?)(?:住在|住|居住在)(.+?)(?:隔壁|附近|楼上|楼下)$/);
    if (match) {
      target = clean(match[2] || match[1]);
      subtype = "邻居";
      category = "spatial";
    }
  }

  if (!target) {
    const found = classifyNoun(raw);
    if (found) {
      target = clean(raw.replace(found.word, ""));
      category = found.category;
      subtype = found.word;
    }
  }

  if (!target && allowBare) {
    const bare = clean(raw);
    if (bare && bare.length <= 24 && !/[：:。；;，,]/.test(bare)) {
      target = bare;
      subtype = "认识";
      category = "acquaintance";
    }
  }

  if (!target) return null;
  target = target.replace(/^(她|他|它|对方|那个人)$/g, "").trim();
  if (!target || target === from) return null;

  const foundNoun = classifyNoun(subtype);
  const foundVerb = classifyVerb(subtype);
  const symmetric = foundNoun?.symmetric === true;
  return makeEdge(from, target, category, subtype, source, raw, {
    directed: !symmetric,
    mutual: symmetric,
    power: foundNoun?.power || foundVerb?.power || 0,
    trust: foundVerb?.trust || 0,
    affection: foundVerb?.affection || 0,
    dependence: foundVerb?.dependence || 0
  });
}

function splitClauses(line) {
  const parts = String(line || "").split(/[、,，]/).map((part) => part.trim()).filter(Boolean);
  if (parts.length < 2) return [line];
  const cue = /^(?:对|和|与|跟|同|信任|怀疑|依赖|喜欢|爱慕|暗恋|憎恨|敌视|保护|照顾|认识|尊敬|畏惧|追随|背叛)/;
  return parts.slice(1).every((part) => cue.test(part)) ? parts : [line];
}

export function parseRelationText(text, { from = "", source = {}, allowBare = true, splitAll = false } = {}) {
  const lines = String(text || "").split(/[\n；;。]+/).map((line) => line.trim().replace(/^【[^】]+】\s*/, "")).filter(Boolean);
  const edges = [];
  for (const line of lines) {
    const clauses = splitAll ? String(line).split(/[、,，]/).map((part) => part.trim()).filter(Boolean) : splitClauses(line);
    for (const clause of clauses) {
      const edge = parseLine(clause, from, source, allowBare);
      if (!edge) continue;
      const targets = edge.to.split(/[、,，]/).map((item) => item.trim()).filter(Boolean);
      for (let index = 0; index < (targets.length || 1); index += 1) {
        const target = targets[index] || edge.to;
        edges.push({ ...edge, id: edge.id + "-" + index, to: target });
      }
    }
  }
  return edges;
}

export function mergeRelationEdges(edges) {
  const map = new Map();
  for (const edge of edges) {
    const key = [edge.from, edge.to, edge.category, edge.subtype].join("|");
    if (!map.has(key)) map.set(key, edge);
  }
  return [...map.values()];
}
