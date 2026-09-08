# Agent Note: Reverse-prompt tool rows stay outside the Turn fold

Status: implemented

[English](2026-09-07-reverse-prompt-rows-outside-turn-fold.md) | 中文

## 问题

`cad7b48881`（[可复用的图片反推结果](../feature/2026-09-06-image-to-prompt-reusable-output.zh.md)）把 `image_to_prompt` 的结果操作栏——复制提示词按钮和 `用它生图` 的 Image2 交接——钉在工具行下方，"调用成功即显示，无需展开"。但这一行是一个 `tool-call` Chat Node 座位，而轮次过程折叠（[折叠决策](../../archived/feature/2026-08-14-web-turn-process-folding.md)）会在"N 次工具调用"控件收起时（已结束轮次的默认态）把每个过程成员座位整体折叠（`content-visibility: hidden`、高度 0）。于是这条钉住的操作栏只有展开控件才点得到；而折叠座位的零高度还让操作栏与紧随其后的回复中代码块 sticky 复制横幅相互重叠。`video_to_prompt` 带同样的操作栏，也有同样的问题。

## 决策

`image_to_prompt` 和 `video_to_prompt` 的 `tool-call` 行与系统提示词、turn-tail 行一样，独立于过程折叠。`contract/turn-process.ts` 新增 `isTurnProcessIndependent(node)`：对始终独立的节点种类（`TURN_PROCESS_INDEPENDENT_KINDS`）返回 true，对 wire 名在 `PROCESS_INDEPENDENT_TOOL_NAMES`（`image_to_prompt`、`video_to_prompt`）中的 `tool-call` 也返回 true。它替换掉四处 Chat Node 调用点里裸的 `TURN_PROCESS_INDEPENDENT_KINDS.has(node.kind)` 判断——`ChatNodeSeat` 的成员判定、`turn-process-presentation` 的外部过程检测、以及 `chat-snapshot-builder` 的两处排序判定——因此该行不会成为折叠成员、不会置位 `hasExternalProcess`、按自身 anchor 排序。`updateProcessState` 在累加 `toolCallCount` 时也跳过这些名字，使控件摘要不再统计一条它从不隐藏的行。无论控件是展开、收起还是根本不出现，该行连同钉住的操作栏都在消息流里正常渲染；该行的真实高度也让后面的回复不再与它重叠。

## 备选方案

- **把操作栏提升为回复气泡下方的消息级 footer。** 暂时否决：为了得到座位豁免已能给出的效果，要新开一个 `ui-chat` 消息 footer slot 并跨包接线 `ui-image2`；而且它会丢掉[图片反推结果复制](../feature/2026-08-21-image-to-prompt-output-copy.zh.md)确定下来的"工具结果作为提示词锚点"。保留为后备方案——如果将来操作栏需要贴在回复上而不是行上方。
- **折叠态下把隐藏成员的钉住操作冒泡到控件摘要旁。** 否决为最侵入：给折叠机制加一条"折叠成员遗留操作"的通道，还要动 `docs/architecture.md`。对两个已知工具而言过重。
- **只改 `ChatNodeSeat` 的成员判定，另外三处不动。** 否决：该行会在折叠上独立、却仍被计数、仍能把控件 anchor 拉过去——正是单一 `TURN_PROCESS_INDEPENDENT_KINDS` 集合要避免的不对称。
- **给钉住的操作栏加 `position: relative; z-index: 7` 让它盖住代码横幅。** 否决：只修了绘制顺序，没修零高度重叠，而且按钮仍在一个折叠、被页内查找隐藏的座位里——展开前依然看不见。

## 影响

已结束的 `image_to_prompt` / `video_to_prompt` 轮次无需展开即可看到结果行和钉住的操作。只有一次反推调用的轮次完全不渲染控件（`hasExternalProcess` 保持 false，空的控件座位经 `.flowItem:empty` 收起）；同时还折叠了上下文注入或其他步骤的轮次仍显示控件，但摘要不再统计这次反推调用，因此只折叠上下文的情况读作「已思考」。`TURN_PROCESS_INDEPENDENT_KINDS` 集合仍只按种类；`isTurnProcessIndependent` 是唯一用工具名扩宽它的地方，与 `isSubagentDelegationTool` 对称。`chat-view.client.spec.tsx` 覆盖了带 `image_to_prompt` 调用的折叠轮次：其座位不是 `data-turn-process-member`，控件收起时仍可见，且不增加工具调用计数。
