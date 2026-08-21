# media/ — model-facing media understanding tools

English | [中文](README.zh.md)

Single-purpose model-facing tools that call an external media-understanding API. Each package owns one tool and its own vendor endpoint configuration; none shares a capability seam because there is currently one provider per tool.

| Package | Role | ctx key |
|---|---|---|
| [`tool-image-to-prompt/`](tool-image-to-prompt/README.md) | `image_to_prompt`: reverse-engineers an image URL into a text-to-image prompt through a vision API | (registers on `ctx.tools`) |

A future second provider for the same tool promotes it to a Service Definition / Service Provider / Consumer split, following [capability seams](../../docs/architecture.md#capability-seams).
