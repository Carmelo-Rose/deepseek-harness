---
description: "面向 video_to_prompt 的浏览器 composer chip：在 dsh-web-app 对话输入框里准备一条视频反推请求，并打开文件选择器。"
kind: "package-reference"
---

# @deepseek-ai/dsh-ui-video-to-prompt

[English](README.md) | 中文

## 概述

视频反推 chip 为 Web 用户提供一条从视频通往 `video_to_prompt` 工具的快捷路径。选择 **视频反推** 会把一条可直接发送的请求写进 composer、打开 composer 的文件选择器，并保持该工具处于选中状态；用户选中视频后照常发送。被选中的视频是非图片草稿，composer 在选中时就把它上传，LLM 层再把这个持久引用解析成执行世界里的路径——模型正是把该路径作为 `videoPath` 传入。也可以改为粘贴公开视频直链，因此草稿文案把两条路都点了出来。chip 自身不提交消息，也不调用厂商。请在提供对话工具行的 Web 客户端里，与 `@deepseek-ai/dsh-tool-video-to-prompt` 一起组合使用。不发布运行时不变式伴生入口；该包只拥有一个可释放的浏览器 slot 注册，没有 Host 事件或可变数据关系。

## 目录

- [使用本包](#use-this-package)
- [理解实现](#understand-the-implementation)
- [延伸阅读](#further-exploration)
- [模型体验](#model-experience)
- [已知限制与待办事项](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

-----

<a id="use-this-package"></a>
## 使用本包

在同一个 Web 组合里挂载 Host 工具与本浏览器包；`dsh-web-app` 默认已经这样做。

### 何时选择它

当某个 Web 组合暴露了 `video_to_prompt`，并且应当提供一个显式的 composer 快捷入口时，选择本包。chip 只负责准备用户消息，因此没有挂载 Host 工具的组合应当省略它，而不是呈现一个无法完成的操作。

-----

<a id="understand-the-implementation"></a>
## 理解实现

<details>
<summary>实现内部细节——点击展开</summary>

客户端入口注册语言字典，以及一个 order 为 51 的 `conversation.input.left` 列表项，紧跟在图片 chip 之后。空闲态分段通过 `inputActions.setDraft()` 写入本地化请求文案、设置共享的 composer 工具焦点，并调用工具行的 `pickAttachments()` owner prop，让 composer 自己的文件选择器在这次点击手势内打开。聚焦态使用共享的 `ModeChip` 切换与退出控件；不持久化任何状态，也不提交消息。

</details>

-----

<a id="further-exploration"></a>
## 延伸阅读

- [`video_to_prompt` 工具](../tool-video-to-prompt/README.zh.md) —— 面向模型的 schema、omni 请求与内嵌体积上限
- [`ui-image-to-prompt`](../ui-image-to-prompt/README.zh.md) —— 本 chip 对标的图片版
- [Web 客户端 slots](../../../docs/subsystems/slots.zh.md) —— `conversation.input.left` 扩展点
- [Web 客户端架构](../../../docs/subsystems/web-client.zh.md) —— 浏览器插件组合与数据归属

-----

<a id="model-experience"></a>
## 模型体验

间接影响：通过用户可能发送的普通 composer 草稿；`dsh-tool-video-to-prompt` 拥有工具 schema 与结果。

#### KV Cache 影响

在用户发送草稿之前没有影响；发送之后，普通用户消息追加到请求历史。

## 已知限制与待办事项

<a id="known-limitations-and-deferred-work"></a>

- **选文件仍是用户动作**：chip 只负责打开 composer 的文件选择器，不能替用户选文件；用户仍需在发送前选中视频。拒绝附件的 composer（subagent 席位、锁定的输入栏）不会弹出选择器。
- **内嵌体积上限依然生效**：只要上传接受，多大的视频都能附上，但 `video_to_prompt` 会把文件内嵌成 base64，超过 `maxInlineBase64Bytes`（编码后 10 MiB，约合 7 MiB 视频）就会失败。更大的视频在上传 seam 落地之前仍需走公网链接——见[工具 README](../tool-video-to-prompt/README.zh.md#known-limitations-and-deferred-work)。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>面向维护者的工作上下文——点击展开</summary>

`ctx.conversation.toolFocus` 决定本 chip 是否被选中。请把草稿文案与其他所有用户可见字符串保留在 `src/client/locales.ts` 里；用户可以在提交前编辑本地化草稿。

注意 `intake-files.ts` 导出的 `classifyFiles` 会拒绝视频，但它没有任何调用方：真正生效的准入路径是 `ConversationService.createDrafts`，它把每个非图片文件都变成正在上传的 `kind: 'file'` 草稿。判断 composer 到底收什么之前，请读这条实际路径，而不是那个辅助函数。

</details>
