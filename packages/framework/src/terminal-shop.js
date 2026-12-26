// 终端线上商店与自定义供货商：共享商品目录、线上商店、自定义物品估价与三种状态机的成交规则。
export const DEFAULT_CURRENCY = "通用币";
const CATEGORY_ICON_ROOT = "/apps/web/assets/terminal-hud-v1/category_icons_512/";
const ITEM_SPRITE_ROOT = "/apps/web/assets/terminal-hud-v1/item_sprite_examples/";

// 线上商店固定目录（价格以玩家当前货币计；自定义物品走「联系供货商」）。
export const ONLINE_SHOP_PRODUCTS = [
  { id: "water", name: "饮用水", price: 2, category: "food", generic: false, sprite: "/apps/web/assets/item-icons/water.png", summary: "瓶装饮用水", description: "常温瓶装饮用水，解渴，也能应急冲洗。下单后约 20 分钟配送到你当前的位置。" },
  { id: "food-staple", name: "主食", price: 8, category: "food", generic: false, sprite: "/apps/web/assets/item-icons/food-staple.png", summary: "米饭 / 面包 / 干粮", description: "一份顶饱的主食，米饭、面包或干粮随机配。下单后约 20 分钟送达。" },
  { id: "canned", name: "罐头", price: 12, category: "food", generic: false, sprite: "/apps/web/assets/item-icons/canned.png", summary: "开盖即食的罐头", description: "一罐即食罐头，常温保存，宿舍里备着很省心。下单后约 20 分钟送达。" },
  { id: "document", name: "文件", price: 5, category: "document", generic: false, sprite: "/apps/web/assets/item-icons/document.png", summary: "空白纸张与文件袋", description: "几张空白纸与一个文件袋，适合记录、归档或临时写点东西。下单后约 20 分钟送达。" },
  { id: "box", name: "纸箱", price: 18, category: "other", generic: true, sprite: "/apps/web/assets/item-icons/box.png", summary: "通用收纳纸箱", description: "一个结实的通用纸箱，适合收纳、搬运或装些零碎物品。下单后约 20 分钟送达。" },
  { id: "tool", name: "工具", price: 28, category: "tool", generic: false, sprite: "/apps/web/assets/item-icons/tool.png", summary: "轻便的通用工具", description: "扳手、螺丝刀一类的通用工具，适合临时处理小问题。下单后约 20 分钟送达。" },
  { id: "first-aid", name: "急救包", price: 42, category: "medical", generic: false, sprite: "/apps/web/assets/item-icons/first-aid.png", summary: "基础急救用品", description: "绷带、创可贴与消毒用品组成的基础急救包，适合随身携带。下单后约 20 分钟送达。" },
  { id: "crystal", name: "结晶", price: 96, category: "material", generic: false, sprite: "/apps/web/assets/item-icons/crystal.png", summary: "一小份结晶样本", description: "一小份结晶样本，表面有微弱反光。具体用途不明，拿取时请谨慎。下单后约 20 分钟送达。" }
];

export function onlineShopCatalog() {
  return ONLINE_SHOP_PRODUCTS.map((item) => ({ ...item }));
}

export function onlineShopVenue(currency = DEFAULT_CURRENCY) {
  return {
    id: "terminal-online-store",
    name: "终端线上商店",
    kind: "shop",
    channel: "online",
    location: "线上",
    profile: { type: "线上商店", description: "终端内置的线上商店，下单后配送到当前地点。" },
    commerce: {
      currency: currency || DEFAULT_CURRENCY,
      deliveryTime: 20,
      priceLevel: 1,
      supply: 1,
      stockPressure: 0,
      categories: ["food", "document", "tool", "medical", "material", "other"],
      priceAnchors: {}
    },
    state: { open: true }
  };
}

