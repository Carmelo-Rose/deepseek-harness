---
description: "Model-facing media tools over external media APIs: image_to_prompt, generate_image, the Image2 composer-mode Remote, and the shared image-generation vendor kernel."
kind: "package-group"
---
# media/ — model-facing media tools

English | [中文](README.zh.md)

Single-purpose model-facing tools that call an external media API, plus the shared image-generation vendor kernel they and the Image2 mode compose over. Each tool package owns one tool; vendor endpoint configuration for generation lives once on the kernel service, not per consumer.

| Package | Role | ctx key |
|---|---|---|
| [`tool-image-to-prompt/`](tool-image-to-prompt/README.md) | `image_to_prompt`: reverse-engineers an image URL into a text-to-image prompt through a vision API | (registers on `ctx.tools`) |
| [`ui-image-to-prompt/`](ui-image-to-prompt/README.md) | Web composer chip for `image_to_prompt`: drafts a reverse-prompt request and selects the tool | (browser slot contribution) |
| [`image-generation/`](image-generation/README.md) | Image-generation kernel over the MONO_IMAGE vendor: parallel variants, polling, retries, soft cancel, attachment persistence | `ctx.imageGeneration` |
| [`image2-mode/`](image2-mode/README.md) | Image2 composer-mode Host Remote: generate/cancel, ignorable `image2/job` events, workspace-level history | `ctx.image2` |
| [`tool-generate-image/`](tool-generate-image/README.md) | `generate_image`: generates images through `ctx.imageGeneration` | (registers on `ctx.tools`) |

A future second provider for the same capability promotes it to a Service Definition / Service Provider / Consumer split, following [capability seams](../../docs/architecture.md#capability-seams).

- [Media generation subsystem](../../docs/subsystems/media.md) — the shared `ctx.imageGeneration` kernel face and the Image2 Host Remote contract.
