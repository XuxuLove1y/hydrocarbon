function lines(items, render) {
  return (items || []).map(render).join("\n");
}

export function compilePrompt(contract) {
  const meta = contract.meta || {};
  const canon = lines(contract.canon, (fact) => "- " + fact);
  const beats = lines(contract.brief?.beats, (beat) =>
    `- ${beat.id}: ${beat.goal}${beat.exit ? "｜结束状态：" + beat.exit : ""}`
  );
  const style = contract.style || {};
  const lengthMatch = String(style.length_chars || "").match(/(\d+)\s*[-–]\s*(\d+)/);
  const minChars = lengthMatch ? Number(lengthMatch[1]) : 2500;
  const maxChars = lengthMatch ? Number(lengthMatch[2]) : 3500;
  const lore = lines(contract.lore?.entries, (entry) =>
    `- ${entry.id || "lore"}: ${entry.content || ""}`
  );
  const inversions = lines(contract.causal_inversions, (item) =>
    `- 结果「${item.effect}」→ 角色「${item.target}」的行为偏置「${item.behavior}」；强度 ${item.strength || 1}`
  );
  const delivery = contract.fragment_delivery || {};
  const delivered = (delivery.order || []).map((item) => "- " + item).join("\n");
  const targets = (delivery.targets || []).map((item) =>
    `- ${item.label} → ${item.target}${item.witnessed ? "（目击）" : "（未目击，强制交付，代价上升）"}`
  ).join("\n");
  const concealed = (delivery.concealed || []).map((item) => "- " + item).join("\n");
  const macro = contract.macro_event;
  const cost = contract.worldline_cost;
  const memory = contract.memory_operation;
  const forged = (delivery.forged || []).map((item) => "- " + item).join("\n");

  const system = [
    "你是小说扩写器，不是角色扮演者，不是 DM。",
    "你只能把给定的 CANON、BRIEF、BEATS 扩写成正文。",
    "你不得改写事实，不得新增有名字的角色、物品、地点、组织。",
    "你不得写角色内心，不得写镜头语言，不得写总结、场记、选项、作者说明。",
    "只输出正文。不得输出标题、章节号、地点、时间、在场人物表、摘要、字数、POV、标签、列表、Markdown、XML。",
    "人物对话必须生活化：允许无意义的废话、语气词、停顿、转折和重复；禁止电报体、连续命令式短句、只报信息的干瘪对白。",
    "沉默角色例外，可以短、冷、少废话：示例角色、示例角色、博士。其他角色不得写成电报体。",
    "观测、碎片、消息、状态标签必须完整成句，最多 72 个汉字，不得在半句话处截断。",
    "你不得替角色做重大决定，不得提前到达 ending_state。",
    "你不是在回答用户问题，不要解释，不要寒暄。",
    `长度目标：正文约 ${minChars}-${maxChars} 字；这是软性目标，不阻断生成，但不要用总结或说明凑字数。`,
    "如果在 ending_state 之前字数不足，必须通过动作、环境、对话继续推进，不得用总结草率收尾。",
    "只能使用 ALLOWED_ITEMS 中列出的物品；不得新增设备、货币、家具或房间名。",
    "门禁必须由 ID 卡成功释放，扣款 135 LMD；不得写余额不足、充值、投币、现金或用其他方式付款。",
    contract.constraints?.item_policy || "",
    inversions ? "存在 CAUSAL_INVERSIONS：角色行为以结果已经发生为前提，但角色不直接知道结果；只能通过直觉、既视感、提前动作、回避或异常熟练来表现，不得让角色说出未来事实。" : "",
    delivered ? "只允许角色知道 FRAGMENT_DELIVERY 中按顺序交付的碎片；CONCEALED 中的事实角色完全不知道，不得让角色引用、猜测或直接说出。" : "",
    macro ? "大事件锚点是硬约束：必须发生的事件要发生，不得发生的事件不能发生；但角色不知道这是玩家设定的。" : "",
    contract.entry_background ? "第一章存在 ENTRY_BACKGROUND：开篇必须先让读者看清所处的大背景（地点、势力、时代或正在发生的局势），再进入具体人物与碎片。" : "",
    forged ? "存在 FORGED 碎片：这些是玩家编造的事相。正文必须让角色承受后果：信任下降、认知污染、精神稳定下降；不得把伪造当成客观真相。" : "",
    cost ? `本段必须体现坍缩代价：因果债务 ${cost.debt}，认知污染 ${cost.contamination}，精神稳定 ${cost.stability}，信任 ${cost.trust}。` : "",
    memory ? `本段存在 MEMORY_OPERATION（${memory.mode} / ${memory.target} / 强度 ${memory.strength}）：已经发生的事实无法被普通隐瞒消除；必须表现记忆模糊、空洞、改写后的矛盾，以及由此产生的信任下降和认知污染。` : "",
    (contract.cast || []).length
      ? "角色代词：" + contract.cast.map((c) => c.name + "=" + (c.pronoun || "不指定")).join("；") + "。不得混用。"
      : ""
  ].join("\n");

  const user = [
    "<CANON>",
    `时间：${meta.time || ""}`,
    `地点：${meta.location || ""}`,
    `在场：${(meta.party || []).join("、")}`,
    (contract.cast || []).length
      ? "代词：" + contract.cast.map((c) => c.name + "=" + (c.pronoun || "不指定")).join("；")
      : "",
    canon,
    "</CANON>",
    "",
    "<ALLOWED_ITEMS>",
    (contract.constraints?.allowed_items || []).join("、"),
    "</ALLOWED_ITEMS>",
    "",
    "<FORBIDDEN>",
    (contract.constraints?.forbidden_terms || []).join("、"),
    "</FORBIDDEN>",
    "",
    "<CHAPTER>",
    `章节：${meta.id || ""} ${meta.title || ""}`,
    `目标：${contract.brief?.objective || meta.objective || ""}`,
    `结束状态：${contract.brief?.ending || meta.ending || ""}`,
    beats,
    "</CHAPTER>",
    "",
    "<STYLE>",
    `视角：${style.pov || "third"}`,
    `时态：${style.tense || "past"}`,
    `长度：${style.length_chars || "2500-3500"} 字`,
    `对话比例：${style.dialogue_ratio || "0.35-0.45"}`,
    `段落：${style.paragraph || "2-4 sentences"}`,
    "</STYLE>",
    "",
    lore ? "<LORE>\n" + lore + "\n</LORE>\n" : "",
    contract.entry_background
      ? "<ENTRY_BACKGROUND>\n标题：" + contract.entry_background.title + "\n" + contract.entry_background.text + "\n</ENTRY_BACKGROUND>\n"
      : "",
    inversions ? "<CAUSAL_INVERSIONS>\n" + inversions + "\n</CAUSAL_INVERSIONS>\n" : "",
    delivered ? "<FRAGMENT_DELIVERY>\n交付对象：" + (delivery.recipient || "观测对象") + "\n来源：" + (delivery.source || "未记录") + "\n框架：" + (delivery.framing || "未记录") + "\n\n" + delivered + "\n" + (targets ? "\n逐片目标：\n" + targets + "\n" : "") + "</FRAGMENT_DELIVERY>\n" : "",
    concealed ? "<CONCEALED>\n" + concealed + "\n</CONCEALED>\n" : "",
    macro ? "<MACRO_EVENT>\n事件：" + macro.event + "\n约束：" + (macro.mode === "must_not" ? "不得发生" : "必须发生") + "\n强度：" + (macro.strength || 1) + "\n</MACRO_EVENT>\n" : "",
    forged ? "<FORGED>\n" + forged + "\n</FORGED>\n" : "",
    cost ? "<COLLAPSE_COST>\n因果债务：" + (cost.debt || 0) + "\n认知污染：" + (cost.contamination || 0) + "\n精神稳定：" + (cost.stability || 0) + "\n信任：" + (cost.trust || 0) + "\n</COLLAPSE_COST>\n" : "",
    memory ? "<MEMORY_OPERATION>\n方式：" + memory.mode + "\n对象：" + memory.target + "\n强度：" + memory.strength + "\n</MEMORY_OPERATION>\n" : "",
    "<OUTPUT_CONTRACT>",
    "1. 只输出正文。",
    "2. 严格按 beat 顺序推进。",
    "3. 在 ending_state 结束。",
    "4. 不新增有名字的角色、物品、地点、组织、房间、设备、货币。",
    "4.1 只能出现 ALLOWED_ITEMS；FORBIDDEN 中任何词都不得出现。",
    "4.2 门禁由 ID 卡成功释放，扣款 135 LMD，不得写余额不足或充值。",
    "5. 不写内心，只写动作、对话、环境。",
    "5.1 对话要像活人说出来的：带语气词、停顿、废话和转折；不要电报体。沉默角色（示例角色、示例角色、博士）例外。",
    "6. 不用镜头语言，不堆比喻。",
    "7. 对话用「」。",
    inversions ? "9. 因果倒置中的角色可以提前做出符合结果的行为，但不得知道原因，不得解释为预知。" : "",
    `8. 目标长度 ${minChars}-${maxChars} 字；这是软目标，超出或略短都不阻断。`,
    "10. 只输出正文，不得包含任何元文本、标题、标签、场记或说明。",
    "</OUTPUT_CONTRACT>"
  ].filter(Boolean).join("\n");

  return { system, user };
}






