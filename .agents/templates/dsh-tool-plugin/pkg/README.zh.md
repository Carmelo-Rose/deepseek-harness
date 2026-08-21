# @deepseek-ai/dsh-tool-__PKG__

[English](README.md) | 中文

<一句话概括面向模型的 `__TOOL__` 工具。调用外部服务的工具需说明厂商调用直接写在本包的 `execute()` 内（独立的单一职责工具插件，不设 capability seam）并指明端点形态，形态参考 [tool-image-to-prompt](../../media/tool-image-to-prompt/README.zh.md)。>

## 工具

| 工具 | 参数 | 行为 |
|---|---|---|
| `__TOOL__` | <参数及其必填/可选状态与含义> | <工具如何使用参数并返回什么> |

## 配置

<当 `Config` 为空时：「`__TOOL__` 不需要配置。」否则列出每个 `baseUrl` / `apiKeyEnv` / `model` / `timeoutMs` 风格字段的键/默认值/含义表。>

## 模型体验

### 工具 schema

#### 模型看到的内容

添加生成的 [`__TOOL__` schema](../../../docs/tool-catalog.md#deepseek-aidsh-tool-__PKG__) 链接，并说明该处未包含的增量。

#### Token 影响

工具已注册且未被限定范围时，每次请求产生固定的 schema 开销。

#### KV 缓存影响

schema 不变时前缀稳定。请说明哪些由包控制的变更（例如配置驱动的 `timeoutMs` 或插件生命周期）可能从首个变化的 schema token 起使复用失效。

### 工具结果

#### 模型看到的内容

<说明成功返回值的 `render` 投影、产生 `Error:` 与 `isError` 的失败模式，以及是否将 abort 原样抛出从而不被改写成厂商故障。>

#### Token 影响

只有被保留的结果或错误会增加 token；在压缩前会被重新发送。

#### KV 缓存影响

仅追加；结果紧跟在可复用的请求前缀之后，不会使已有的 KV 缓存条目失效。

## 已知限制与待办事项

- **<面向消费者的缺口>** — <缺失的具体操作或情况、其后果以及任何维护者约束>。