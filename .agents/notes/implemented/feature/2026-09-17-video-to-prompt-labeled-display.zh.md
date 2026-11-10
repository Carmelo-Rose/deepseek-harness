# Agent Note: 视频反推卡片的分区标识展示

Status: implemented

[English](2026-09-17-video-to-prompt-labeled-display.md) | 中文

## 问题

`video_to_prompt` 的 Web 卡片保留了上下两块（音画总结 / 逐镜分析），但总结区把 `##` 标题、粗体标签和可复用提示词糊成一整段 Markdown；逐镜表头也偏长（`画面内容`、`音频`、`时长(秒)`）。展开 ToolRow 还会再露出完整中英双语原文，同一份产品出现两次，英文半区也会进对话流。

用户要求：保留两块结构与现有复制载荷，把屏上标识改直观，并且除此之外不要再输出别的。

## 决策

继续用钉住的两块卡片，复制文本仍是 `presentationMeta` 里的整段 `summary` / `storyboard`。

- 总结模块在能解析时按字段展示：画面风格、音频风格、人物与场景、可复用提示词（后者优先用 `reusablePrompt`，否则回退到对应小标题正文），外加从自己 meta 字段来的复刻可行性；解析失败则仍显示原文散文。
- 逐镜表头文案缩短为 画面 / 声音 / 时长(s)（英文为 Visual / Sound / Duration(s)）。
- 只要产品模块在场，`ToolRow` 传入 `output={null}`，展开体不再堆双语原文。
- 剪贴板动作的载荷与改前一致。视频交接 slot 的载荷[此后已被拓宽](2026-11-09-video-prompt-group-handoff.zh.md)。

展示投影只在客户端 `video-prompt-card-model.ts`（`summaryDisplay`）。宿主被钉住的指令措辞在本次改动里不变；它[此后的重塑](2026-11-09-video-to-prompt-production-template.zh.md)新增了本投影现在也会窄化的 meta 字段。

## 被否决的方案

- **改成分段切换或「提示词优先」单块。** 审查后否决：上下两块已是偏好形态，只需改标识并去掉多余输出。
- **让复制内容跟着分区走（例如只复制提示词）。** 否决：复制必须仍是已持久化、下游在用的完整总结 / 逐镜块。
- **在宿主把结构化总结字段写进 `presentationMeta`。** 推迟：现有 summary 文本加 `reusablePrompt` 已够展示投影，不必为此抬 session 格式；若日后有线侧消费者再补。
- **模块在场时仍保留 ToolRow 双语展开。** 否决：重复中文产品，还会无动作地露出 `[EN]`。

## 影响

`@deepseek-ai/dsh-client-ui-tool` 增加 `VideoSummaryBody` 与卡片模型上的总结字段解析。`@deepseek-ai/dsh-client-ui-conversation` 增加 `videoPrompt.field.*`，并缩短 `videoPrompt.col.*` 与逐镜复制按钮文案。模型可见的工具结果与剪贴板内容不变。模块渲染成功时无法再靠展开查看双语原文；行上的 inspect 仍可看参数。

## 需要的验证

- `packages/client/ui-tool/tests/video-prompt-row.client.spec.tsx` 覆盖分区绘制、缩短表头、复制载荷不变，以及模块在场时双语展开体不出现。
- 实机 `dsh --profile web` 审查前，重建 `ui-tool` / `ui-conversation` 客户端包（或承载它们的 web dist）。

## 相关

可见复制文案、1500ms 成功回显，以及可复用提示词的强调色面板，见[模板 A 控件外观说明](2026-09-18-video-to-prompt-result-ui-chrome.zh.md)。
