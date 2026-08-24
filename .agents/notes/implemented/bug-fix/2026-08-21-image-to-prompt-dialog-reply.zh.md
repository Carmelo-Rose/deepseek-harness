# Agent Note: image_to_prompt 继续轮次以便对话框能回复

Status: implemented

[English](2026-08-21-image-to-prompt-dialog-reply.md) | 中文

## 问题

成功的 `image_to_prompt` 在工具结果处结束了物理轮次，因此视觉完成后会话对话框模型不再说话。Web 测试能看到已收尾的工具卡片，但没有助手气泡。反推提示词只留在卡片 OUT 里。所要求的产品输出是这段提示词以普通对话框文本出现。

硬停止来自 [Ark 默认配置说明](../feature/2026-08-21-image-to-prompt-ark-defaults.zh.md) 的成功后结束轮次条款，本说明取代该条款。live mux 体积泄漏仍由 [不持久化 data URL 说明](2026-08-21-image-to-prompt-omit-data-url-meta.zh.md) 持有。

## 决策

`packages/media/tool-image-to-prompt` 在成功时不调用 `exec.concludeTurn()`。`tool/result` 之后，agent loop 按常规向会话对话框模型发一次后续请求。工具描述要求模型把返回的提示词作为最终答复输出、不要改写。generic 结果卡片仍展示这段提示词。视觉调用抛错时保持 `isError`，同样不结束轮次。

## 备选方案

- **保留 `concludeTurn()`，只把工具卡片当作用户可见结果。** 否决：测试在对话框里看不到提示词，而这正是所要求的产品输出。
- **像 `tool-goal` 那样推迟一条收尾用户消息。** 否决：反推结果已经是用户该看到的文本；工具描述加上一步常规模型请求就够，插件来源的指令还会多出一条看起来像用户的消息。
- **由工具把提示词写成一条助手会话事件。** 否决：那会捏造会话对话框模型并未产出的模型可见消息，破坏后续请求的模型可见可重建。

## 影响

一次成功反推多一次会话模型请求。Web 对话框在工具卡片之后出现助手气泡。尽管有描述约束，模型仍可能改写措辞；卡片 OUT 仍是规范提示词。

## 测试

包内单元测试钉住成功结果没有 `concludesTurn`。ACP `vision` 快照已经记录 `tool/result` 之后的 step-2 助手消息。
