# Agent Note: 图片反推的 Ark 默认配置与成功后结束轮次

Status: implemented

[English](2026-08-21-image-to-prompt-ark-defaults.md) | 中文

## 问题

`image_to_prompt` 插件默认走 DashScope 的 `qwen-vl-max`，并要求 `$VISION_API_KEY`。本地 Web 组合挂上该工具却未设置该环境变量时，反推轮次会 fail-loud，随后会话对话框模型（常常本身也有视觉能力）再写一份兜底提示词。测试需要一条可用的默认视觉路径；该路径失败时仍要露出工具错误；视觉调用成功时不再让对话框模型改写。

本说明持有这些默认值与成功后的轮次策略。原先的迁移决策仍由 [视觉调用说明](2026-08-21-image-to-prompt-vision-call.md) 持有。

## 决策

`packages/media/tool-image-to-prompt` 将 `baseUrl` 默认为 `https://ark.cn-beijing.volces.com/api/v3`，将 `model` 默认为 `doubao-seed-1-6-vision-250815`。配置项 `apiKey` 可选：

- 非空 `apiKey` 优先；
- 否则使用非空的 `$apiKeyEnv`（默认 `VISION_API_KEY`）；
- 否则，在省略 `apiKey` 时使用编译进包内的仅供测试字面量 key；
- 显式空 `apiKey` 会禁用该内置 key，并在环境变量为空时抛错，使 fixture 组合保持隔离。

该字面量 key 仅方便本地测试，上线前必须换掉。公开目录与 README 只描述规则，不重复打印密钥。

`execute()` 在接受视觉完成后调用 `exec.concludeTurn()`，因此 agent loop 不会再向会话对话框模型发一次请求。工具卡片即用户可见结果。视觉调用抛错时保持 `isError` 且不结束轮次，错误留在转录中，会话模型可以继续。

`message.content` 可以是字符串或 `{ type, text }` 片段数组；只拼接 `type === 'text'` 的片段。

省略 `imageUrl` 时，`execute()` 从 `exec.agent.session.deriveMessages()` 取最近一张用户消息图片，经 `ctx.attachments` 读出后以 `data:` URL 发送。显式 `imageUrl` 必须是 http(s) 或 `data:`。该厂商 `data:` URL 仅用于本次请求：`presentationMeta` 与结果卡片只持久化提示词（[不持久化 data URL 说明](../bug-fix/2026-08-21-image-to-prompt-omit-data-url-meta.md)）。

该插件仍不挂入 `dsh-base`。需要它的 profile 仍在 `cordis.yml` 中加一行。

## 备选方案

- **保留 DashScope 默认，只在本地 patch 里改 Ark** — 否决：所要求的默认反推路径就是这个 Ark 视觉模型，而不是机器本地 overlay。
- **只把 key 写在 `$DSH_HOME/cordis.patch.yml`** — 本测试阶段否决：省略插件配置时仍会缺 key；内置回落是所要求的便利。生产仍必须换掉。
- **只提示会话模型不要改写，不调用 `concludeTurn()`** — 否决：会话模型仍会再跑一次请求。`concludeTurn()` 是现有的终端工具成功标记。
- **把工具挂入 `dsh-web-app`** — 否决：原先迁移把该包保持为可选，避免在无密钥默认组合中广告它。

## 影响

本地 Web 测试可以在不设置 `VISION_API_KEY` 的情况下走 Ark 反推。Fixture 与快照组合传入 `apiKey: ''` 外加 fixture 环境变量，因此不会发送内置 key。反推成功时轮次停在工具卡片；失败时仍露出红色工具错误，并可能回落到会话模型。编译进源码的测试 key 是密钥，任何公开发布前必须轮换。
