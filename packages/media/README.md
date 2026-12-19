---
description: "Model-facing media tools over external media APIs: image_to_prompt, video_to_prompt, generate_image, the Image2 composer-mode Remote, the shared image-generation vendor kernel, and the product-set pipeline kernel with its tool and Web chip."
kind: "package-group"
---
# media/ — model-facing media tools

English | [中文](README.zh.md)

## Summary

Use the media packages to give a model eyes and a drawing hand: reverse-engineer an image or video into a reusable prompt, generate images from a prompt, or run a whole product-set job over one folder. Single-purpose tool packages each call one external media API; generation shares one vendor kernel that the Image2 mode composes over too; the product-set pipeline adds its own Host kernel, model tool, and Web chip. Vendor endpoints are configured once on the kernel, never per consumer.

## Table of Contents

- [Packages](#packages)
- [Related documentation](#related-documentation)
- [Dev Note](#dev-note)

-----

<a id="packages"></a>
## Packages

| Package | Role | ctx key |
|---|---|---|
| [`tool-image-to-prompt/`](tool-image-to-prompt/README.md) | `image_to_prompt`: reverse-engineers an image URL into a text-to-image prompt through a vision API | (registers on `ctx.tools`) |
| [`ui-image-to-prompt/`](ui-image-to-prompt/README.md) | Web composer chip for `image_to_prompt`: drafts a reverse-prompt request and selects the tool | (browser slot contribution) |
| [`tool-video-to-prompt/`](tool-video-to-prompt/README.md) | `video_to_prompt`: reverse-engineers a video into a shot breakdown, style summary, and reusable video-generation prompt through an omni API | (registers on `ctx.tools`) |
| [`ui-video-to-prompt/`](ui-video-to-prompt/README.md) | Web composer chip for `video_to_prompt`: drafts a reverse-video request and selects the tool | (browser slot contribution) |
| [`media-library/`](media-library/README.md) | Unified media library Host service: personal tenant-scoped metadata index, shared directories, streaming/upload/zip routes, and Typert Remote API | `ctx.mediaLibrary` |
| [`prompt-reverse/`](prompt-reverse/README.md) | Reverse-prompt kernel `image_to_prompt` and `video_to_prompt` share: the vendor chat-completions call, credential resolution, and focus suffix | (library import) |
| [`media-upload/`](media-upload/README.md) | Media-upload seam: bytes a consumer holds turned into a URL a vendor can fetch | `ctx.mediaUpload` |
| [`media-upload-tos/`](media-upload-tos/README.md) | Volcengine TOS provider for `ctx.mediaUpload`: signed PUT into a private bucket plus a short-lived presigned URL | (registers on `ctx.mediaUpload`) |
| [`video-resolve/`](video-resolve/README.md) | Video-resolution seam: platform providers turning a share-page URL into downloadable video bytes | `ctx.videoResolve` |
| [`video-resolve-douyin/`](video-resolve-douyin/README.md) | Douyin provider for `ctx.videoResolve`: drives a real browser to the share page and downloads its watermark-free source | (registers on `ctx.videoResolve`) |
| [`image-generation/`](image-generation/README.md) | Image-generation kernel over the MONO_IMAGE vendor: parallel variants, polling, retries, soft cancel, attachment persistence | `ctx.imageGeneration` |
| [`grsai-model-status/`](grsai-model-status/README.md) | Optional scheduled vendor maintenance announcements and new-generation admission | `ctx.grsaiModelStatus` |
| [`image2-mode/`](image2-mode/README.md) | Image2 composer-mode Host Remote: generate/regenerate, ignorable `image2/job` events, workspace-level history and saved templates | `ctx.image2` |
| [`tool-generate-image/`](tool-generate-image/README.md) | `generate_image`: generates images through `ctx.imageGeneration` | (registers on `ctx.tools`) |
| [`tool-generate-video/`](tool-generate-video/README.md) | `generate_video`: generates MiniMax H3 videos and persists the MP4 | (registers on `ctx.tools`) |
| [`script-cut/`](script-cut/README.md) | Local script-cut tasks, persistent versions and review media | `ctx.scriptCut` |
| [`tool-script-cut/`](tool-script-cut/README.md) | Model-facing script_cut operations | (plugin contribution) |
| [`ui-script-cut/`](ui-script-cut/README.md) | Trim result card and pick review | (plugin contribution) |
| [`product-pipeline/`](product-pipeline/README.md) | Product-set generation kernel: cutout, WhiteField main/SKU, paid detail slots, layouts, atomic publish. Overlay-mounted, not in the default web-app roster | `ctx.productPipeline` |
| [`tool-product-pipeline/`](tool-product-pipeline/README.md) | `product_set`: starts one product-folder pipeline as a background `ctx.jobs` task | (registers on `ctx.tools`) |
| [`ui-product-pipeline/`](ui-product-pipeline/README.md) | Web composer chip for `product_set`: picks a product folder and drafts the request | (browser slot contribution) |
| [`product-compliance/`](product-compliance/README.md) | Product-content inspection with owned evidence, read-only sources and isolated listing collection | `ctx.productCompliance` |
| [`tool-product-compliance/`](tool-product-compliance/README.md) | Submit inspections and query retained findings from the conversation | (registers on `ctx.tools`) |
| [`ui-product-compliance/`](ui-product-compliance/README.md) | Material intake, report cards, evidence, Excel export and manual listing login | (browser slot contribution) |

A future second provider for the same capability promotes it to a Service Definition / Service Provider / Consumer split, following [capability seams](../../docs/architecture.md#capability-seams).

-----

<a id="related-documentation"></a>
## Related documentation

- [Media generation subsystem](../../docs/subsystems/media.md) — the shared `ctx.imageGeneration` kernel face and the Image2 Host Remote contract.

-----

<a id="dev-note"></a>
## Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>
