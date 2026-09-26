# Agent Note: 视频反推把轮次交还会话模型

Status: implemented

[English](2026-09-25-video-to-prompt-keeps-turn-open.md) | 中文

## 问题

`video_to_prompt` 调用成功之后没有任何助手回复。[已归档的记录](../../archived/bug-fix/2026-09-18-video-to-prompt-conclude-turn.md)里的决定在厂商结果返回后调用 `exec.concludeTurn()`，这会停掉 agent 循环本应发出的那次后续会话模型请求。它既去掉了当初针对的重复复述——那份记录量到一次复述是 652 个输出 token——也去掉了用户本应看到的回复，页面上只剩 Web 卡片。

## 决策

`packages/media/tool-video-to-prompt` 返回渲染后的分析结果，让 agent 循环继续。工具描述说明拉片表、总结和可复用提示词已经在卡片里展示，要求会话模型只回复一句话（镜头数、一句风格概括），不要复述这些部分。失败时的指令不变：转述错误并停下，不要转头用 `web_fetch` 或 shell 去抓页面。`image_to_prompt` 不变。

## 考虑过的替代方案

- **保留 `exec.concludeTurn()`。** 否决。这个停止动作连同助手回复一起压掉了，成功调用反而什么都不回答；重复复述只是成本，无人应答的请求是更大的成本。
- **由工具自己发出那句回复。** 否决，理由与 [image_to_prompt 的对话回复](2026-08-21-image-to-prompt-dialog-reply.zh.md)相同：那会凭空造出一条会话模型并没有产生的模型可见消息。
- **把 `render` 缩成一行摘要，让后续请求无内容可复述。** 否决，理由与已归档记录相同：那会让后面的用户轮次读不到拉片明细。

## 后果

成功的视频反推重新花费一次会话模型请求，重复复述改由描述约束而不是强制。卡片不变，因此用户看到的结果仍是结构化拉片加一句短回复。失败仍会以 `isError` 到达会话模型。

## 测试

包内单元测试逐字钉住新增的描述句子，并断言成功路径与厂商失败路径的 `concludesTurn` 都保持未设置；Loader 组合冒烟报告 `concludesTurn: false`。`pnpm run gen-tool-catalog` 刷新 `docs/tool-catalog.md`，`verify-archived-agent-notes` 封存被取代的三份文件。
