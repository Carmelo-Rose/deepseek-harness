---
description: "image_to_prompt 的浏览器输入框 chip：它会在 dsh-web-app 对话输入区为已附图片准备反推提示词请求。"
kind: "package-reference"
---

# @deepseek-ai/dsh-ui-image-to-prompt

[English](README.md) | 中文

## 概述

图片反推 chip 为 Web 用户提供从已附图片到 `image_to_prompt` 工具的快捷路径。选择**图片反推**会把可直接发送的请求写入输入框、打开输入框的文件选择器，并保持该工具选中；用户选好图片后照常发送。这个 chip 不会提交消息，也不会自行调用厂商。把它与 `@deepseek-ai/dsh-tool-image-to-prompt` 一同组合到提供对话工具行的 Web 客户端中。 不发布运行时不变式伴生入口；该包只拥有一次性的浏览器槽位注册，没有 Host 事件或可变数据关系。

## 目录

- [使用此包](#use-this-package)
- [了解实现](#understand-the-implementation)
- [延伸阅读](#further-exploration)
- [模型体验](#model-experience)
- [已知限制与待办事项](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

-----

<a id="use-this-package"></a>
## 使用此包

在同一个 Web 组合中挂载 Host 工具与此浏览器包；`dsh-web-app` 默认这样做。

### 何时选择

当 Web 组合公开 `image_to_prompt` 且需要显式的输入框快捷入口时选择此包。该 chip 仅准备用户消息，因此没有 Host 工具的组合必须省略它，不能展示无法完成的操作。

-----

<a id="understand-the-implementation"></a>
## 了解实现

<details>
<summary>实现细节——点击展开</summary>

客户端入口注册 locale 字典与一个 `conversation.input.left` 列表项。闲置 segment 通过 `inputActions.setDraft()` 写入本地化的反推请求，设置共享的 composer tool focus，并调用工具行的 `pickAttachments()` owner prop，让输入框自己的文件选择器在这次点击手势内打开。聚焦后的展示使用共享的 `ModeChip` 切换与退出控件。取消文件选择器时，模式和已写入的请求保持不变。退出时，仅当草稿仍与该请求完全一致才通过 `inputActions.setDraft('')` 清空，这样被放弃的请求不会残留在持久化的 Conversation 草稿里，用户编辑过的文本则保持原样。退出时还会通过 `pickAttachments()` 回报的 `remove()`，移除这个模式自己的选择器带入、且仍在输入框里的图片；用户通过其他方式添加的附件保持不变。除了这些选中附件的 id，chip 自身不保存状态，也不提交消息。

</details>

-----

<a id="further-exploration"></a>
## 延伸阅读

- [`image_to_prompt` 工具](../tool-image-to-prompt/README.zh.md) — 面向模型的 schema 与视觉请求
- [Web 客户端 slots](../../../docs/subsystems/slots.zh.md) — `conversation.input.left` 扩展点
- [Web 客户端架构](../../../docs/subsystems/web-client.zh.md) — 浏览器插件组合与数据所有权

-----

<a id="model-experience"></a>
## 模型体验

间接地，经由用户可能发送的普通输入框草稿；工具 schema 和结果由 `dsh-tool-image-to-prompt` 持有。

#### KV 缓存影响

在用户发送草稿前没有影响；发送后普通用户消息会追加到请求历史。

<a id="known-limitations-and-deferred-work"></a>
## 已知限制与待办事项

- **添加图片仍是用户操作**：chip 会打开输入框的文件选择器，但不会替用户选文件；用户仍需在发送前选好图片，工具才可以使用最近的会话附件。输入框拒绝附件时（子代理席位、锁定态）不会打开选择器。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者的工作上下文——点击展开</summary>

`ctx.conversation.toolFocus` 持有此 chip 是否被选中。把草稿和其他可见文案留在 `src/client/locales.ts`；用户可以在提交前编辑本地化草稿。

</details>
