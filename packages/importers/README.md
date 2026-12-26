# @v-model/importers

ST Worldbook / Character Card → V-model 模板。

## 支持

```text
ST Worldbook JSON
  entries 对象
  entries 数组

ST Character Card
  chara_card_v2 JSON
  嵌入 chara 数据的 PNG
  character_book
```

## 输出

```text
character
world
location
faction
item
weapon
ability
event
relation
lore
```

## 模板

人物：

```text
name aliases role tags summary description
appearance personality background motivation
goals fears secrets voice mannerisms
abilities equipment relations knowledge inventory
narrative state portraitAssetId source
```

世界：

```text
name summary description setting rules
geography history cultures themes tone conflicts
factions locations timeline
```

地点 / 阵营 / 物品 / 武器 / 能力 / 事件 / 关系 / 杂项  
都有独立模板和必填字段。

## Core + Addon 转换

```js
import { convertDraft } from "./src/index.js";

const card = convertDraft(draft);
// card.core
// card.addon.pack.stats
// card.addon.values
```

```text
Core：所有世界通用
Addon：从来源实时提取，不穷举题材
```

附加数值必须符合 `StatDefinition` 口径。

## 边界

```text
不从散文猜数值
damage / range / cost / cooldown 等保持 null
低置信度条目标记 unresolved
只生成草稿
不自动写库
```

## 用法

```js
import { parseStWorldbook, parseCharacterCard } from "./src/index.js";

const book = parseStWorldbook(json, { name: "book", bookId: "book" });
const card = parseCharacterCard(cardJson);
```

## 测试

```bash
node --test packages/importers/tests/importers.test.js
```
