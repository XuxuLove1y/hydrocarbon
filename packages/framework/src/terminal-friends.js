// 终端开局好友：从世界书关系、角色归属与人物设定中推断高亲密度角色，保证玩家开局终端不是空的。
// 规则保持通用：不写死任何具体作品/角色名，只依据 relations / affiliations / worldbooks / characters。
const CLOSE_WORDS = /(?:朋友|好友|挚友|搭档|亲信|知己|闺蜜|姐姐|哥哥|妹妹|弟弟|家人|亲人|恋人|喜欢|在乎|关心|信任|依赖|照顾|带大|栩宝|小拉菲|昵称|称呼)/;
const NEGATIVE_WORDS = /(?:敌|仇|恨|厌恶|反感|怀疑|监视|利用|戒备|敌视|对立|观察多于信任|不信任|疏远|陌生|警惕|威胁)/;
const LIVELY_WORDS = /(?:活泼|开朗|元气|话多|热情|爱笑|乐天|跳脱|俏皮|嘴甜|外向|絮叨|笑嘻嘻|叽叽喳喳|呀|呢|啦|呗|哦)/;

function text(value) {
  return String(value ?? "").trim();
}

export function isLivelyCharacter(character = {}) {
  const haystack = [character.persona, character.role, character.description, character.summary, character.name].filter(Boolean).join(" ");
  return LIVELY_WORDS.test(haystack);
}

export function defaultGreetingFor(character = {}, actorName = "你") {
  const name = text(character.name) || "联系人";
  const lively = isLivelyCharacter(character);
  const polite = /(?:博士|干员|长官|部长|医生|老师|前辈)/.test(text(character.role));
  const address = actorName ? actorName : (polite ? "你" : "你");
  if (lively) return `${address}，终端连上啦～有事随时找我呀！✨`;
  return `${address}，终端已经连上了。有事随时找我。🙂`;
}