// 自定义物品估价启发式（AI 不可用时兜底；AI 可用时由 AI 给出估价）。
export function estimateCustomItemUnitPrice({ item = "", quantity = 1 } = {}) {
  const name = String(item || "");
  let price = 20;
  if (/水|饮|茶|咖啡|奶茶|可乐|汽水/.test(name)) price = 12;
  if (/面|饭|餐|食|便当|面包|糖|零食|水果/.test(name)) price = 16;
  if (/药|医疗|绷带|止血|抑制|抗生素/.test(name)) price = 45;
  if (/工具|扳手|螺丝|电池|灯|手电|刀|斧/.test(name)) price = 30;
  if (/终端|芯片|电子|数据|相机|通讯|手机|电脑/.test(name)) price = 85;
  if (/文件|档案|记录|书|纸|笔|本/.test(name)) price = 10;
  if (/材料|矿石|样本|零件|金属/.test(name)) price = 25;
  if (/衣|外套|鞋|帽|包|手套/.test(name)) price = 40;
  if (/礼物|花|饰品|纪念|玩具/.test(name)) price = 18;
  if (/房|车|武器|枪|机甲/.test(name)) price = 160;
  if (/稀|限量|定做|定制|绝版|手工/.test(name)) price = Math.round(price * 2.2);
  const qty = Math.max(1, Math.min(99, Math.floor(Number(quantity) || 1)));
  // 数量越多，单价略有规模优惠；总价仍随数量增长。
  const bulk = qty >= 10 ? 0.82 : qty >= 5 ? 0.9 : 1;
  return Math.max(1, Math.round(price * bulk * 100) / 100);
}

function money(value) {
  const n = Number(value);
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : 0;
}

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, Number.isFinite(Number(value)) ? Number(value) : min));
}

export function normalizeSupplierRequest({ item = "", quantity = 1, playerOffer = 0, currency = DEFAULT_CURRENCY } = {}) {
  return {
    item: String(item || "").trim().slice(0, 60),
    quantity: clamp(Math.floor(Number(quantity) || 1), 1, 20),
    playerOffer: Math.max(0, money(playerOffer)),
    currency: String(currency || DEFAULT_CURRENCY).trim() || DEFAULT_CURRENCY
  };
}

// 按状态机应用成交规则：
// strict：以估价（AI 判断的价值与数量）成交；relaxed：按双方拉扯后的价格成交；
// free：以玩家出价为准，供货商报价仅作形式参考。
export function applySupplierMode({ mode = "strict", valuation = 20, quantity = 1, playerOffer = 0, history = [], currency = DEFAULT_CURRENCY, item = "", available = true } = {}) {
  const qty = clamp(Math.floor(Number(quantity) || 1), 1, 20);
  const value = Math.max(1, money(valuation));
  const offer = money(playerOffer);
  const rounds = Math.max(0, Array.isArray(history) ? history.length : 0);
  const referencePrice = value;
  if (!available) {
    return {
      available: false, item, quantity: qty, unitPrice: 0, total: 0, referencePrice, valuation: value,
      currency, accepted: false, referenceOnly: false,
      reply: `不好意思，${item || "这件东西"}我这边暂时找不到可靠货源，不敢乱接单；你换一个，或者过阵子再来问问？`
    };
  }
  if (mode === "free") {
    const unitPrice = offer > 0 ? offer : value;
    return {
      available: true, item, quantity: qty, unitPrice, total: money(unitPrice * qty), referencePrice, valuation: value,
      currency, accepted: true, referenceOnly: true,
      reply: offer > 0
        ? `行，就按你开的 ${unitPrice} ${currency} 一杯，${qty} 件一共 ${money(unitPrice * qty)} ${currency}，成交！参考价 ${referencePrice} ${currency} 只是行情，不用管它。`
        : `那我给你报个参考价 ${referencePrice} ${currency} 一杯；你开个价，我觉得能做就按你的来。`
    };
  }
  if (mode === "strict") {
    const strictLow = offer > 0 && offer < value;
    return {
      available: true, item, quantity: qty, unitPrice: value, total: money(value * qty), referencePrice, valuation: value,
      currency, accepted: true, referenceOnly: false,
      reply: `${strictLow ? `你出的 ${offer} ${currency} 确实低了点；` : ""}${item || "这件"}按行情 ${value} ${currency} 一杯，${qty} 件一共 ${money(value * qty)} ${currency}，这已经是实价，真没法再让了；要的话我给你留着。`
    };
  }
  // relaxed：双方拉扯。
  if (offer <= 0) {
    const counter = money(value * 1.18);
    return {
      available: true, item, quantity: qty, unitPrice: counter, total: money(counter * qty), referencePrice, valuation: value,
      currency, accepted: false, referenceOnly: false,
      reply: `先给你报 ${counter} ${currency} 一杯，${qty} 件一共 ${money(counter * qty)} ${currency}；行情参考价 ${referencePrice} ${currency}，你要觉得行就定，觉得贵咱再聊。`
    };
  }
  if (offer >= value * 0.9) {
    return {
      available: true, item, quantity: qty, unitPrice: offer, total: money(offer * qty), referencePrice, valuation: value,
      currency, accepted: true, referenceOnly: false,
      reply: `行，看你这么爽快，就按 ${offer} ${currency} 一杯，${qty} 件一共 ${money(offer * qty)} ${currency}，成交！`
    };
  }
  const step = Math.min(rounds, 3);
  let counter = money(value * (0.92 - 0.09 * step) + offer * (0.08 + 0.09 * step));
  counter = Math.max(offer, Math.min(value, counter));
  const accepted = offer >= value * 0.6 && (offer >= counter * 0.94 || step >= 3);
  if (accepted) {
    const settle = Math.max(offer, Math.min(counter, value));
    return {
      available: true, item, quantity: qty, unitPrice: settle, total: money(settle * qty), referencePrice, valuation: value,
      currency, accepted: true, referenceOnly: false,
      reply: `行吧，拉拉扯扯半天，${settle} ${currency} 一杯，${qty} 件一共 ${money(settle * qty)} ${currency}；这价再低真做不了，合适就定下。`
    };
  }
  return {
    available: true, item, quantity: qty, unitPrice: counter, total: money(counter * qty), referencePrice, valuation: value,
    currency, accepted: false, referenceOnly: false,
    reply: `你出 ${offer} ${currency} 我这边真做不了；这样吧，${counter} ${currency} 一杯，${qty} 件一共 ${money(counter * qty)} ${currency}，行情价都要 ${referencePrice} ${currency} 了，这价够实在；行的话就按这个来。`
  };
}

