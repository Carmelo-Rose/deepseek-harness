# @deepseek-ai/dsh-tool-image-to-prompt

[English](README.md) | 中文

面向模型的 `image_to_prompt` 工具：通过调用可配置的 OpenAI 兼容视觉端点，把图片 URL 反推为描述其主体、风格、构图、光影、色调与镜头/质感的中文文生图提示词。它是一个独立的单一职责工具插件（不设能力 seam）：厂商调用直接写在本包的 `execute()` 内，形态与 [`dsh-web-search-exa`](../../web/web-search-exa/README.md) 一致。反推指令固定且始终为中文。

## 工具

| 工具 | 参数 | 行为 |
|---|---|---|
| `image_to_prompt` | `imageUrl`（必填字符串），`focus`（可选字符串，如 光影、材质、构图） | 把图片发送给配置的视觉模型，返回一段中文文生图提示词字符串。提供 `focus` 时会在指令末尾追加一行「特别侧重」。 |

## 配置

| 键 | 默认值 | 含义 |
|---|---|---|
| `baseUrl` | `https://dashscope.aliyuncs.com/compatible-mode/v1` | OpenAI 兼容的视觉端点基础 URL；会自动追加 `/chat/completions`。 |
| `apiKeyEnv` | `VISION_API_KEY` | 存放视觉 API key 的环境变量名。未设置或为空会在发出任何请求前提前失败。 |
| `model` | `qwen-vl-max` | 反推提示词请求所使用的视觉模型名。 |
| `maxTokens` | `1024` | 生成提示词的完成 token 上限。 |
| `timeoutMs` | `120000` | 协作式工具调用预算（毫秒），作为 `ToolDefinition.timeoutMs` 附加。 |

```yaml
- id: tool-image-to-prompt
  name: '@deepseek-ai/dsh-tool-image-to-prompt'
  config:
    baseUrl: https://dashscope.aliyuncs.com/compatible-mode/v1
    apiKeyEnv: VISION_API_KEY
```

## 模型体验

### 工具 schema

#### 模型看到的内容

模型会看到生成的 [`image_to_prompt` schema](../../../docs/tool-catalog.md#deepseek-aidsh-tool-image-to-prompt)。

#### Token 影响

工具已注册且未被限定范围时，每次请求产生固定的 schema 开销。

#### KV 缓存影响

schema 不变时前缀稳定。配置驱动的 `timeoutMs` 变更或插件生命周期变化，可能从首个变化的 schema token 起使复用失效。

### 工具结果

#### 模型看到的内容

调用成功时返回反推得到的提示词纯文本（`render` 投影）。API key 缺失、厂商返回非 2xx 状态、响应体不可处理或非法 JSON、或完成内容为空时返回 `Error: <message>`，注册表将该调用标记为 `isError`。abort 原样抛出，因此取消不会被改写成厂商故障。请求设置 `redirect: 'error'`，使重定向的厂商端点直接失败，而不是静默跟随。

#### Token 影响

只有被保留的结果或错误会增加 token；在压缩前会被重新发送。

#### KV 缓存影响

仅追加；结果紧跟在可复用的请求前缀之后，不会使已有的 KV 缓存条目失效。

## 已知限制与待办事项

- **仅 URL**：工具接受用户已提供的图片 URL，从不向用户索取 URL，也不读取本地文件。
- **单条中文提示词**：指令始终产出一条中文文生图提示词；不输出英文版本，也不附带额外解释。