// 返回默认好友（按亲密度分数降序，最多 limit 个；只要存在非玩家角色就至少给 1 个，避免开局空列表）。
export function resolveDefaultFriends({ actor = {}, characters = [], relations = [], affiliations = [], worldbooks = [], limit = 4 } = {}) {
  const actorId = text(actor.id);
  const actorName = text(actor.name);
  const candidates = (Array.isArray(characters) ? characters : [])
    .filter((item) => item && item.id !== actorId && item.name !== actorName && item.name)
    .filter((item) => !/^(?:系统|旁白|narrator)$/i.test(text(item.name)));
  if (!candidates.length) return [];
  const actorAff = (Array.isArray(affiliations) ? affiliations : []).filter((item) => item && (item.characterId === actorId || (!item.characterId && item.characterName === actorName)));
  const actorDepartments = new Set(actorAff.filter((item) => item.groupKind === "department" || item.groupKind === "team" || item.groupKind === "faction").map((item) => text(item.groupName)).filter(Boolean));
  const actorDorms = new Set(actorAff.filter((item) => item.groupKind === "dorm").map((item) => text(item.groupName)).filter(Boolean));
  const wbText = (Array.isArray(worldbooks) ? worldbooks : [])
    .flatMap((book) => (book.entries || []).map((entry) => `${entry.title || entry.name || ""}\n${entry.content || ""}`))
    .join("\n").slice(0, 60000);

  const scored = candidates.map((character) => {
    const id = text(character.id);
    const name = text(character.name);
    let score = 0;
    const reasons = [];
    // 人物归属：与玩家同部门/同队伍/同宿舍。
    const charAff = (Array.isArray(affiliations) ? affiliations : []).filter((item) => item && (item.characterId === id || (!item.characterId && item.characterName === name)) && item.status !== "former");
    for (const aff of charAff) {
      if (actorDepartments.has(text(aff.groupName))) { score += 4; reasons.push("同部门"); }
      if (actorDorms.has(text(aff.groupName))) { score += 2; reasons.push("同宿舍"); }
    }
    // 人物关系：直接与玩家相连的边优先；亲近称呼/情感关系加分，敌意/监视关系扣分。
    const playerEdges = (Array.isArray(relations) ? relations : []).filter((edge) => {
      const from = text(edge.from);
      const to = text(edge.to);
      return (from === actorId && to === id) || (from === id && to === actorId)
        || (edge.fromName && edge.fromName === actorName && edge.toName === name)
        || (edge.fromName === name && edge.toName === actorName);
    });
    for (const edge of playerEdges) {
      const haystack = [edge.subtype, edge.label, edge.evidence, edge.category, edge.type].map(text).join(" ");
      const affinity = Number(edge.affection) || 0;
      const intimacy = Number(edge.intimacy) || 0;
      const trust = Number(edge.trust) || 0;
      if (NEGATIVE_WORDS.test(haystack) && affinity <= 0 && intimacy <= 0) { score -= 3; reasons.push("关系需观察"); continue; }
      if (["kinship", "family", "romantic", "lover", "friendship", "close"].includes(text(edge.category))) { score += 6; reasons.push("亲密关系"); }
      if (affinity > 0 || intimacy > 0 || trust > 0) { score += 3 + Math.min(4, Math.floor((affinity + intimacy + trust) / 40)); reasons.push("关系数值"); }
      if (CLOSE_WORDS.test(haystack)) { score += 5; reasons.push("亲近称呼"); }
      else { score += 1; }
    }
    // 世界书：人物条目里出现玩家名字/昵称，且伴随亲近词，加分。
    if (actorName || actor.nickname) {
      const needle = actorName;
      const idx = needle ? wbText.indexOf(needle) : -1;
      if (idx >= 0) {
        const windowText = wbText.slice(Math.max(0, idx - 300), idx + needle.length + 300);
        if (CLOSE_WORDS.test(windowText)) { score += 2; reasons.push("世界书亲近描写"); }
      }
    }
    // 人物核心/主要角色：优先。
    if (/核心|主要|主角|常驻/.test([character.role, character.tier, character.group].map(text).join(" "))) { score += 1; reasons.push("核心人物"); }
    return {
      id,
      name,
      role: text(character.role),
      description: text(character.description || character.summary || "").slice(0, 240),
      aliases: Array.isArray(character.aliases) ? character.aliases.slice(0, 8) : [],
      persona: text(character.persona || character.description || "").slice(0, 1600),
      lively: isLivelyCharacter(character),
      score,
      reasons: [...new Set(reasons)].slice(0, 4)
    };
  });

  const positive = scored.filter((item) => item.score > 0).sort((a, b) => b.score - a.score || a.name.localeCompare(b.name, "zh"));
  const picked = positive.slice(0, limit);
  if (picked.length) return picked;
  // 没有任何关系/归属信号时，至少保证开局有好友：取前 2 个候选（优先核心/有描写者）。
  return scored
    .sort((a, b) => (/核心|主要|常驻/.test(b.role + b.reasons.join("")) ? 1 : 0) - (/核心|主要|常驻/.test(a.role + a.reasons.join("")) ? 1 : 0) || a.name.localeCompare(b.name, "zh"))
    .slice(0, Math.min(2, limit))
    .map((item) => ({ ...item, reasons: ["开局默认好友"] }));
}

// 把默认好友转为终端联系人：只建立好友关系，不自动塞固定开场/僵尸消息；允许空白聊天记录。
export function buildDefaultFriendContacts(defaults = [], actor = {}, now = 0) {
  const hour = Math.floor((Number(now) || 480) / 60);
  const time = `${String(hour).padStart(2, "0")}:00`;
  return (Array.isArray(defaults) ? defaults : []).map((item) => ({
    id: text(item.id) || text(item.name),
    characterId: text(item.id),
    name: text(item.name),
    status: "消息在线",
    persona: item.persona || item.description || "",
    avatar: text(item.name).slice(0, 1) || "?",
    avatarClass: "a1",
    unread: false,
    readOnly: false,
    defaultFriend: true,
    affinity: item.score || 0,
    messages: []
  }));
}
