# @v-model/model

模型适配层。

- DeepSeek
- Gemini
- Mock
- 本地正文导入

只做请求和结果，不存章节，不碰 UI。

## 环境变量

```text
DEEPSEEK_API_KEY
DEEPSEEK_MODEL=deepseek-flash
DEEPSEEK_BASE_URL=https://api.deepseek.com

GEMINI_API_KEY
GEMINI_MODEL=gemini-2.5-flash
```

API Key 不提交到仓库。

## 接口

```ts
interface ModelAdapter {
  id: string;
  complete(input: {
    system: string;
    user: string;
    signal?: AbortSignal;
  }): Promise<string>;
}
```
