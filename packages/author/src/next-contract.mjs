function unique(list) {
  return Array.from(new Set(list.filter(Boolean)));
}

export function buildNextContract(prevContract, prevChapter, save, nextId, playerPrompt = "", observations = [], causalInversions = [], packet = {}) {
  const prevMeta = prevContract.meta || {};
  const prevState = save.state || {};
  const direction = String(playerPrompt || "").trim();
  const previousEnd = prevChapter.meta.ending || prevMeta.ending || "未记录";
  const cleanFacts = (prevContract.canon || []).filter((line) => !String(line).startsWith("前章结束"));
  const inheritedFacts = unique([
    ...cleanFacts,
    ...(prevState.facts || []).filter((line) => !String(line).startsWith("前章结束")),
    `前章结束：${previousEnd}`,
    direction ? `上层叙事给出的下一章方向：${direction}` : ""
  ]);

  const anchoredTaskIds = (prevState.tasks && prevState.tasks.completed) || [];
  const anchoredTaskNames = (prevChapter.tasks?.list || [])
    .filter((task) => anchoredTaskIds.includes(task.id))
    .map((task) => task.name);
  const observationWeight = observations.reduce((sum, item) => sum + (Number(item.weight) || 1), 0);
  inheritedFacts.push(...[
    observations.length ? `已交付事相（总权重 W${observationWeight}）：${observations.map((item) => `${item.label || item}（W${Number(item.weight) || 1}）`).join(" / ")}` : "",
    (packet.concealed || []).length ? `未交付事相：${packet.concealed.map((item) => item.label || item).join(" / ")}` : "",
    anchoredTaskNames.length ? `已锚定因果：${anchoredTaskNames.join(" / ")}` : "",
    ...causalInversions.map((item) => `因果倒置：${item.effect} 成为 ${item.target} 的行为原因；角色不知道结果，只表现出${item.behavior}。`),
    packet.macroEvent?.event ? `大事件锚点：${packet.macroEvent.event}；${packet.macroEvent.mode === "must_not" ? "不得发生" : "必须发生"}；强度 ${packet.macroEvent.strength || 1}` : "",
    packet.cost ? `坍缩代价：因果债务 +${packet.cost.debt || 0}；认知污染 +${packet.cost.contamination || 0}；精神稳定 ${packet.cost.stability || 0}；信任 ${packet.cost.trust || 0}` : "",
    packet.memoryOperation ? `记忆处理：${packet.memoryOperation.mode} / 对象 ${packet.memoryOperation.target} / 强度 ${packet.memoryOperation.strength}` : ""
  ].filter(Boolean));

  const inheritedItems = (prevState.items || []).map((item) => item.name);
  const allowed = unique([
    ...(prevContract.constraints?.allowed_items || []),
    ...inheritedItems
  ]);

  const statusEvents = (prevState.statuses || []).map((status) => ({
    title: status.title,
    time: status.time || "10:10",
    keywords: ["失温", "指端", "握力", "体温"],
    detect: "如果正文出现持续寒冷、手指发白、握力下降等描写，可记录该状态。",
    default_cause: status.cause || "",
    default_effect: status.effect || ""
  }));

  return {
    meta: {
      ...prevMeta,
      id: nextId,
      title: "视界 " + nextId + " · 雪原之后",
      part: "02",
      time: "10:10",
      absoluteTime: prevMeta.absoluteTime || "AC 1098-12-11 10:10",
      objective: direction ? "按照上层叙事给出的方向推进。" : "离开当前节点，寻找下一处落脚点。",
      ending: "观测将会导致不可逆的坍缩。请慎重决定是否继续。",
      redshift: direction,
      risks: unique(["风雪", "补给不足", ...(prevMeta.risks || []).slice(0, 1)])
    },
    cast: prevContract.cast || [],
    canon: inheritedFacts,
    brief: {
      objective: direction ? "上层叙事方向：" + direction : "离开当前节点，寻找下一处落脚点。",
      beats: [
        { id: "B-01", goal: direction ? "按上层叙事的方向展开行动。" : "离开当前节点，确认下一步目标。", exit: "行动方向确定。" },
        { id: "B-02", goal: "在路上遇到阻碍或代价。", exit: "队伍付出代价，继续前进。" },
        { id: "B-03", goal: "抵达下一个关键节点。", exit: "新的问题出现。" }
      ],
      ending: "观测将会导致不可逆的坍缩。请慎重决定是否继续。",
      direction
    },
    style: prevContract.style || {},
    constraints: {
      ...(prevContract.constraints || {}),
      allowed_items: allowed,
      no_new_items: true
    },
    lore: prevContract.lore || { mode: "manual", entries: [], budget_chars: 1200 },
    item_index: prevContract.item_index || [],
    status_events: statusEvents,
    causal_inversions: causalInversions,
    fragment_delivery: {
      recipient: packet.recipient || "",
      source: packet.source || "",
      framing: packet.framing || "",
      order: (packet.fragments || []).map((item) => item.label || item),
      targets: (packet.fragments || []).map((item) => ({
        label: item.label || item,
        target: item.target || packet.recipient || "",
        witnessed: Array.isArray(item.witnesses) ? item.witnesses.includes(item.target || packet.recipient) : false
      })),
      concealed: (packet.concealed || []).map((item) => item.label || item),
      forged: (packet.fragments || []).filter((item) => item.type === "fabricated").map((item) => item.label)
    },
    worldline_cost: packet.cost || null,
    memory_operation: packet.memoryOperation || null,
    macro_event: packet.macroEvent || null,
    terminal: {
      title: "C2-204 / NEXT",
      lines: [
        "> 目标：废弃补给点",
        "> 携带：上一章遗留物资",
        "> 状态：轻度失温未恢复",
        "> 时间：10:10"
      ]
    },
    ui: {
      log: [
        {
          time: "10:05",
          title: "离开监测站",
          text: "封堵完成，壁炉仍未恢复；队伍进入雪原。"
        }
      ],
      items: prevChapter.items || [],
      tasks: {
        ...(prevChapter.tasks || {}),
        completed: anchoredTaskIds,
        list: (prevChapter.tasks?.list || []).map((task) =>
          anchoredTaskIds.includes(task.id) ? { ...task, status: "已锚定" } : task
        )
      },
      messages: prevChapter.messages || []
    },
    history: [
      {
        title: "视界 " + (prevMeta.id || "001") + " · " + String(prevMeta.title || "前章").split("·").pop().trim(),
        text: prevMeta.ending || "前章结束。"
      }
    ]
  };
}












