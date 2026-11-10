---
description: "面向 video_to_prompt 的浏览器 composer chip：在 dsh-web-app 对话输入框里提供粘贴分享链接与选择本地文件两条入口、一个反推视角菜单，并准备对应的视频反推请求。"
kind: "package-reference"
---

# @deepseek-ai/dsh-ui-video-to-prompt

[English](README.md) | 中文

## 概述


为 Web 用户提供一条从视频直达 `video_to_prompt` 的快捷路径。选择**视频反推**会占住工具行并弹出来源菜单，因为手上是公开链接还是本地文件只有用户自己知道。**选择本地文件**会在这次点击手势内打开 composer 的选择器，使模型拿到执行世界里的路径。**粘贴分享链接**从分享文案里只留下地址，作为 `videoUrl` 写入。第二个菜单说明这条视频属于哪一类，往草拟的请求后面追加一句话，供模型读成 `view` 参数。两条路最后都由用户照常发送；chip 自身不提交消息，也不调用厂商。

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

此 chip 持有焦点时，发送会把 `video_to_prompt` 记录为提示词工具功能，使其已注册的 Host 工具在该轮次可用；Host 功能不可用时会明确拒绝。切换或退出会为后续发送清除这一声明。槽位声明移除或插件卸载时，此入口会释放仍由它持有的会话焦点并清除功能声明；已经切换到另一个入口的会话保留那个入口的焦点与功能声明。

### 何时选择它

当某个 Web 组合暴露了 `video_to_prompt`，并且应当提供一个显式的 composer 快捷入口时，选择本包。chip 只负责准备用户消息，因此没有挂载 Host 工具的组合应当省略它，而不是呈现一个无法完成的操作。

-----

<a id="understand-the-implementation"></a>
## 理解实现

<details>
<summary>实现内部细节——点击展开</summary>

客户端入口注册语言字典，以及一个 order 为 51 的 `conversation.input.left` 列表项，紧跟在图片 chip 之后。空闲态分段只做两件事：接管共享的 composer 工具焦点、打开来源菜单——它刻意不写草稿也不弹任何对话框，这样手上是链接的用户就不会被一个没人要的文件选择器打断。聚焦态是一个 `ModeChip`，它的 target 分段就是该菜单的锚点：文件行在对话框所需的这次点击手势内调用工具行的 `pickAttachments()` owner prop；链接行把菜单行换成粘贴框，粘贴的文本先过 `extractShareUrl()`，再由 `inputActions.setDraft()` 写成请求。选定的来源留在 chip 上，可以不退出模式直接改。第二个 target segment 锚住一个视角菜单——通用、带货口播、纯展示、剧情叙事、教程演示——其行 id 就是工具自己的 `view` 枚举值，因此匹配从不读本地化文本。选中一项会把该视角的那句话追加到草拟的请求后面，并把这个选择显示在 segment 上；chip 从来源文本重新组装而不是追加两遍，会把选来源之前做出的选择留给随后那次来源选择，并且不去动用户已经编辑过的草稿。两个菜单同时只开一个，退出时视角与 chip 的其余状态一起被忘掉。取消文件选择器时，模式和已写入的请求保持不变。chip 会记住自己最后写入的那条请求（文件文案或链接文案）。退出时，仅当草稿仍与这条请求完全一致才通过 `inputActions.setDraft('')` 清空，这样被放弃的请求不会残留在持久化的 Conversation 草稿里，用户编辑过的文本则保持原样。退出时还会通过 `pickAttachments()` 回报的 `remove()`，移除文件行自己带入、且仍在输入框里的视频；用户通过其他方式添加的附件保持不变。除了当前挂载的界面状态，chip 不保存其他状态，也不提交消息。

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

间接通过它准备的用户请求与持有模型可见 schema 和结果的 `video_to_prompt` 工具影响模型。

#### KV Cache 影响

发送会追加用户请求，并使该功能的工具在本轮次可见。记录工具变化的 provider 可能追加工具添加记录，并在轮次结束后的后续请求中追加移除记录；前缀复用遵循[工具运行时](../../core/tools/README.zh.md#model-experience)和 [provider 的工具对话模式](../../llm/llm/README.zh.md#model-experience)。

## 已知限制与待办事项

<a id="known-limitations-and-deferred-work"></a>

- **选文件仍是用户动作**：文件行只负责打开 composer 的文件选择器，不能替用户选文件；用户仍需在发送前选中视频。拒绝附件的 composer（subagent 席位、锁定的输入栏）不会弹出选择器。
- **链接行只负责抽地址**：它从粘贴文本里取出第一个 http(s) URL，并不检查这个地址能不能解析。分享链接究竟能否变成视频字节，是 `video_to_prompt` 工具的答案，以那次调用的错误呈现。
- **内嵌体积上限依然生效**：只要上传接受，多大的视频都能附上，但 `video_to_prompt` 会把文件内嵌成 base64，超过 `maxInlineBase64Bytes`（编码后 10 MiB，约合 7 MiB 视频）就会失败。更大的视频在上传 seam 落地之前仍需走公网链接——见[工具 README](../tool-video-to-prompt/README.zh.md#known-limitations-and-deferred-work)。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>面向维护者的工作上下文——点击展开</summary>

`ctx.conversation.toolFocus` 决定本 chip 是否被选中。请把草稿文案与其他所有用户可见字符串保留在 `src/client/locales.ts` 里；用户可以在提交前编辑本地化草稿。

注意 `intake-files.ts` 导出的 `classifyFiles` 会拒绝视频，但它没有任何调用方：真正生效的准入路径是 `ConversationService.createDrafts`，它把每个非图片文件都变成正在上传的 `kind: 'file'` 草稿。判断 composer 到底收什么之前，请读这条实际路径，而不是那个辅助函数。

不发布运行时不变式伴生入口；该包只拥有一个可释放的浏览器 slot 注册，没有 Host 事件或可变数据关系。

</details>
