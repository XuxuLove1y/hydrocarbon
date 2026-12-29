// 终端通知“所见即所得”守门：叙述里声称终端提示音/新消息/新邮件/未读红点/光点，
// 必须由本轮真实的 terminal-message / 配送 / 通知 / 自动事件支撑；没有支撑就判为虚构通知。
// 这是本地确定性检查，不依赖审计模型是否注意到（真机上审计模型曾漏掉“指挥部新邮件”）。

const CLAIM_RE = /(?:终端|手机|通讯器|屏幕|红点|光点|未读|提示音|新邮件|邮件|通知)[^。！？\n]{0,28}(?:提示音|通知|新消息|新邮件|邮件|未读|红点|光点|亮起|闪烁|闪了|弹出|响起|震动|来信)|(?:弹出|收到|发来|传来|响起|亮起|闪烁|闪起)[^。！？\n]{0,20}(?:新消息|新邮件|通知|邮件|红点|光点|未读|来信)/;
const MAIL_RE = /(?:新邮件|邮件|邮箱)/;
const DELIVERY_RE = /(?:配送|送达|骑手|外卖|包裹|快递|到货)/;
const OUTGOING_RE = /(?:发送|发出|发给|已发|回复|回了|联系了|发了)/;
const INCOMING_RE = /(?:提示音|通知|新消息|未读|红点|光点|亮起|闪烁|弹出|响起|震动|来信|收到|发来|传来)/;

export function terminalEvidence({ outcomes = [], deliveries = [], notices = [], automations = [] } = {}) {
  const applied = (Array.isArray(outcomes) ? outcomes : []).flatMap((item) => (Array.isArray(item?.applied) ? item.applied : (Array.isArray(item?.result?.applied) ? item.result.applied : [])));
  return {
    incoming: applied.some((effect) => effect && effect.op === "terminal-message" && effect.direction === "incoming"),
    outgoing: applied.some((effect) => effect && effect.op === "terminal-message" && effect.direction === "outgoing"),
    deliveries: Array.isArray(deliveries) && deliveries.length > 0,
    notices: Array.isArray(notices) && notices.length > 0,
    automations: Array.isArray(automations) && automations.length > 0
  };
}

export function isTerminalNotificationClaim(sentence) {
  const value = String(sentence || "").trim();
  if (!value) return false;
  // PRTS/系统广播/系统提示是独立 system beat（会由读者渲染成系统面板），不是伪造的终端私聊通知，不能误删。
  if (/(?:PRTS|系统提示|系统通知|系统广播|【系统|【终端|终端提示[：:])/i.test(value)) return false;
  return CLAIM_RE.test(value);
}

export function terminalClaimBacked(sentence, evidence = {}) {
  const value = String(sentence || "");
  const ev = evidence || {};
  if (MAIL_RE.test(value)) return false; // 当前终端没有邮件系统：任何“新邮件/邮件通知”都不可能是真的。
  if (DELIVERY_RE.test(value)) return Boolean(ev.deliveries);
  if (OUTGOING_RE.test(value) && !INCOMING_RE.test(value)) return Boolean(ev.outgoing || ev.notices);
  // 新消息/提示音/红点/未读：必须真有本轮 incoming 终端消息；配送/待办/自动事件只支撑各自的叙述，不能放行“终端弹出新消息”。
  if (INCOMING_RE.test(value)) return Boolean(ev.incoming);
  return true;
}

// 返回去掉未落实终端句后的文本 + 被去掉的句子；保留段落/其它句子。
export function stripUnbackedTerminalClaims(text, evidence = {}) {
  const raw = String(text || "");
  const tokens = raw.match(/[^。！？!?…\n]+[。！？!?…]?|\n+/g) || [];
  const removed = [];
  const kept = [];
  for (const token of tokens) {
    if (/^\n+$/.test(token)) { kept.push(token); continue; }
    if (isTerminalNotificationClaim(token) && !terminalClaimBacked(token, evidence)) {
      removed.push(token.trim());
      continue;
    }
    kept.push(token);
  }
  let cleaned = kept.join("").replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").replace(/[ \t]{2,}/g, " ").trim();
  // 如果删掉后留下了“，”“；”开头的残句，做最小清理；句子本身完整时不会触发。
  cleaned = cleaned.replace(/^[，；、,;]\s*/gm, "").trim();
  return { text: cleaned, removed, unbacked: removed };
}