// 无 AI 时的完整兜底报价。
export function supplierQuoteFallback({ mode = "strict", item = "", quantity = 1, playerOffer = 0, history = [], currency = DEFAULT_CURRENCY, available = true } = {}) {
  const request = normalizeSupplierRequest({ item, quantity, playerOffer, currency });
  const valuation = estimateCustomItemUnitPrice({ item: request.item, quantity: request.quantity });
  const result = applySupplierMode({ mode, valuation, quantity: request.quantity, playerOffer: request.playerOffer, history, currency: request.currency, item: request.item, available });
  return { ...result, generatedBy: "fallback" };
}

const CURRENCY_WORDS = ["LMD", "龙门币", "源石锭", "合成玉", "信用点", "信用币", "星币", "晶币", "金币", "银币", "铜币", "通用币", "美元", "人民币", "日元", "欧元", "英镑", "元", "块", "币"];
const CURRENCY_RE = new RegExp(`(${CURRENCY_WORDS.map((word) => word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})(?![A-Za-z])`, "i");
const CN_DIGITS = { 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10 };
const QUANTITY_UNITS = "杯|个|件|份|瓶|盒|支|台|套|包|袋|张|本|只|条";
const ERROR_TEXT = /[，。！？!?、,.~～；;：:]/g;

function parseCountToken(raw) {
  const value = String(raw || "").trim();
  if (/^\d+$/.test(value)) return Number(value);
  if (!value) return null;
  if (value === "十") return 10;
  if (value.includes("十")) {
    const [left, right] = value.split("十");
    return (left ? CN_DIGITS[left] ?? 0 : 1) * 10 + (right ? CN_DIGITS[right] ?? 0 : 0);
  }
  if (value.length === 1) return CN_DIGITS[value] ?? null;
  return null;
}

export function extractCurrencyAmounts(textValue) {
  const source = String(textValue || "");
  const results = [];
  const regex = /([+＋\-−]?\s*[0-9][0-9,]*(?:\.[0-9]+)?)\s*(LMD|龙门币|源石锭|合成玉|信用点|信用币|星币|晶币|金币|银币|铜币|通用币|美元|人民币|日元|欧元|英镑|元|块|币)(?![A-Za-z])/gi;
  let match;
  while ((match = regex.exec(source))) {
    const amount = Number(String(match[1]).replace(/,/g, ""));
    if (Number.isFinite(amount)) results.push({ amount, index: match.index, raw: match[0], before: source.slice(Math.max(0, match.index - 14), match.index), after: source.slice(match.index + match[0].length, match.index + match[0].length + 10) });
  }
  return results;
}

