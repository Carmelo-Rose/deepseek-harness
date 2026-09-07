---
description: "面向 video_to_prompt 的浏览器 composer chip：在 dsh-web-app 对话输入框里准备一条视频反推请求，由用户粘贴视频链接或本地路径。"
kind: "package-reference"
---

# @deepseek-ai/dsh-ui-video-to-prompt

[English](README.md) | 中文

## 概述

视频反推 chip 为 Web 用户提供一条通往 `video_to_prompt` 工具的快捷路径。选择 **视频反推** 会把一条可直接发送的请求写进 composer——文案结尾停在「视频地址或本地路径：」，光标正好落在填来源的位置——并保持该工具处于选中状态；用户输入或粘贴链接后照常发送。与图片版不同，这个 chip 从不打开 composer 的文件选择器：附件层只接受图片与纯文本，视频只能以文本形式到达。chip 自身不提交消息，也不调用厂商。请在提供对话工具行的 Web 客户端里，与 `@deepseek-ai/dsh-tool-video-to-prompt` 一起组合使用。不发布运行时不变式伴生入口；该包只拥有一个可释放的浏览器 slot 注册，没有 Host 事件或可变数据关系。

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

客户端入口注册语言字典，以及一个 order 为 51 的 `conversation.input.left` 列表项，紧跟在图片 chip 之后。空闲态分段通过 `inputActions.setDraft()` 写入本地化请求文案，并设置共享的 composer 工具焦点。它刻意不调用工具行的 `pickAttachments()` owner prop——composer 收不了视频文件，打开选择器只会把用户带进死路。聚焦态使用共享的 `ModeChip` 切换与退出控件；不持久化任何状态，也不提交消息。

</details>

-----

<a id="further-exploration"></a>
## 延伸阅读

- [`video_to_prompt` 工具](../tool-video-to-prompt/README.zh.md) —— 面向模型的 schema、omni 请求与内嵌体积上限
- [`ui-image-to-prompt`](../ui-image-to-prompt/README.zh.md) —— 图片版，它会打开文件选择器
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

- **视频来源靠输入，不靠附件**：chip 只负责起草请求，链接或路径必须由用户自己提供，因为 `intake-files.ts` 只接受图片与纯文本。要接受视频意味着同时扩宽附件准入、队列坞与 wire 协议——那是另一次改动。在那之前，本 chip 比图片 chip 少走完一个手势。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>面向维护者的工作上下文——点击展开</summary>

`ctx.conversation.toolFocus` 决定本 chip 是否被选中。请把草稿文案与其他所有用户可见字符串保留在 `src/client/locales.ts` 里；用户可以在提交前编辑本地化草稿。草稿刻意以分隔符结尾，让用户输入的来源读起来是这句话的延续。

如果将来 composer 支持视频准入，本 chip 会加上 `pickAttachments()` 调用，届时首先要重新审视的就是测试里那条「从不打开文件选择器」的断言。

</details>
