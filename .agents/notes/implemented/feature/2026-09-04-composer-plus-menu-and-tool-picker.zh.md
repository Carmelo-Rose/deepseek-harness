# Agent Note: Composer plus menu owns attachment intake, tool entries can open it

Status: implemented

[English](2026-09-04-composer-plus-menu-and-tool-picker.md) | 中文

## Problem

输入框工具行并排放着两个按钮：打开指令菜单的加号，和打开文件选择器的回形针。两个单一用途的按钮占据了 composer-mode chip 同样要争夺的那一行，而这一行正是新会话最先看到的东西。

一个以"一张附图"为全部目的的 composer 工具，没有任何办法索要那张图。`ui-image-to-prompt` 把请求写进草稿后，只能指望用户自己找到回形针，因此这个工具的第一次交互总是停在一条准备了一半的消息上。

## Decision

工具行只以一个加号按钮开场。它的菜单承载附件行与指令行，各自保留原按钮的可用性规则：子代理席位、锁定的输入栏、繁忙的准入阶段，或没有附件服务的组合，都会拒绝附件入口；输入栏锁定时拒绝指令行。只有两行都无法执行时，加号按钮本身才禁用。

`conversation.input.left` 新增 owner props（`ComposerToolOwnerProps`），其中 `pickAttachments()` 打开输入框自己的 file input。InputBar 拥有这个 input、它的 accept 列表，以及背后的校验与提示路径，因此工具条目接入的是同一个入口，而不是另起一套。在与附件行相同的禁用条件下，该调用为空操作。

`ImageToPromptChip` 在接管工具行时调用 `pickAttachments()`，与写入草稿、取得 composer tool focus 一并发生。选择器在浏览器所要求的那次点击手势内打开。它的草稿文案为 `反推这张图片，生成可复用的 AI 生图提示词。`

## Alternatives considered

**保留独立的回形针。** 否决：这一行要与 composer-mode chip 共享，而一个加号已经足以表达"往这条消息里加点东西"。

**给 chip 自己的隐藏 file input。** 否决：草稿附件路径——校验、图片限额、上传队列与提示措辞——属于 InputBar；再加一个 input 只会复制它并逐渐与之偏离。

**把选择器动作加进 `InputActions`。** 否决：`InputActions` 是标准 props 的每个消费者共享的机器状态面，而打开选择器是渲染该 input 的那一个 owner 的 DOM 能力。owner props 本就承载这类值。

**恢复此前的 `conversation.input.plus` 子槽位来放菜单。** 否决：今天没有插件注册到它；等到确有插件需要贡献菜单行时再让它回来。

## Consequences

工具行只显示一个加号，composer 工具一次点击即可完成自己的准备。此前靠回形针与自家 chip 的排序来布置这一行的部署会失去那个位置；菜单顺序现在由 owner 决定。

`conversation.input.left` 条目多收到一个 owner prop，生成的客户端槽位目录已经收录它。忽略该 prop 的既有条目不受影响。

`packages/client/ui-conversation/tests/input-bar.client.spec.tsx` 断言菜单两行、各自的可用性，以及 `pickAttachments()` 会打开 input、并在输入框锁定时拒绝。`packages/media/ui-image-to-prompt/tests/image-to-prompt.client.spec.tsx` 断言 chip 接管工具行时会打开选择器。
