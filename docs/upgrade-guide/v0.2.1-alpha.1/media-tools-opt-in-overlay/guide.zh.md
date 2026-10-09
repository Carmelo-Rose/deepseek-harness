---
kind: upgrade-guide
description: "共享 web-app 宿主面不再注册 generate_image、generate_video、image_to_prompt、video_to_prompt；产品部署通过 patch overlay 按需启用。"
---

# 面向模型的媒体工具离开默认 web 宿主面

[English](guide.md) | 中文

## 变更

在 v0.2.1-alpha.1 中，`packages/bundle/web-app/cordis.patch.yml` 把 `tool-generate-image`、`tool-generate-video`、`tool-image-to-prompt`、`tool-video-to-prompt` 挂在宿主工具注册表上。因此每个 Web 会话的 agent（含 `minimal`）都会继承这四个工具，破坏了 agent preset 之后「全局工具目录必须为空」的约定。

下一版本仍在宿主面保留生图内核、Image2 模式、上传/解析服务与 UI chip，但不再在该处注册这四个面向模型的工具。宿主上的 `tool-generate-video` 行设置 `registerTool: false`，以便 `videoGeneration` Remote（输入框生视频）继续加载。Image2 输入框生图继续走 `remote.image2`，不依赖 `generate_image`。

## 迁移

1. 需要模型侧工具的部署（Baoluo 网关共享租户 patch、product-pipeline 演示）在 web-app bundle 之后应用 [`examples/web-cordis/media-tools.cordis.yml`](../../../../examples/web-cordis/media-tools.cordis.yml)，或把其中的行抄进部署自己的有序 patch 列表。该文件会把 `tool-generate-video` 的 `registerTool` 设为 `true`，并插入其余三个工具及其原有默认配置（`MONO_IMAGE_API_KEY`、`ARK_API_KEY`、`DASHSCOPE_API_KEY` / `VIDEO_VISION_*`）。
2. 按角色禁用 `tool-generate-image`（及 Image2 相关行）的 member overlay，在共享 patch 重新插入这些 id 后行为不变；请确认 member 后端仍看不到该工具、admin 后端仍能列出它。
3. 验收：未加 overlay 的 `dsh web` 启动后 `ctx.tools.schemas()` 为 `[]`；加上 media-tools overlay（或 Baoluo 共享 patch）的会话能列出这四个工具；不加 overlay 时 Image2 与视频输入框 chip 仍可用。
