# Agent Note: Reusable image-to-prompt output

Status: implemented

[English](2026-09-06-image-to-prompt-reusable-output.md) | 中文

## 问题

成功的 `image_to_prompt` 调用会产出一段可复用的文生图提示词，但要用它还得多几步。工具描述让对话框模型把提示词原样以纯文本输出，因此 web 客户端是否显示一键复制控件，取决于模型碰巧有没有加代码块。复制按钮和 `用它生图` 的 Image2 交接按钮都在 keyed 行的展开体里（[图片反推结果复制](2026-08-21-image-to-prompt-output-copy.zh.md)），不展开工具调用就都看不到。

## 决策

两处改动，每个包一处：

- `@deepseek-ai/dsh-tool-image-to-prompt`：工具描述要求对话框模型把返回的提示词放进一个 Markdown 代码块作为最终答复，提示词内容保持不变。web 客户端会给每个代码块渲染复制控件，因此输出侧的复制能力不再取决于模型的排版选择。固定的视觉指令没有改动——模型仍收到一段覆盖主体、风格、构图、光影、色调、镜头的中文提示词。
- `@deepseek-ai/dsh-client-ui-tool`：`ImagePromptRow` 把它的操作栏——复制提示词按钮，以及 `ui-image2` 用 `用它生图` 填充的 `tool.call.imagePrompt.actions` slot——钉在行下方，而不是放进可折叠体。调用成功即显示该栏；运行中或失败的调用什么都不显示。通用 `ToolRow` 去掉了现已无人使用的 `expandedActions` 属性。

## 备选方案

- **只修代码块指令，复制和交接仍留在展开体：** 否决。代码块给了复制控件，但没有通往 Image2 的路径，而交接按钮正是这次需求要放进输出里的东西。
- **把整张结果卡片——提示词文本和操作——整体移出可折叠行：** 否决，冗余。代码块改动已经把提示词文本以可复制块的形式放进助手回复，再来一份常驻的文本复制就是重复。钉住的操作栏只补两个操作。
- **在助手回复下方加一条消息级操作栏，按当轮的 `image_to_prompt` 结果取值：** 否决。它需要新增一个 `ui-chat` 消息尾部 slot 和跨包接线，换来的效果钉住的行内操作栏已经提供；而且它放弃了 [图片反推结果复制](2026-08-21-image-to-prompt-output-copy.zh.md) 确定的、以工具结果为规范提示词锚点的做法。
- **保留描述里的「原样输出、不要改写」一句：** 否决。它把模型推向没有复制控件的纯段落输出。代码块指令仍然禁止改写提示词内容。

## 影响

反推结果可以直接从输出里复用：提示词以代码块形式出现在助手回复里、带客户端的复制控件，工具行则携带一个钉住的复制按钮加 `用它生图` 交接，无需展开。keyed 行是被移除的 `expandedActions` 属性的唯一使用方，因此通用行不受影响。来自 [图片反推结果复制](2026-08-21-image-to-prompt-output-copy.zh.md) 的 `image_to_prompt` 复制操作还是同一个，只是移出了展开体；该说明的隔离保证——不改变模型请求、会话事件、其他行或助手消息复制——仍然成立。ACP `vision` 工具 schema 快照与生成的工具目录带上了新的描述文本。`packages/client/ui-tool/tests/image-prompt-row.client.spec.tsx` 与 `assembly-surfaces.client.spec.tsx` 断言该栏无需展开即渲染、且在运行中或失败时保持不显示；`packages/media/tool-image-to-prompt/tests/tool-image-to-prompt.spec.ts` 未改，因为它不 pin 描述文案。已结束轮次默认折叠过程时这条钉住的操作栏会被一起隐藏——这个问题后来由[反推行独立于轮次折叠](../bug-fix/2026-09-07-reverse-prompt-rows-outside-turn-fold.zh.md)修复。
