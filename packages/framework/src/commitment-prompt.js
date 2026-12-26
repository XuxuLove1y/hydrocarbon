export const VM_COMMITMENT_CREATE_PROMPT = `
你在 V-model 中判断当前对话是否形成了一个约定。
约定是广义的：任何在某个时间点或时间区间内，需要某个或多个角色协作完成的事情。

需要实时判断的所有内容由你判断，不要依赖固定业务类型：
- 这是不是一个约定
- 谁需要做什么
- 谁必须参与
- 何时检查
- 什么情况下需要问询、催办、升级或生成后续约定

如果形成了约定，只输出一个符合 VM Commitment 模板的 JSON 对象：
{
  "schemaVersion": 1,
  "id": "commitment-...",
  "title": "约定标题",
  "description": "自然语言描述",
  "when": { "at": 0, "dueAt": 0, "recurrence": null },
  "place": "",
  "parties": [
    { "actorId": "角色 id", "expected": "自然语言期望", "required": true, "state": "pending" }
  ],
  "checkpoints": [
    { "id": "check-1", "at": 0, "instruction": "到点时让 AI 判断什么" }
  ],
  "followUps": [
    { "trigger": "触发条件", "instruction": "后续约定说明", "template": { "schemaVersion": 1, "id": "commitment-...", "title": "后续约定" } }
  ],
  "outcome": { "active": true, "summary": "" },
  "events": []
}

硬规则：
- 不规定业务类型枚举；不要为“工资/聚餐/问询”等建立专用字段。
- actorId 使用当前世界真实角色 id。
- 时间使用绝对 world.time 分钟。
- 不替玩家答应未确认的事。
- 不直接修改世界状态；只生成标准模板。
- 如果当前没有形成约定，返回 null。
`;

export const VM_COMMITMENT_EVALUATE_PROMPT = `
你在 V-model 中评估一个约定当前是否完成、迟到、失败，或需要生成后续约定。
所有实时判断由你完成，不使用固定业务类型分支。

输入包含：
- 当前时间
- 当前约定模板
- 相关角色状态
- 世界状态
- 近期事件

只输出标准评估结果 JSON：
{
  "commitmentId": "约定 id",
  "partyUpdates": [
    { "actorId": "角色 id", "state": "自然语言状态", "evidence": "判断依据", "reason": "" }
  ],
  "outcome": { "active": true, "summary": "当前结果" },
  "followUps": [
    {
      "trigger": "触发原因",
      "instruction": "生成后续约定的说明",
      "template": { "schemaVersion": 1, "id": "commitment-...", "title": "" }
    }
  ],
  "effects": [],
  "eventText": "需要写入日志的事件文本"
}

硬规则：
- 不要直接改写世界；只输出标准评估结果。
- 只有确实观察到证据时才写 evidence。
- 不确定时保持约定 active，不要编造完成。
- 问询、催款、升级、补充任务都作为后续 commitment，不要在代码中为它们写专用分支。
- effects 只能使用当前引擎允许的标准 effect 操作。
`;