export function estimateSupplierRequestFromMessage(message, { history = [], defaultItem = "", defaultQuantity = 1 } = {}) {
  const source = String(message || "").trim();
  if (!source) return { item: defaultItem || "", quantity: Number(defaultQuantity) || 1, quantityExplicit: false, playerOffer: 0, offerExplicit: false, itemExplicit: Boolean(defaultItem) };
  const rounds = (Array.isArray(history) ? history : []).filter((item) => item && (item.item || item.unitPrice || item.reply));
  const lastRound = rounds[rounds.length - 1] || null;
  const priorItem = lastRound?.item || defaultItem || "";
  const priorQuantity = Math.max(1, Math.min(20, Number(lastRound?.quantity || defaultQuantity) || 1));
  // 数量：数字或中文数字 + 量词（两杯 / 2 个 / 三件）。
  let quantity = priorQuantity;
  let quantityExplicit = false;
  const qtyProbe = source.replace(/(?:每|一)\s*(?:杯|个|件|份|瓶|盒|支|台|套|包|袋|张|本|只|条)/g, " ");
  const qtyMatch = qtyProbe.match(new RegExp(`([0-9]+|[一二两三四五六七八九十]+)\\s*(?:${QUANTITY_UNITS})`));
  if (qtyMatch) {
    const parsed = parseCountToken(qtyMatch[1]);
    if (parsed && parsed > 0) { quantity = Math.max(1, Math.min(20, parsed)); quantityExplicit = true; }
  }
  // 出价：优先带货币/块/元的金额；否则识别“8 行不行 / 最多 10 / 就 10”这类纯数字还价。
  const currencyAmounts = extractCurrencyAmounts(source);
  let playerOffer = 0;
  let offerExplicit = false;
  let offerWasTotal = false;
  if (currencyAmounts.length) {
    offerExplicit = true;
    let chosen = currencyAmounts[currencyAmounts.length - 1];
    // “10 LMD 一杯，两杯 20 LMD”：最后一个恰好是首个 × 数量时，取首个单价。
    if (currencyAmounts.length >= 2 && quantity > 1) {
      const first = currencyAmounts[0];
      const last = currencyAmounts[currencyAmounts.length - 1];
      if (Math.abs(last.amount - first.amount * quantity) < 0.01 && /(?:一杯|每个|一件|单价|每杯)/.test(first.after + first.before)) chosen = first;
    }
    const totalHint = /(?:一共|总共|合计|共|打包|总价)[^。！？!?]{0,8}$/.test(chosen.before);
    if (totalHint && quantity > 1) { playerOffer = Math.round((chosen.amount / quantity) * 100) / 100; offerWasTotal = true; }
    else playerOffer = chosen.amount;
  } else {
    const bare = [...source.matchAll(/(?:最多|就|只出|出价|给|算|改成|便宜到|到)\s*([0-9]+(?:\.[0-9]+)?)/g)];
    const counter = source.match(/([0-9]+(?:\.[0-9]+)?)\s*(?:行不行|行吗|可以吗|能出吗|卖吗|成交|怎么样)/);
    const pick = bare.length ? bare[bare.length - 1] : counter;
    if (pick) { playerOffer = Number(pick[1]) || 0; offerExplicit = playerOffer > 0; }
  }
  if (playerOffer > 0) playerOffer = Math.round(playerOffer * 100) / 100;
  // 物品名：去掉数量、金额、客套话与议价语气；识别不到就沿用上一轮物品（还价语境）。
  let cleaned = source.replace(ERROR_TEXT, " ").replace(new RegExp(`(?:[0-9]+|[一二两三四五六七八九十]+)\\s*(?:${QUANTITY_UNITS})`, "g"), " ");
  cleaned = cleaned.replace(/(?:[+＋\-−]?\s*[0-9][0-9,]*(?:\.[0-9]+)?)\s*(?:LMD|龙门币|源石锭|合成玉|信用点|信用币|星币|晶币|金币|银币|铜币|通用币|美元|人民币|日元|欧元|英镑|元|块|币)(?![A-Za-z])/gi, " ");
  cleaned = cleaned.replace(/(?:想要|想找|想买|想要点|想问问|想咨询|有没有|请问|麻烦|帮我|给我|来|要|找|买|联系供货商|联系|问一下|问问|看一下|看看|能出吗|可以吗|行不行|行吗|卖吗|多少钱|怎么卖|的价格|价格|单价|出价|预算|太贵了|便宜点|再便宜点|贵了|好不好|怎么样|谢谢|你好|在吗|老板|师傅|一下|一共|总共|总共|共|打包|总价|最多|就|只出|给|算|改成|便宜到|成交|一杯|每个|一件|每杯|单价)/g, " ");
  cleaned = cleaned.replace(/[0-9]+(?:\.[0-9]+)?/g, " ");
  const cleanupGeneric = /^(?:东西|物品|货|这个|那个|它|点|一些|一点|什么|啥|货吗|东西吗|的|吗|呢|吧|呀|啦|哦|啊)+$/;
  let item = cleaned.replace(/\s+/g, "").trim().slice(0, 40);
  if (cleanupGeneric.test(item)) item = "";
  const itemExplicit = Boolean(item) && item !== priorItem;
  if (!item) item = priorItem;
  return { item, quantity, quantityExplicit, playerOffer, offerExplicit, offerWasTotal, itemExplicit };
}

