# @v-model/framework

通用游戏运行时。  
不含角色、物品、剧情、世界书、UI 主题。

## 只负责

```text
WorldState
Actor / Object / Place
Condition
Effect
Action
Check
Time / Event
ActionCard
ViewModel
```

## 不负责

```text
渲染
样式
AI
ST
世界书
存档
内容
```

## 最小用法

```js
import {
  createWorld,
  buildViewModel,
  resolveAction
} from "./src/index.js";

const state = createWorld({
  time: 480,
  actors: [
    { id: "a", name: "Actor A", tags: ["player"], stats: { health: 10 } },
    { id: "b", name: "Actor B", stats: { health: 8 } }
  ]
});

const actions = [{
  id: "aid",
  label: "Aid",
  time: 3,
  target: { kind: "actor" },
  effects: [
    { op: "stat", who: "target", key: "health", delta: 1 }
  ]
}];

const vm = buildViewModel(state, actions, "a");
const result = resolveAction(state, actions, {
  actorId: "a",
  actionId: "aid",
  target: { kind: "actor", id: "b" }
});
```

## 模块

```text
state.js       世界、角色、物件、地点
conditions.js  all / any / not / stat / tag / flag / item / condition
effects.js     stat / resource / flag / condition / item / log / event
checks.js      none / d12 / 自定义
time.js        分钟、时钟、事件
actions.js     行动定义、目标、可用性、结算、行动卡
view-model.js  只读表现数据
```

## 边界

```text
数据定义行动
JS 结算
UI 只读 ViewModel
AI 只能在边界外提议
```

## 素材与模型接口

```text
createHttpProvider()
  listCharacters / uploadCharacter / deleteCharacter
  listWorldbooks / getWorldbook / importWorldbook / deleteWorldbook
  listModels / selectModel
```

内容包只引用 assetId。  
图片、世界书正文和模型配置不进入规则层。

## 测试

```bash
node --test packages/framework/tests/framework.test.js
```
