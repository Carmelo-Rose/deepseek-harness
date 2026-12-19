---
description: "面向模型的媒体工具：基于外部媒体 API 的 image_to_prompt、video_to_prompt、generate_image、Image2 组图模式 Remote、共享的图片生成厂商内核，以及商品套图流水线内核及其工具与 Web chip。"
kind: "package-group"
---
# media/ — 面向模型的媒体工具

[English](README.md) | 中文

## 概述

用 media 这组包给模型装上眼睛和画笔：把一张图片或一段视频反推成可复用的提示词、按提示词生成图片，或对一整个商品文件夹跑一次套图任务。单一职责的工具包各自调用一个外部媒体 API；生图相关包共享一个厂商内核，Image2 模式也复用它；商品套图流水线另外带来自己的 Host 内核、模型工具与 Web chip。厂商端点只在内核上配置一次，绝不随消费方重复。

## 目录

- [包](#packages)
- [相关文档](#related-documentation)
- [开发备注](#dev-note)

-----

<a id="packages"></a>
## 包

| 包 | 职责 | ctx 键 |
|---|---|---|
| [`tool-image-to-prompt/`](tool-image-to-prompt/README.zh.md) | `image_to_prompt`：通过视觉 API 把图片 URL 反推为文生图提示词 | （注册到 `ctx.tools`） |
| [`ui-image-to-prompt/`](ui-image-to-prompt/README.zh.md) | `image_to_prompt` 的 Web 输入框 chip：准备反推请求并选中工具 | （浏览器 slot 贡献） |
| [`tool-video-to-prompt/`](tool-video-to-prompt/README.zh.md) | `video_to_prompt`：通过 omni API 把视频反推为逐镜头拉片、风格总结与可复用视频生成提示词 | （注册到 `ctx.tools`） |
| [`ui-video-to-prompt/`](ui-video-to-prompt/README.zh.md) | `video_to_prompt` 的 Web 输入框 chip：准备视频反推请求并选中工具 | （浏览器 slot 贡献） |
| [`media-library/`](media-library/README.zh.md) | 统一媒体库 Host 服务：租户级个人元数据索引、共享目录、流式／上传／打包路由与 Typert Remote API | `ctx.mediaLibrary` |
| [`prompt-reverse/`](prompt-reverse/README.zh.md) | `image_to_prompt` 与 `video_to_prompt` 共享的反推提示词内核：厂商 chat-completions 调用、凭据解析与侧重后缀 | （库导入） |
| [`media-upload/`](media-upload/README.zh.md) | 媒体上传 seam：把消费方手里的字节变成厂商能拉取的 URL | `ctx.mediaUpload` |
| [`media-upload-tos/`](media-upload-tos/README.zh.md) | `ctx.mediaUpload` 的火山引擎 TOS provider：带签名 PUT 进私有桶，外加短时效预签名 URL | （注册到 `ctx.mediaUpload`） |
| [`video-resolve/`](video-resolve/README.zh.md) | 视频解析 seam：由平台 provider 把分享页 URL 变成可下载的视频字节 | `ctx.videoResolve` |
| [`video-resolve-douyin/`](video-resolve-douyin/README.zh.md) | `ctx.videoResolve` 的抖音 provider：用真实浏览器打开分享页并下载无水印源 | （注册到 `ctx.videoResolve`） |
| [`image-generation/`](image-generation/README.zh.md) | MONO_IMAGE 图片生成内核：并行变体、轮询、重试、软取消、附件落盘 | `ctx.imageGeneration` |
| [`grsai-model-status/`](grsai-model-status/README.zh.md) | 可选的定时供应商维护公告与新生成准入 | `ctx.grsaiModelStatus` |
| [`image2-mode/`](image2-mode/README.zh.md) | Image2 组图模式 Host Remote：generate/regenerate、可忽略的 `image2/job` 事件、工作区级历史与收藏的灵感模板 | `ctx.image2` |
| [`tool-generate-image/`](tool-generate-image/README.zh.md) | `generate_image`：经 `ctx.imageGeneration` 生成图片 | （注册到 `ctx.tools`） |
| [`tool-generate-video/`](tool-generate-video/README.zh.md) | `generate_video`：通过 MiniMax H3 生成视频并持久化 MP4 | （注册到 `ctx.tools`） |
| [`script-cut/`](script-cut/README.zh.md) | 本机文案选段、持久版本与审片媒体 | `ctx.scriptCut` |
| [`tool-script-cut/`](tool-script-cut/README.zh.md) | 文案选段剪辑工具 | (plugin contribution) |
| [`ui-script-cut/`](ui-script-cut/README.zh.md) | 成片卡片和按文案审片 | (plugin contribution) |
| [`product-pipeline/`](product-pipeline/README.zh.md) | 商品套图生成内核：抠图、WhiteField 主图/SKU、付费详情槽、拼版、原子发布。经 overlay 挂载，不在默认 web-app roster 中 | `ctx.productPipeline` |
| [`tool-product-pipeline/`](tool-product-pipeline/README.zh.md) | `product_set`：以后台 `ctx.jobs` 任务启动一次货号流水线 | （注册到 `ctx.tools`） |
| [`ui-product-pipeline/`](ui-product-pipeline/README.zh.md) | `product_set` 的 Web 输入框 chip：选商品文件夹并准备请求 | （浏览器 slot 贡献） |
| [`product-compliance/`](product-compliance/README.zh.md) | 商品内容检测：所属会话证据、只读来源及隔离的链接采集 | `ctx.productCompliance` |
| [`tool-product-compliance/`](tool-product-compliance/README.zh.md) | 从对话提交检测并查询已保存问题 | （注册到 `ctx.tools`） |
| [`ui-product-compliance/`](ui-product-compliance/README.zh.md) | 素材导入、报告卡、证据、Excel 导出与链接人工登录 | （浏览器 slot 贡献） |

当同一能力出现第二个提供方时，按[能力 seam](../../docs/architecture.zh.md#capability-seams) 拆分为 Service Definition / Service Provider / Consumer。

-----

<a id="related-documentation"></a>
## 相关文档

- [媒体生成子系统](../../docs/subsystems/media.zh.md) — 共享的 `ctx.imageGeneration` 内核入口与 Image2 Host Remote 契约。

-----

<a id="dev-note"></a>
## 开发备注

<details>
<summary>维护者的工作上下文——点击展开</summary>

无。

</details>
