// 金额/售卖结果守卫：真实模型偶尔会在 successText 写“已到账/已计入/已收下”却漏写 resource money，
// 或售卖时只加钱不扣物品。这里在服务端对已规范化的行动做一次保守修复，保证货币在对应 tick 真正入账。
// 只处理 committed 结果文本（successText / quality 文本），不处理假设或静态描述；已有 resource money 时不重复添加。

const CURRENCY_TOKENS = ["LMD", "龙门币", "源石锭", "合成玉", "信用点", "信用币", "星币", "晶币", "金币", "银币", "铜币", "通用币", "美元", "人民币", "日元", "欧元", "英镑", "元", "块"];
const CURRENCY_PATTERN = CURRENCY_TOKENS.map((token) => token.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|");
const MONEY_RE = new RegExp(`([+＋\\-−]?\\s*[0-9][0-9,]*(?:\\.[0-9]+)?)\\s*(${CURRENCY_PATTERN})(?![A-Za-z])`, "g");
const INCOME_VERBS = /到账|入账|计入|进账|收入|领取|领到|收下|收到|获得|赚到|赚了|报酬|酬劳|赏金|奖金|日薪|薪资|工资|发薪|薪酬|结算|卖出|卖给|售出|出售|退款|退还|赔偿|转入|转来|付给你|给你/g;
const EXPENSE_VERBS = /支付|花费|付款|购买|买下|买了|扣除|扣款|支出|消费|转出|付了|交了|缴纳|付给|转账给|花费了/g;
const BALANCE_PREFIX = /余额|结余|剩余|总计|合计|现值|存款|账户余|还剩/;
const SALE_RE = /卖给|售出|出售|转卖|卖掉|卖出|售予|出售给/;
const SALARY_NOUN = /日薪|发薪|工资|薪资|薪酬/;
const SALARY_CREDIT = /到账|入账|计入|进账|发放|结算|领取/;
const SALARY_NEGATIVE = /未到账|未发|没有发|未结算|失败|拖欠|拒绝/;

function toAmount(raw) {
  const value = Number(String(raw || "").replace(/,/g, ""));
  return Number.isFinite(value) ? value : 0;
}

function nearestVerb(text, regex) {
  let best = -1;
  regex.lastIndex = 0;
  let match;
  while ((match = regex.exec(text))) best = Math.max(best, match.index + match[0].length);
  return best;
}

function testVerb(text, regex) {
  regex.lastIndex = 0;
  const matched = regex.test(text);
  regex.lastIndex = 0;
  return matched;
}

function firstVerbIndex(text, regex) {
  regex.lastIndex = 0;
  const match = regex.exec(text);
  return match ? match.index : -1;
}

function directionFromContext(before, after) {
  const tailBefore = before.slice(-30);
  const headAfter = after.slice(0, 16);
  const incomeBefore = nearestVerb(tailBefore, INCOME_VERBS);
  const expenseBefore = nearestVerb(tailBefore, EXPENSE_VERBS);
  const incomeAfter = firstVerbIndex(headAfter, INCOME_VERBS);
  const expenseAfter = firstVerbIndex(headAfter, EXPENSE_VERBS);
  const candidates = [];
  if (incomeBefore >= 0) candidates.push({ dir: 1, distance: tailBefore.length - incomeBefore });
  if (expenseBefore >= 0) candidates.push({ dir: -1, distance: tailBefore.length - expenseBefore });
  if (incomeAfter >= 0) candidates.push({ dir: 1, distance: 8 + incomeAfter });
  if (expenseAfter >= 0) candidates.push({ dir: -1, distance: 8 + expenseAfter });
  if (!candidates.length) return 0;
  candidates.sort((a, b) => a.distance - b.distance || b.dir - a.dir);
  return candidates[0].dir;
}

export function extractMoneyClaims(text, { currency = null } = {}) {
  const source = String(text || "");
  const deltas = [];
  let match;
  MONEY_RE.lastIndex = 0;
  while ((match = MONEY_RE.exec(source))) {
    const before = source.slice(0, match.index);
    const after = source.slice(match.index + match[0].length);
    const prefix = before.slice(-16);
    if (BALANCE_PREFIX.test(prefix)) continue; // “账户余额 1427.5 LMD”不是新的金额变化
    const numberMatch = match[1].match(/[0-9][0-9,]*(?:\.[0-9]+)?/);
    const amount = toAmount(numberMatch?.[0]);
    if (!(amount > 0)) continue;
    const explicit = /[+＋]/.test(match[1]) ? 1 : /[-−]/.test(match[1]) ? -1 : 0;
    let dir = explicit;
    if (!dir) {
      const windowText = before.slice(-30) + " " + after.slice(0, 16);
      const hasVerb = testVerb(windowText, INCOME_VERBS) || testVerb(windowText, EXPENSE_VERBS);
      if (!hasVerb) continue; // 静态描述（“值 2 LMD”“预算 50 LMD”）不自动入账
      dir = directionFromContext(before, after);
    }
    if (dir === -1) {
      // 第三方支付给玩家：如“后勤部支付 50 LMD 报酬”“室友付给你 2 LMD”；玩家自己支付仍为支出。
      const tailBefore = before.slice(-30);
      const playerPays = /(?:^|[，。；;\s])(?:我|自己)[^，。；;]{0,8}(?:支付|付给|转给|购买|买下|花费)/.test(tailBefore);
      const thirdPartyPays = /(?:后勤部|对方|室友|委托人|雇主|公司|商家|店家|供货商|医院|组织|部门|他|她|他们|她们)[^，。；;]{0,8}(?:支付|付给|转来|转给|给了)/.test(tailBefore);
      const rewardNoun = /^(?:的)?\s*(?:报酬|酬劳|赏金|奖金|工资|薪资|日薪|薪酬)/.test(after.trimStart());
      if (!playerPays && (thirdPartyPays || rewardNoun)) dir = 1;
    }
    if (!dir) continue;
    deltas.push(dir * amount);
  }
  if (!deltas.length && currency?.salary && Number(currency.salary.amount) > 0) {
    // 文本写“日薪已入账”但没有重复金额时，用世界书日薪兜底。
    if (SALARY_NOUN.test(source) && SALARY_CREDIT.test(source) && !SALARY_NEGATIVE.test(source)) deltas.push(Number(currency.salary.amount));
  }
  return deltas;
}

function collectEffects(action, steps, automations) {
  const list = [];
  const add = (effects) => { if (Array.isArray(effects)) list.push(...effects); };
  add(action?.effects);
  add(action?.failureEffects);
  for (const step of Array.isArray(steps) ? steps : []) { add(step?.effects); add(step?.failureEffects); }
  for (const rule of Array.isArray(automations) ? automations : []) add(rule?.effects);
  return list;
}

function hasMoneyEffect(effects) {
  return effects.some((effect) => effect && effect.op === "resource" && effect.key === "money" && Number(effect.delta || 0) !== 0);
}

function hasRemovalEffect(effects) {
  return effects.some((effect) => effect && (
    (effect.op === "item" && effect.mode !== "add") ||
    ["object-destroy", "object-transfer", "object-remove"].includes(effect.op)
  ));
}

function unitText(unit) {
  const bands = Array.isArray(unit?.quality?.bands) ? unit.quality.bands.map((band) => band?.text || "") : [];
  return [unit?.successText || "", ...bands].join(" ");
}

function appendEffect(unit, effect) {
  if (!unit || typeof unit !== "object") return false;
  unit.effects = Array.isArray(unit.effects) ? unit.effects : [];
  unit.effects.push(effect);
  return true;
}

function claimUnits(action, steps) {
  const list = [];
  if (Array.isArray(steps) && steps.length) {
    for (const step of steps) list.push(step);
    // 多步骤时若金额只写在顶层 successText，则挂到最后一步（运行时按步骤结算）。
    const topText = unitText(action);
    if (topText && !list.some((step) => unitText(step).trim())) list.push(steps[steps.length - 1]);
    else if (topText && extractMoneyClaims(topText).length && !list.some((step) => extractMoneyClaims(unitText(step)).length)) {
      const last = steps[steps.length - 1];
      if (last && !unitText(last).trim()) list.push(last);
    }
  } else {
    list.push(action);
  }
  return list;
}

const ADVANCE_HINT = /提前|预支|预发|先支|补发|额外|奖金|加班|津贴|红包|小费/;
const SALARY_TEXT = /日薪|发薪|工资|薪资|薪酬|排班结算|结算日薪/;

function autoSalaryInfo(world, automations, currency) {
  const amount = Number(currency?.salary?.amount || 0);
  if (!(amount > 0)) return { active: false, amount: 0 };
  const active = [...(Array.isArray(world?.automations) ? world.automations : []), ...(Array.isArray(automations) ? automations : [])].some((rule) => {
    if (!rule || rule.active === false) return false;
    return rule.payload?.automationKind === "salary" || /^auto-salary-/.test(String(rule.id || ""));
  });
  return { active, amount };
}

function removeSalaryDuplicates(action, steps, allAutomations, input, currency, world) {
  const notes = [];
  const info = autoSalaryInfo(world, allAutomations, currency);
  if (!info.active) return { changed: false, notes };
  const salaryAmount = info.amount;
  const advanceHint = ADVANCE_HINT;
  const salaryText = SALARY_TEXT;
  let changed = false;
  const units = [action, ...(Array.isArray(steps) ? steps : [])];
  for (const unit of units) {
    if (!unit || !Array.isArray(unit.effects)) continue;
    const text = `${input} ${unit.label || ""} ${unit.description || ""} ${unit.successText || ""}`;
    if (!salaryText.test(text) || advanceHint.test(text)) continue;
    const before = unit.effects.length;
    unit.effects = unit.effects.filter((effect) => !(effect && effect.op === "resource" && effect.key === "money" && Number(effect.delta || 0) === salaryAmount));
    if (unit.effects.length !== before) {
      changed = true;
      notes.push(`dedupe-auto-salary:${salaryAmount}`);
    }
  }
  // 若顶层 successText 仍声称工资已入账，而自动发薪尚未触发（行动不跨发薪点），保留由 automation 在 tick 结算，不额外补钱。
  return { changed, notes };
}

export function repairMoneyAndSaleEffects({ action, steps = [], automations = [], input = "", actor = {}, currency = null, world = null } = {}) {
  const notes = [];
  if (!action || typeof action !== "object") return { changed: false, notes };
  const allSteps = Array.isArray(steps) && steps.length ? steps : (Array.isArray(action.steps) ? action.steps : []);
  const allAutomations = Array.isArray(automations) ? automations : [];
  let changed = false;
  const dedupe = removeSalaryDuplicates(action, allSteps, allAutomations, input, currency, world);
  if (dedupe.changed) {
    changed = true;
    notes.push(...dedupe.notes);
  }
  const existing = collectEffects(action, allSteps, allAutomations);

  const salaryMeta = autoSalaryInfo(world, allAutomations, currency);

  // 1) 已承诺的金额但没有 resource money → 按 successText 补一条（有已有 resource 则不重复）。
  if (!hasMoneyEffect(existing)) {
    const candidates = Array.isArray(allSteps) && allSteps.length ? allSteps : [action];
    let added = false;
    for (const unit of candidates) {
      const text = unitText(unit);
      if (!text.trim()) continue;
      // 单个步骤没有金额时，若顶层 successText 有金额，会在下面统一处理。
      let claims = extractMoneyClaims(text, { currency });
      if (salaryMeta.active && SALARY_TEXT.test(text) && !ADVANCE_HINT.test(text)) {
        claims = claims.filter((delta) => Math.abs(delta) !== salaryMeta.amount);
      }
      const relevant = claims.filter((delta) => delta !== 0);
      if (!relevant.length) continue;
      const total = Math.round(relevant.reduce((sum, delta) => sum + delta, 0) * 100) / 100;
      if (!total) continue;
      if (appendEffect(unit, { op: "resource", who: "self", key: "money", delta: total, min: 0 })) {
        changed = true; added = true;
        notes.push(`money+${total} from successText`);
      }
    }
    if (!added) {
      const topText = unitText(action);
      let claims = extractMoneyClaims(topText, { currency });
      if (salaryMeta.active && SALARY_TEXT.test(`${input} ${topText}`) && !ADVANCE_HINT.test(`${input} ${topText}`)) {
        claims = claims.filter((delta) => Math.abs(delta) !== salaryMeta.amount);
      }
      if (claims.length) {
        const total = Math.round(claims.reduce((sum, delta) => sum + delta, 0) * 100) / 100;
        const target = Array.isArray(allSteps) && allSteps.length ? allSteps[allSteps.length - 1] : action;
        if (total && appendEffect(target, { op: "resource", who: "self", key: "money", delta: total, min: 0 })) {
          changed = true;
          notes.push(`money+${total} from action.successText`);
        }
      }
    }
  }

  // 2) 售卖物品：有卖出语义与入账，但没有移除物品 → 从背包中匹配物品补 item remove。
  const effectsAfter = collectEffects(action, allSteps, allAutomations);
  const moneyAll = effectsAfter.filter((effect) => effect && effect.op === "resource" && effect.key === "money").reduce((sum, effect) => sum + Number(effect.delta || 0), 0);
  if (moneyAll > 0 && !hasRemovalEffect(effectsAfter)) {
    const inventory = actor?.inventory && typeof actor.inventory === "object" ? actor.inventory : {};
    const haystack = [
      input, action.label, action.description, action.successText,
      ...allSteps.flatMap((step) => [step.label, step.description, step.successText]),
      ...effectsAfter.filter((effect) => effect?.op === "log").map((effect) => effect.text || "")
    ].filter(Boolean).join(" ");
    if (SALE_RE.test(haystack)) {
      const names = Object.keys(inventory).filter((name) => Number(inventory[name]) > 0 && name && haystack.includes(name)).sort((a, b) => b.length - a.length);
      const itemName = names[0];
      if (itemName) {
        const target = Array.isArray(allSteps) && allSteps.length
          ? (allSteps.find((step) => [step.successText, step.label, step.description].some((text) => String(text || "").includes(itemName))) || allSteps[allSteps.length - 1])
          : action;
        if (appendEffect(target, { op: "item", who: "self", item: itemName, count: 1, mode: "remove", discard: false, reason: "售卖" })) {
          changed = true;
          notes.push(`item-remove:${itemName}`);
        }
      }
    }
  }

  if (changed) action.moneyGuard = { changed: true, notes };
  return { changed, notes };
}
