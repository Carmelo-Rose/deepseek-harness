---
description: "面向模型的 `image_to_prompt` 工具：经可配置的 OpenAI 兼容视觉端点，把图片反推为中文文生图提示词，供选择或配置提示词生成的用户与维护者阅读。"
kind: "package-reference"
---

# @deepseek-ai/dsh-tool-image-to-prompt

[English](README.md) | 中文

面向模型的 `image_to_prompt` 工具：通过调用可配置的 OpenAI 兼容视觉端点，把图片 URL 反推为描述其主体、风格、构图、光影、色调与镜头/质感的中文文生图提示词。它是一个独立的单一职责工具插件（不设能力 seam）：厂商调用直接写在本包的 `execute()` 内，形态与 [`dsh-web-search-exa`](../../web/web-search-exa/README.zh.md) 一致。反推指令固定且始终为中文。

## 概述


把 `image_to_prompt` 工具交给模型：一次调用把一张图片——URL、data URL 或会话中最近一张用户附件——反推为一段始终为中文的文生图提示词，覆盖主体、风格、构图、光影、色调与镜头或质感。配置可指向任意 OpenAI 兼容视觉端点；可选的 `focus` 会在固定指令末尾追加一行「特别侧重」。当模型需要描述一张既有图片以便重新生成时使用它；它返回纯文本，会话模型可以直接输出。

## 目录

- [工具](#tool)
- [配置](#config)
- [模型体验](#model-experience)
- [已知限制与待办事项](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

-----

<a id="tool"></a>
## 工具

| 工具 | 参数 | 行为 |
|---|---|---|
| `image_to_prompt` | `imageUrl`（可选 http(s) 或 data URL），`focus`（可选字符串，如 光影、材质、构图） | 把图片发送给配置的视觉模型，返回一段中文文生图提示词字符串。省略 `imageUrl` 时，通过 `ctx.attachments` 读取会话中最近一张用户附件，并作为 data URL 发送。提供 `focus` 时会在指令末尾追加一行「特别侧重」。 |

-----

<a id="config"></a>
## 配置

| 键 | 默认值 | 含义 |
|---|---|---|
| `toolFeature` | 省略 | 仅在请求携带匹配功能标记的 Agent Turn 中启用宿主注册；省略时按普通工具注册。 |
| `baseUrl` | `https://ark.cn-beijing.volces.com/api/v3` | OpenAI 兼容的视觉端点基础 URL；会自动追加 `/chat/completions`。 |
| `apiKey` | 省略 | 字面量视觉 API key。非空值优先于 `apiKeyEnv`；否则读取 `$apiKeyEnv`，其为空时会在请求厂商前失败。 |
| `apiKeyEnv` | `VISION_API_KEY` | 存放视觉 API key 的环境变量名。 |
| `model` | `doubao-seed-1-6-vision-250815` | 反推提示词请求所使用的视觉模型名。 |
| `maxTokens` | `1024` | 生成提示词的完成 token 上限。 |
| `timeoutMs` | `120000` | 协作式工具调用预算（毫秒），作为 `ToolDefinition.timeoutMs` 附加。 |

```yaml
- id: tool-image-to-prompt
  name: '@deepseek-ai/dsh-tool-image-to-prompt'
  config:
    baseUrl: https://ark.cn-beijing.volces.com/api/v3
    model: doubao-seed-1-6-vision-250815
```

-----

<a id="model-experience"></a>
## 模型体验

### 工具 schema

#### 模型看到的内容

模型会看到生成的 [`image_to_prompt` schema](../../../docs/tool-catalog.zh.md#deepseek-aidsh-tool-image-to-prompt)。配置 `toolFeature` 后，仅请求选中的 Agent Turn 可见此 schema；普通输入、Turn 结束和卸载会撤销访问。参见[功能工具注册](../../core/tools/README.zh.md)。

#### Token 影响

工具已注册且未被限定范围时，每次请求产生固定的 schema 开销。

#### KV 缓存影响

schema 不变时前缀稳定。配置驱动的 `timeoutMs` 变更或插件生命周期变化，可能从首个变化的 schema token 起使复用失效。

### 工具结果

#### 模型看到的内容

调用成功时返回反推得到的提示词纯文本（`render` 投影）。agent loop 随后继续，会话对话框模型可以把这段提示词作为最终答复输出；工具描述要求模型把它包进 Markdown 代码块，使 web 客户端显示一键复制控件。持久化的 `tool/result.meta` 与 generic 结果卡片只携带这段提示词，不会写入用于拉取会话附件的厂商 `data:` URL。API key 缺失、厂商返回非 2xx 状态、响应体不可处理或非法 JSON、或完成内容为空时返回 `Error: <message>`，注册表将该调用标记为 `isError`，会话模型可以继续。abort 原样抛出，因此取消不会被改写成厂商故障。请求设置 `redirect: 'error'`，使重定向的厂商端点直接失败，而不是静默跟随。

#### Token 影响

只有被保留的结果或错误会增加 token；在压缩前会被重新发送。

#### KV 缓存影响

仅追加；结果紧跟在可复用的请求前缀之后，不会使已有的 KV 缓存条目失效。

<a id="known-limitations-and-deferred-work"></a>
## 已知限制与待办事项

- **会话附件或可抓取 URL**：省略 `imageUrl` 时使用派生会话历史中最近一张用户附件。显式 `imageUrl` 必须是 http(s) 或 data URL；本地文件系统路径会被拒绝。发给厂商的 `data:` URL 仅用于本次请求，不会写入会话事件。
- **单条中文提示词**：指令始终产出一条中文文生图提示词；不输出英文版本，也不附带额外解释。
- **必须配置凭据**：`apiKey` 或配置的 `$apiKeyEnv` 必须非空；两者都不可用时，工具会在联系视觉端点前失败。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者的工作上下文——点击展开</summary>

本包是一个独立的单一职责工具（不设能力 seam）：厂商调用直接写在本包的 `execute()` 内，形态仿照 `dsh-web-search-exa`。保持反推指令及其可选 `focus` 后缀为中文，并与随附的默认模型保持同步。

不发布运行时不变式伴生入口；该包只注册一个无状态工具，除工具 registry 自身的契约外没有独立的事件序列或可变数据关系。

</details>
