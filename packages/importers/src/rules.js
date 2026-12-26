export const RULE_HEADINGS = ["规则", "机制", "系统", "判定", "限制", "法则", "世界规则", "运行规则"];

function hash(value) {
  let h = 2166136261;
  for (const char of String(value || "")) {
    h ^= char.codePointAt(0);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(36);
}

export function extractRuleLines(text) {
  return String(text || "").split(/\n+/).map((line) => line.trim()).filter(Boolean);
}

export function parseRuleText(text, { source = {} } = {}) {
  const rules = [];
  const unresolvedRules = [];
  for (const line of extractRuleLines(text)) {
    const conditional = line.match(/^(?:如果|若|当)(.+?)(?:，|,)?(?:则|就|那么)(.+)$/);
    if (conditional) {
      rules.push({
        id: "rule-" + hash(line),
        condition: conditional[1].trim(),
        effect: conditional[2].trim(),
        text: line,
        priority: 0,
        source,
        status: "parsed"
      });
      continue;
    }
    const numeric = line.match(/^(.+?)(?:每|每次|每分钟)(.+?)(?:则|就|会|造成|增加|减少)(.+)$/);
    if (numeric) {
      rules.push({
        id: "rule-" + hash(line),
        condition: numeric[1].trim() + " 每 " + numeric[2].trim(),
        effect: numeric[3].trim(),
        text: line,
        priority: 0,
        source,
        status: "parsed"
      });
      continue;
    }
    unresolvedRules.push({
      id: "rule-unresolved-" + hash(line),
      text: line,
      source,
      status: "unresolved"
    });
  }
  return { rules, unresolvedRules };
}

export function parseRuleSections(sections, source) {
  const chunks = [];
  for (const [title, value] of Object.entries(sections || {})) {
    if (title === "_list") continue;
    if (RULE_HEADINGS.some((heading) => title.includes(heading))) chunks.push(value);
  }
  return parseRuleText(chunks.join("\n"), { source });
}
