---
description: "浏览器半边 Image2 表面：generate_image 工具卡、带模板/比例/张数分段的组图工具 chip、结构化双槽，以及任务历史弹窗。"
kind: "package-reference"
---
# @deepseek-ai/dsh-client-ui-image2

[English](README.md) | 中文

## 概述

Image2 表面，浏览器半边：keyed `generate_image` 工具卡（摘要行、已落盘画廊、灯箱、下载），以及在 Host 挂载 `image2` 时的组图工具 chip、模板卡片轨、结构化双槽、Send 拦截、job Conversation Node、历史弹窗与反推交接。客户端只通过 `@deepseek-ai/dsh-api-remotes/client` 调用 Remote。工具卡只读持久化的 `tool/result.meta`，绝不回退去猜测附件 id。 不发布运行时不变式伴生入口；该插件拥有的槽位注册与按会话视图状态由同一批 effect 释放器回收，画廊读取的仍是 Host 已持有的、耐久的工具结果元数据或 Image2 任务快照。

## 目录

- [使用本包](#use-this-package)
- [理解实现](#understand-the-implementation)
- [延伸阅读](#further-exploration)
- [模型体验](#model-experience)
- [已知限制与后续工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

-----

<a id="use-this-package"></a>
## 使用本包

在 Web 组合中挂载客户端插件。`generate_image` 工具卡无条件注册；组图工具 chip 与 dock 需要 Host 挂载 `image2` 以及共享的 locale 基础设施。

### 何时选用

当会话需要带模板/比例/张数控制并持久化任务历史地生成和查看图片时，选择 Image2。聚焦态 chip 在为 Image2 会话取代普通附件 Rail 组合；未组合嵌套插件时，web shell 仍通过工具卡渲染已结算的 `generate_image` 结果。

-----

<a id="understand-the-implementation"></a>
## 理解实现

<details>
<summary>实现内部 — 点击展开</summary>

| 槽位 | 种类 | 职责 |
|---|---|---|
| `tool.call.toolview`（key `generate_image`） | keyed | 接管 `generate_image` 调用的通用工具行：running/ok/partial/failed/error/stopped 行状态、已落盘附件画廊、失败槽位列表。 |
| `conversation.input.left` | list | 组图工具 chip，基于共享的 `ModeChip` 原语：空闲时是单段；聚焦时带模板目标段、比例与张数参数段，以及共享的切换工具与退出控件。未组合本嵌套插件时不存在（Host 未挂 `image2`）。 |
| `conversation.input.dock` | list | 模板卡片轨（UI 默认比例 `9:16`）与历史弹窗，在本工具持有输入框焦点期间显示。 |
| `conversation.input.attachments` | chain | `owner.presentation.kind` 为 `structured` 时的结构化双槽；否则走默认轨。 |
| `conversation.chat.node`（key `image2-job`） | keyed | 进行中/已结束的 Image2 任务：画廊、灯箱、下载、软停止。 |
| `tool.call.imagePrompt.actions` | list | 「用它生图」：写入 composer 草稿并打开模式；不回填原图。 |

工具卡画廊只读持久化的 `tool/result.meta`（附件引用；绝无 `data:` URL），经 `ctx.conversation.resolveImage` 解析字节。Job Node 回放可忽略的 `image2/job-*` 检查点。「模式是否开启」由 `ctx.conversation.toolFocus` 拥有，不再由本包 store 保存；按会话持久化的 `dsh.image2.mode` 只保存模式运行所需的设置（模板、比例、张数）。模式打开时 Send 调用 `remote.image2.generate`，不进入 agent loop。

</details>

-----

<a id="further-exploration"></a>
## 延伸阅读

- [`generate_image` 工具](../../media/tool-generate-image/README.zh.md) — 面向模型的 schema 与 Host 结果契约
- [Image2 模式 Host Remote](../../media/image2-mode/README.zh.md) — `image2` Host Remote 与任务生命周期
- [locale-owned client UI copy](../../../.agents/notes/implemented/architecture/2026-08-23-locale-owned-client-ui-copy.zh.md) — 本表面文案如何接入 `t` 座位

-----

<a id="model-experience"></a>
## 模型体验

无——本包是已落盘工具结果与可忽略 Image2 job 事件之上的浏览器展示层；Host 面由 dsh-tool-generate-image 与 dsh-image2-mode 拥有。

#### KV Cache 影响

无。

## 已知限制与后续工作

<a id="known-limitations-and-deferred-work"></a>
- **工具卡以 meta 为唯一事实源**：已落盘结果的 meta 中缺失的图片（窗口截断、畸形条目）不渲染；工具卡绝不回退去猜测附件 id。
- **工具调用没有流式进度**：聊天工具是一次性结算结果；实时槽位状态属于 Image2 job Node。
- **历史是工作区级的**：删除 Session 不会级联清理 Image2 历史行。
- **不做商品套图 / 主体库 / seed / negative / 工具 schema 里的 `templateId`**：模板只在本客户端编译。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者工作上下文 — 点击展开</summary>

模板应用、草稿序列化与反推交接位于 `src/client` 的 store 与 composer 胶水层，而开启模式是一次输入框工具焦点申请（`setFocus`）；keyed 工具卡与画廊是基于持久化结果元数据的纯展示。locale 键从 `image2` 命名空间解析；保持 `zh` 词典为键集事实来源，`en` 词典为完整镜像。

</details>