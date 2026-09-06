# Agent Note: 图片反推结果复制

Status: implemented

[English](2026-08-21-image-to-prompt-output-copy.md) | 中文

## 问题

`image_to_prompt` 的结果已经位于通用工具卡的 `OUT` 区域，但卡片没有复制提示词的操作。助手页脚复制的是最终回复全文，可能把提示词标题和其他文案一起复制。

## 决策

`packages/client/ui-tool` 为 `image_to_prompt` 注册 keyed 视图。该视图复用共享 `ToolRow`，为成功且非空的结果在行下方钉住的操作栏里渲染复制操作。操作通过已有的 `writeClipboard` 写入压平后的工具结果文本，并复用现有的本地化复制成功状态。

通用行没有这个操作，因此其输出展示和全局助手消息复制保持不变。运行中或失败的 `image_to_prompt` 调用不显示该操作。同一条钉住的操作栏还承载 `用它生图` 的 Image2 交接——见 [Reusable image-to-prompt output](2026-09-06-image-to-prompt-reusable-output.zh.md)。

## 备选方案

- **给所有通用 `OUT` 区域增加复制：** 否决，因为无关工具会获得复制操作，而不同工具的复制语义和首选文本可能不同。
- **把操作放到助手 Markdown 段落：** 否决，因为助手消息没有携带指向来源工具的持久关联，而工具结果才是规范提示词文本。
- **在 `ToolRow` 内按 `toolName` 分支：** 否决，因为工具专属路由应属于 keyed 视图，共享行保持通用。

## 影响

用户可以从 `image_to_prompt` 行下方钉住的操作栏复制成功的完整工具结果。该操作只影响这个工具，不改变模型请求、会话事件或其他消息和工具视图。组件测试与组装 UI 测试覆盖成功复制、剪贴板拒绝、运行中、失败调用以及 keyed 注册。