export function parseSupplierMessage(message, options = {}) {
  return estimateSupplierRequestFromMessage(message, options);
}

export function supplierGreeting({ mode = "strict", currency = DEFAULT_CURRENCY, actorName = "" } = {}) {
  const who = actorName ? `${actorName}，` : "";
  if (mode === "free") return `${who}在的，我是线上供货商。想找什么、要多少、出什么价，直接说——你开价，我觉得能做就接；做不了我再给你个参考价。`;
  if (mode === "relaxed") return `${who}在的，我是线上供货商。想找什么、要多少、心里什么价，都可以说；价格好商量，咱们慢慢谈。`;
  return `${who}在的，我是线上供货商。想找什么、要多少、心里什么价，直接说；我按行情给你个实在价。`;
}

export function customSupplierPrompt({ message = "", item = "", quantity = 1, playerOffer = 0, currency = DEFAULT_CURRENCY, mode = "strict", history = [], worldbook = "", actorName = "" } = {}) {
  const structured = Boolean(item);
  const system = [
    "你是 V-model 终端线上商店的供货商估价助手。根据世界书、物价、角色身份、玩家消息与议价历史，判断自定义物品是否有可靠货源，并给出合理单价（玩家货币）与可供应数量。",
    "玩家可能用自然语言一次说出物品、数量和出价（如“两杯热可可，10 LMD 一杯能出吗”）；若请求未显式给 item/quantity/playerOffer，请从 MESSAGE 提取：item=物品名；quantity=数量(1-20)；playerOffer=玩家出价（单价，元/件；若玩家说“一共 20”按数量折算单价）。玩家没有出价则 playerOffer=0。",
    "若 MESSAGE 只是还价（如“太贵了，8 块行不行”），沿用 HISTORY 上一轮的 item 与 quantity，只设置新的 playerOffer。若玩家没有说清想找什么且 HISTORY 也没有物品，item 返回空字符串。",
    "严格状态机：最终成交价与数量以你的估价为准（系统会按 valuation 成交）；宽松状态机：系统按双方拉扯计算成交价；自由状态机：以玩家出价为准，你的估价只做形式参考。",
    "估价必须参考世界书物价与物品稀有度：普通日用品几元到几十元，热饮约 10–25，药品/工具几十到上百，电子产品/稀有物品更高；不要漫天要价，也不要无条件贱卖。",
    "只返回 JSON：{\"available\":true|false,\"item\":\"名称\",\"quantity\":1,\"playerOffer\":0,\"valuation\":12.5,\"reason\":\"\"}，不要 Markdown、不要口吻回复（口吻由下一次调用生成）。",
    "quantity 只能 1-20；available=false 表示没有可靠货源（世界书明确不存在/违禁/无法获得）。",
    `玩家货币：${currency}。玩家：${actorName || "玩家"}。`
  ].join("\n");
  const user = [
    `<MESSAGE>${String(message || "").slice(0, 400)}</MESSAGE>`,
    `<REQUEST>${JSON.stringify({ structured, item, quantity, playerOffer, mode, currency })}</REQUEST>`,
    `<HISTORY>${JSON.stringify((Array.isArray(history) ? history : []).slice(-6))}</HISTORY>`,
    `<WORLDBOOK>${String(worldbook || "").slice(0, 6000) || "无"}</WORLDBOOK>`,
    "请返回估价 JSON。"
  ].join("\n");
  return { system, user };
}

