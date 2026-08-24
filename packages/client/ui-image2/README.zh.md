# @deepseek-ai/dsh-client-ui-image2

[English](README.md) | 中文

Image2 表面，浏览器半边：keyed `generate_image` 工具卡（摘要行、已落盘画廊、灯箱、下载），以及在 Host 挂载 `image2` 时的组图模式 pill、模板卡片轨、结构化双槽、Send 拦截、job Conversation Node、历史 sheet 与反推交接。客户端只通过 `@deepseek-ai/dsh-api-remotes/client` 调用 Remote。

## 槽位

| 槽位 | 种类 | 职责 |
|---|---|---|
| `tool.call.toolview`（key `generate_image`） | keyed | 接管 `generate_image` 调用的通用工具行：running/ok/partial/failed/error/stopped 行状态、已落盘附件画廊、失败槽位列表。 |
| `conversation.input.left` | list | 组图模式 pill：模板 / 比例 / 张数菜单与退出。未组合本嵌套插件时隐藏（Host 未挂 `image2`）。 |
| `conversation.input.dock` | list | 模板卡片轨（UI 默认比例 `9:16`）与历史 sheet。 |
| `conversation.input.attachments` | chain | `owner.presentation.kind` 为 `structured` 时的结构化双槽；否则走默认轨。 |
| `conversation.chat.node`（key `image2-job`） | keyed | 进行中/已结束的 Image2 任务：画廊、灯箱、下载、软停止。 |
| `tool.call.imagePrompt.actions` | list | 「用它生图」：写入 composer 草稿并打开模式；不回填原图。 |

工具卡画廊只读持久化的 `tool/result.meta`（附件引用；绝无 `data:` URL），经 `ctx.conversation.resolveImage` 解析字节。Job Node 回放可忽略的 `image2/job-*` 检查点。模式状态按会话持久化为 `dsh.image2.mode`。模式打开时 Send 调用 `remote.image2.generate`，不进入 agent loop。

## 模型体验

无——本包是已落盘工具结果与可忽略 Image2 job 事件之上的浏览器展示层；Host 面由 dsh-tool-generate-image 与 dsh-image2-mode 拥有。

#### KV Cache 影响

无。

## 已知限制与后续工作

- **工具卡以 meta 为唯一事实源**：已落盘结果的 meta 中缺失的图片（窗口截断、畸形条目）不渲染；工具卡绝不回退去猜测附件 id。
- **工具调用没有流式进度**：聊天工具是一次性结算结果；实时槽位状态属于 Image2 job Node。
- **历史是工作区级的**：删除 Session 不会级联清理 Image2 历史行。
- **不做商品套图 / 主体库 / seed / negative / 工具 schema 里的 `templateId`**：模板只在本客户端编译。
