---
description: "面向模型的媒体工具：基于外部媒体 API 的 image_to_prompt、generate_image、Image2 组图模式 Remote，以及共享的图片生成厂商内核。"
kind: "package-group"
---
# media/ — 面向模型的媒体工具

[English](README.md) | 中文

单一职责的面向模型工具，各自调用一个外部媒体 API；生图相关包共享一个厂商内核（Image2 模式也复用它）。每个工具包拥有自己的工具；生图的厂商端点配置只放在内核服务上，不随消费方重复。

| 包 | 职责 | ctx 键 |
|---|---|---|
| [`tool-image-to-prompt/`](tool-image-to-prompt/README.zh.md) | `image_to_prompt`：通过视觉 API 把图片 URL 反推为文生图提示词 | （注册到 `ctx.tools`） |
| [`ui-image-to-prompt/`](ui-image-to-prompt/README.zh.md) | `image_to_prompt` 的 Web 输入框 chip：准备反推请求并选中工具 | （浏览器 slot 贡献） |
| [`image-generation/`](image-generation/README.zh.md) | MONO_IMAGE 厂商的图片生成内核：并行变体、轮询、重试、软取消、附件落盘 | `ctx.imageGeneration` |
| [`image2-mode/`](image2-mode/README.zh.md) | Image2 组图模式 Host Remote：generate/cancel、可忽略的 `image2/job` 事件、工作区级历史 | `ctx.image2` |
| [`tool-generate-image/`](tool-generate-image/README.zh.md) | `generate_image`：经 `ctx.imageGeneration` 生成图片 | （注册到 `ctx.tools`） |

当同一能力出现第二个提供方时，按[能力 seam](../../docs/architecture.zh.md#capability-seams) 拆分为 Service Definition / Service Provider / Consumer。

- [媒体生成子系统](../../docs/subsystems/media.zh.md) — 共享的 `ctx.imageGeneration` 内核入口与 Image2 Host Remote 契约。