export function supplierReplyPrompt({ message = "", history = [], item = "", quantity = 1, unitPrice = 0, total = 0, referencePrice = 0, accepted = false, available = true, mode = "strict", currency = DEFAULT_CURRENCY, actorName = "" } = {}) {
  const modeRule = mode === "free"
    ? "自由状态机：按玩家出价成交；QUOTE.unitPrice/total 就是玩家价。接受并确认，referencePrice 只能作为参考价提及，不能要求玩家加价。"
    : mode === "relaxed"
      ? (accepted ? "宽松状态机：你已经接受玩家出价，按 QUOTE 成交；自然确认，不要反悔。" : "宽松状态机：这是你的反报价（尚未成交）；自然报出 QUOTE 单价与合计，留出继续谈的空间，不要擅自改价或承诺低于 QUOTE 的价格。")
      : "严格状态机：这是最终估价，不议价；若玩家出价低于 QUOTE，礼貌说明做不了，不要承诺降价、折中或别的价格。";
  const system = [
    "你是 V-model 终端线上商店的供货商，正在终端里和玩家聊天；不是助手，不要提“系统/状态机/AI/JSON/估价”。",
    "用自然、口语化、有生活气的中文回复（45–110 字，最多 1 个 emoji），像真实店主/供货商；可以回应玩家的话、招呼、还价态度，但不要编造库存、物流时效或额外赠品。",
    "金额硬约束：QUOTE 是唯一成交口径。提到单价必须使用 unitPrice，提到合计必须使用 total；可提到 referencePrice 时只能表述为“参考/行情价”且不得超过，不得把 referencePrice 说成玩家要付的价格；不要出现 QUOTE 之外的任何货币金额。",
    modeRule,
    available ? "" : "当前没有可靠货源：礼貌说明接不了单，不要报任何价格。",
    "只返回 JSON：{\"reply\":\"你的回复\"}，不要 Markdown。"
  ].filter(Boolean).join("\n");
  const user = [
    `<PLAYER_MESSAGE>${String(message || "").slice(0, 400)}</PLAYER_MESSAGE>`,
    `<HISTORY>${JSON.stringify((Array.isArray(history) ? history : []).slice(-5))}</HISTORY>`,
    `<QUOTE>${JSON.stringify({ item, quantity, unitPrice, total, referencePrice, accepted, available, mode, currency, allowReference: true })}</QUOTE>`,
    `<PLAYER>${actorName || "玩家"}</PLAYER>`,
    "请写供货商的自然回复。"
  ].join("\n");
  return { system, user };
}

// 校验 AI 自然回复是否与规则报价一致；不一致则回退规则回复，避免“嘴上 20、实际扣 19.04”。
export function validateSupplierReply(reply, { unitPrice = 0, total = 0, referencePrice = 0, playerOffer = 0, available = true, mode = "strict", currency = DEFAULT_CURRENCY } = {}) {
  const textValue = String(reply || "").trim();
  if (!available) return textValue.length > 0;
  if (!textValue) return false;
  const amounts = extractCurrencyAmounts(textValue);
  const allowed = [Number(unitPrice), Number(total)];
  if (Number(referencePrice) > 0) allowed.push(Number(referencePrice));
  const close = (a, b) => Math.abs(Number(a) - Number(b)) < 0.005;
  if (!amounts.length) return false;
  for (const entry of amounts) {
    if (!allowed.some((value) => close(entry.amount, value))) {
      // 允许复述玩家自己的出价（“你出 8 LMD 太低”），但不能把玩家出价说成最终成交价。
      const playerContext = /(?:你|您)[^。！？]{0,8}(?:出|给|开|说|还|砍|报)|(?:出价|开价|还价|砍价|还的价)/.test(entry.before + entry.after);
      if (!(Number(playerOffer) > 0 && close(entry.amount, playerOffer) && playerContext)) return false;
      continue;
    }
    if (Number(referencePrice) > 0 && !close(referencePrice, unitPrice) && close(entry.amount, referencePrice)) {
      // 参考价不能以单价/一杯/一件的口吻出现。
      if (!/(?:参考|行情|估价|市场|原价|市价)/.test(entry.before + entry.after)) return false;
    }
  }
  const hasUnit = amounts.some((entry) => close(entry.amount, unitPrice));
  const hasTotal = amounts.some((entry) => close(entry.amount, total));
  if (!hasUnit || !hasTotal) return false;
  if (currency && !amounts.some((entry) => new RegExp(currency.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i").test(entry.raw))) return false;
  return true;
}
