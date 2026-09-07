---
description: "Model-facing media tools over external media APIs: image_to_prompt, video_to_prompt, generate_image, the Image2 composer-mode Remote, the shared image-generation vendor kernel, and the product-set pipeline kernel with its tool and Web chip."
kind: "package-group"
---
# media/ — model-facing media tools

English | [中文](README.zh.md)

Single-purpose model-facing tools that call an external media API, plus the shared image-generation vendor kernel they and the Image2 mode compose over, and the product-set pipeline (a Host kernel plus its model tool and Web chip). Each tool package owns one tool; vendor endpoint configuration for generation lives once on the kernel service, not per consumer.

| Package | Role | ctx key |
|---|---|---|
| [`tool-image-to-prompt/`](tool-image-to-prompt/README.md) | `image_to_prompt`: reverse-engineers an image URL into a text-to-image prompt through a vision API | (registers on `ctx.tools`) |
| [`ui-image-to-prompt/`](ui-image-to-prompt/README.md) | Web composer chip for `image_to_prompt`: drafts a reverse-prompt request and selects the tool | (browser slot contribution) |
| [`tool-video-to-prompt/`](tool-video-to-prompt/README.md) | `video_to_prompt`: reverse-engineers a video into a shot breakdown, style summary, and reusable video-generation prompt through an omni API | (registers on `ctx.tools`) |
| [`ui-video-to-prompt/`](ui-video-to-prompt/README.md) | Web composer chip for `video_to_prompt`: drafts a reverse-video request and selects the tool | (browser slot contribution) |
| [`media-upload/`](media-upload/README.md) | Media-upload seam: bytes a consumer holds turned into a URL a vendor can fetch | `ctx.mediaUpload` |
| [`media-upload-tos/`](media-upload-tos/README.md) | Volcengine TOS provider for `ctx.mediaUpload`: signed PUT into a private bucket plus a short-lived presigned URL | (registers on `ctx.mediaUpload`) |
| [`video-resolve/`](video-resolve/README.md) | Video-resolution seam: platform providers turning a share-page URL into downloadable video bytes | `ctx.videoResolve` |
| [`video-resolve-douyin/`](video-resolve-douyin/README.md) | Douyin provider for `ctx.videoResolve`: drives a real browser to the share page and downloads its watermark-free source | (registers on `ctx.videoResolve`) |
| [`image-generation/`](image-generation/README.md) | Image-generation kernel over the MONO_IMAGE vendor: parallel variants, polling, retries, soft cancel, attachment persistence | `ctx.imageGeneration` |
| [`image2-mode/`](image2-mode/README.md) | Image2 composer-mode Host Remote: generate/cancel, ignorable `image2/job` events, workspace-level history | `ctx.image2` |
| [`tool-generate-image/`](tool-generate-image/README.md) | `generate_image`: generates images through `ctx.imageGeneration` | (registers on `ctx.tools`) |
| [`product-pipeline/`](product-pipeline/README.md) | Product-set generation kernel: cutout, WhiteField main/SKU, paid detail slots, layouts, atomic publish. Overlay-mounted, not in the default web-app roster | `ctx.productPipeline` |
| [`tool-product-pipeline/`](tool-product-pipeline/README.md) | `product_set`: starts one product-folder pipeline as a background `ctx.jobs` task | (registers on `ctx.tools`) |
| [`ui-product-pipeline/`](ui-product-pipeline/README.md) | Web composer chip for `product_set`: picks a product folder and drafts the request | (browser slot contribution) |

A future second provider for the same capability promotes it to a Service Definition / Service Provider / Consumer split, following [capability seams](../../docs/architecture.md#capability-seams).

- [Media generation subsystem](../../docs/subsystems/media.md) — the shared `ctx.imageGeneration` kernel face and the Image2 Host Remote contract.
