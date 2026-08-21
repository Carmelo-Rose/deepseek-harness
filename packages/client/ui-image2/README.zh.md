# @deepseek-ai/dsh-client-ui-image2

[English](README.md) | 中文

Image2 表面，浏览器半边：keyed `generate_image` 工具卡——摘要行加已落盘图片的画廊（灯箱预览与逐图下载）——经 conversation 服务的会话授权图片解析器渲染。后续切片在 `image2` Host Remote 之上补齐专用 Image2 组图模式（chip、dock、结构化双槽、发送拦截、历史）。

## 槽位

| 槽位 | 种类 | 职责 |
|---|---|---|
| `tool.call.toolview`（key `generate_image`） | keyed | 接管 `generate_image` 调用的通用工具行：running/ok/partial/failed/error/stopped 行状态、已落盘附件画廊、失败槽位列表。 |

画廊只读持久化的 `tool/result.meta`（附件引用；绝无 `data:` URL），经 `ctx.conversation.resolveImage` 解析字节，渲染保持为会话日志的纯投影。

## 模型体验

无——本包是已落盘工具结果之上的浏览器展示层；dsh-tool-generate-image 拥有模型可见的 schema 与结果。

#### KV Cache 影响

无。

## 已知限制与后续工作

- **当前只有画廊**：Image2 组图模式（chip、dock、双槽、发送拦截、历史 sheet）随后续切片交付；本包当前只渲染工具结果画廊。
- **Meta 是唯一事实源**：已落盘结果的 meta 中缺失的图片（窗口截断、畸形条目）不渲染；工具卡绝不回退去猜测附件 id。
- **无流式进度**：工具调用是一次性结算结果；中间槽位状态只在调用结束后出现。
