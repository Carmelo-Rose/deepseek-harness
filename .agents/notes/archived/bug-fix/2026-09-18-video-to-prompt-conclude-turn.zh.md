# Agent Note: 视频反推在工具卡片处结束轮次

Status: implemented
Archived: 2026-09-25

[English](2026-09-18-video-to-prompt-conclude-turn.md) | 中文

## 问题

成功的 `video_to_prompt` 调用会让 agent 循环继续跑。工具描述要求会话模型只回一句短说明、不要复述，因为 Web 卡片已经呈现逐镜表、总结和可复用提示词。那句话是提示词，不是强制：在 `session-a87b9ae3-c7e0-4efe-abaa-be45df8184b1` 上，`doubao-seed-evolving` 又开了一步，把完整双语拉片重写在结构化卡片下面（652 个输出 token）。

`render` 仍把厂商全文交给下一次请求，用户原话又点名拉片和提示词，所以后续步骤既看得到原文，也有理由再抄一遍。

## 决策

`packages/media/tool-video-to-prompt` 在厂商补全成功后调用 `exec.concludeTurn()`。结构化卡片就是这一轮给用户看的结果。抛错仍是 `isError` 且不结束轮次，会话模型可以转述错误。工具描述删掉「只回一句」的成功后指令，因为成功不再有后续步骤；失败转述那句保留。

渲染后的分析仍留在会话日志里，之后的用户轮次仍能读到。

## 备选方案

- **保留后续步骤，加强描述，或把 `render` 收成一行摘要。** 否决。提示词过滤不是强制，已记录的会话在全文仍在上下文时就忽略了现有那句。把 `render` 收短也会让之后的追问轮次看不到拉片。
- **仍多一次会话模型请求，只为那句真正的一句话收尾。** 否决。卡片已经展示镜头数和风格；多出来的那次请求就是复述的来源。
- **由工具把分析写成一条助手会话事件。** 否决，理由与 [image_to_prompt 的对话框回复](2026-08-21-image-to-prompt-dialog-reply.zh.md) 相同：那会捏造会话对话框模型并未产出的模型可见消息。
- **`image_to_prompt` 同样结束轮次。** 否决。图片反推仍需要助手回复里的代码块来复制（[对话框回复](2026-08-21-image-to-prompt-dialog-reply.zh.md)、[可复用输出](../feature/2026-09-06-image-to-prompt-reusable-output.zh.md)）。视频卡片的结构化模块已经自带复制。

## 影响

一次成功的视频反推不再多消耗一次会话模型请求。Web 对话框只显示结构化卡片，不再出现复述气泡。失败仍到达会话模型。`image_to_prompt` 不变。

## 测试

包内单元测试钉住成功结果带 `concludesTurn: true`、厂商失败不带该标记，以及描述不再要求后续一句话。Loader 组合冒烟在组装后的成功路径上报 `concludesTurn: true`。`doc-sync` 从新描述重新生成工具目录。
