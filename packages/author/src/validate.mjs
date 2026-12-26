function countChars(text) {
  return Array.from(String(text || "").replace(/\s/g, "")).length;
}

function sanitizeProse(text) {
  return String(text || "")
    .replace(/\r\n/g, "\n")
    .split("\n")
    .filter((line) => {
      const value = line.trim();
      if (!value) return true;
      if (/^<\/?[A-Z][A-Z0-9_]*>$/.test(value)) return false;
      if (/^#{1,6}\s+/.test(value)) return false;
      if (/^-{3,}$/.test(value)) return false;
      if (/^(标题|章节|地点|时间|人物|出场|在场|摘要|场记|作者注|写作说明|视角|POV|字数|长度)\s*[:：]/i.test(value)) return false;
      if (/^(第[一二三四五六七八九十百0-9]+章|视界\s*\d+)/.test(value)) return false;
      if (/^【[^】]{1,80}】$/.test(value)) return false;
      if (/^(正文|全文|故事开始|故事结束|输出)\s*[:：]?$/.test(value)) return false;
      return true;
    })
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

const stripNonProse = sanitizeProse;

function parseLength(value, fallback) {
  const match = String(value || "").match(/(\d+)\s*[-–]\s*(\d+)/);
  if (!match) return fallback;
  return [Number(match[1]), Number(match[2])];
}

export function validateProse(prose, contract, options = {}) {
  const issues = [];
  const text = stripNonProse(String(prose || "").trim());
  const [min, max] = parseLength(contract.style?.length_chars, [2500, 3500]);
  const chars = countChars(text);

  if (!chars) {
    issues.push({ type: "length", severity: "hard", message: "正文为空" });
  } else {
    if (chars < min) {
      issues.push({ type: "length", severity: "soft", message: `偏短：${chars} 字，目标 ${min}-${max}（不阻断）` });
    }
    if (chars > max) {
      issues.push({ type: "length", severity: "soft", message: `偏长：${chars} 字，目标 ${min}-${max}（不阻断）` });
    }
  }

  const forbidden = [
    { re: /(^|\n)\s*#{1,6}\s+/, message: "出现 Markdown 标题" },
    { re: /(^|\n)\s*---+\s*(\n|$)/, message: "出现分隔线" },
    { re: /场记|本章总结|作者注|写作说明/, message: "出现场记/总结/作者注" },
    { re: /(^|\n)\s*选项\s*[:：]/, message: "出现选项" },
    { re: /```/, message: "出现代码块" }
  ];

  forbidden.forEach((rule) => {
    if (rule.re.test(text)) issues.push({ type: "format", severity: "hard", message: rule.message });
  });

  (contract.constraints?.forbidden_terms || []).forEach((term) => {
    if (term && text.includes(term)) {
      issues.push({ type: "canon", severity: "hard", message: "出现禁止词：" + term });
    }
  });

  if (options.allowShort) {
    return issues.filter((issue) => issue.type !== "length" || issue.severity === "hard");
  }
  return issues;
}

export { countChars, stripNonProse, sanitizeProse };

