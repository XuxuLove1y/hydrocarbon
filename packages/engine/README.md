# @v-model/engine

## 职责

- 按真实渲染高度分页
- 块不丢失
- 状态卡、对话不拆
- 输出 Page[]

## 不负责

- 渲染
- 样式
- ST
- 模型

## 用法

```js
const pages = VModelEngine.paginate(blocks, measure, {
  maxHeight: 180,
  maxChars: 360
});
```

`measure` 由宿主提供：

```js
function measure(candidate) {
  render(candidate);
  return measureEl.scrollHeight;
}
```

## 输出

```js
{
  blocks: [],
  chars: 0,
  height: 0,
  oversized: false
}
```
