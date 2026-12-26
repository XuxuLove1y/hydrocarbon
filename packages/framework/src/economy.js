// 玩家货币体系：优先从世界书读取货币名称、初始余额与薪资规则；没有则默认 100 通用币。
const DEFAULT_CURRENCY = "通用币";
const DEFAULT_INITIAL = 100;
const KNOWN_CURRENCIES = ["LMD", "龙门币", "源石锭", "合成玉", "信用点", "信用币", "星币", "晶币", "金币", "银币", "铜币", "通用币", "美元", "人民币", "日元", "欧元", "英镑"];
const ROLE_ORDER = ["实习", "试用", "临时", "兼职", "初级", "中级", "正式", "高级", "资深", "主管", "部长", "经理", "主管"];

function text(value) {
  return String(value ?? "").trim();
}

function numberFrom(raw) {
  const n = Number(String(raw ?? "").replace(/,/g, ""));
  return Number.isFinite(n) ? n : null;
}

function escapeRegExp(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function worldbookText(worldbooks = []) {
  return (Array.isArray(worldbooks) ? worldbooks : [])
    .flatMap((book) => (book?.entries || []).map((entry) => `${entry?.title || entry?.name || ""}\n${entry?.content || ""}`))
    .join("\n");
}

function detectCurrencyName(source) {
  // 1) 明确声明："货币：LMD" / "通用货币：龙门币" / "币种：..."
  const explicit = source.match(/(?:通用货币|货币单位|货币名称|结算货币|流通货币|币种|货币)\s*(?:名称|单位)?\s*[：:]\s*[「『“"']?\s*([^\s，。；;、,|｜/「」『』“”"'\n（）()]{1,12})/);
  if (explicit?.[1] && !/^(?:系统|体系|制度|规则|经济)$/.test(explicit[1])) return { name: explicit[1], source: "worldbook-explicit" };
  // 2) 已知货币 token 出现频次（LMD / 龙门币 / 信用点 ...）
  let best = "";
  let bestCount = 0;
  for (const token of KNOWN_CURRENCIES) {
    const pattern = /^[A-Za-z]+$/.test(token) ? new RegExp(`\\b${escapeRegExp(token)}\\b`, "g") : new RegExp(escapeRegExp(token), "g");
    const count = (source.match(pattern) || []).length;
    if (count > bestCount) { best = token; bestCount = count; }
  }
  if (best) return { name: best, source: "worldbook-token" };
  return { name: DEFAULT_CURRENCY, source: "default" };
}

function detectInitialBalance(source, actorName) {
  // 1) 玩家账户条目："【账户】示例角色 1,337.5；..." / "账户：示例角色 1337.5"
  if (actorName) {
    const namePattern = escapeRegExp(actorName);
    const accountBlock = source.match(/【账户】([^\n]{0,600})/) || source.match(/(?:账户|余额)[^\n]{0,40}[：:]([^\n]{0,400})/);
    if (accountBlock) {
      const hit = accountBlock[0].match(new RegExp(`${namePattern}(?:[（(][^）)]{0,20}[）)])?\\s*[：:]?\\s*([0-9][0-9,]*(?:\\.[0-9]+)?)`));
      if (hit) { const n = numberFrom(hit[1]); if (n !== null) return { initial: n, source: "worldbook-account" }; }
    }
  }
  // 2) 明确初始资金/初始余额
  const explicit = source.match(/(?:初始资金|初始货币|初始余额|初始账户|初始存款|开局资金|开局余额|起始资金|起始余额|随身资金|携带资金)\s*[：:为是]?\s*([0-9][0-9,]*(?:\.[0-9]+)?)/);
  if (explicit) { const n = numberFrom(explicit[1]); if (n !== null) return { initial: n, source: "worldbook-explicit" }; }
  return { initial: DEFAULT_INITIAL, source: "default" };
}

function detectDailySalary(source, roles) {
  const roleText = roles.filter(Boolean).join(" ");
  const clause = (source.match(/日薪[^。\n]{0,120}/) || [])[0] || "";
  if (!clause) return null;
  let role = "";
  let amount = null;
  // "实习 60、正式 90、资深 130、部长 180"
  const table = [...clause.matchAll(/(实习|试用|临时|兼职|初级|中级|正式|高级|资深|主管|部长|经理)[^0-9、，。；;\n]{0,6}?([0-9]+(?:\.[0-9]+)?)/g)];
  if (table.length) {
    const preferred = ROLE_ORDER.find((keyword) => roleText.includes(keyword) && table.some(([, label]) => label === keyword))
      || table.map(([, label]) => label).find((label) => roleText.includes(label));
    const hit = table.find(([, label]) => label === preferred);
    if (hit) { role = hit[1]; amount = numberFrom(hit[2]); }
  }
  if (amount === null) {
    const single = clause.match(/日薪\s*[：:为是]?\s*([0-9]+(?:\.[0-9]+)?)/);
    if (single) amount = numberFrom(single[1]);
  }
  if (!(amount > 0)) return null;
  return {
    amount,
    period: "day",
    role: role || "默认",
    label: role ? `日薪 · ${role}` : "日薪",
    source: "worldbook"
  };
}

export function detectWorldbookEconomy({ worldbooks = [], actor = null, affiliations = [] } = {}) {
  const source = worldbookText(worldbooks);
  const actorName = text(actor?.name || actor?.character?.name || "");
  const actorAff = (Array.isArray(affiliations) ? affiliations : []).filter((item) => item && (item.characterId === actor?.id || (!item.characterId && item.characterName === actorName)));
  const roles = [
    ...actorAff.map((item) => item.role),
    actor?.role,
    actor?.character?.identity?.role,
    actor?.identity?.role,
    actor?.occupation,
    actor?.title
  ].map(text).filter(Boolean);
  const currency = detectCurrencyName(source);
  const initial = detectInitialBalance(source, actorName);
  const salary = detectDailySalary(source, roles);
  return {
    currency: { name: currency.name, initial: initial.initial, source: initial.source, currencySource: currency.source },
    salary: salary ? { ...salary, currency: currency.name } : null,
    roles
  };
}

export function formatMoneyAmount(value, currency = DEFAULT_CURRENCY) {
  const n = Number(value);
  const amount = Number.isFinite(n) ? Math.round(n * 100) / 100 : 0;
  return `${amount} ${text(currency) || DEFAULT_CURRENCY}`;
}

export { DEFAULT_CURRENCY, DEFAULT_INITIAL };
