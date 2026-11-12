---
kind: upgrade-guide
description: "Web media model tools require a matching prompt feature instead of being inherited by every conversation."
---

# Media tools belong to feature prompts

English | [中文](guide.zh.md)

## Change

The Web media overlays in v0.2.1-alpha.2 registered image generation, video generation, image reverse prompting, and video reverse prompting as global model tools. Ordinary chats and sourcing requests inherited them. The next release keeps those model tools dormant until a prompt explicitly selects the corresponding feature. The stock Web bundle supplies image and video reverse-prompt features; Image2 and video generation continue through their direct services.

The Web composer records the selected reverse-prompt feature with the submitted message. The tool remains available for that Agent turn's continuations. A claimed ordinary user message, turn completion, or Agent disposal removes access. A delegated child does not inherit the selection. Unavailable feature requests fail before admission instead of running as ordinary prompts.

## Migration

1. Update copied deployment overlays, including Baoluo Gateway's shared tenant patch. Add `toolFeature: image_to_prompt` and `toolFeature: video_to_prompt` to the corresponding tool configs. If model-driven generation is required, add `toolFeature: generate_image` and `toolFeature: generate_video` to those configs; keep `registerTool: true` on the video model tool. A patch replaces the whole config, so preserve its endpoint, model, and credential settings. The [media-tools example](../../../../examples/web-cordis/media-tools.cordis.yml) supplies the complete feature-scoped composition. Reverse-tool rows now exist in the Web bundle: patch those ids instead of inserting them again.
2. Keep role overlays that disable unavailable tools. Tool activation does not bypass inherited tool filters or role composition. The video analysis provider remains mounted for the hat-reference workflow even while its model tool is dormant.
3. Clients calling `session.prompt` directly may pass the optional `toolFeature` field. Omit it for ordinary prompts. Choose a feature registered in the target Agent's composition; an unknown or unavailable feature returns `session/tool-feature-unavailable`. Existing clients that omit the field continue to send ordinary prompts.
4. Confirm the tool-schema samples for ordinary chat and 1688 sourcing contain none of the four media tools. An image reverse-prompt turn must contain only `image_to_prompt` from that set; a video reverse-prompt turn must contain only `video_to_prompt`. Confirm the next ordinary prompt removes the tool and that Image2, direct video generation, and hat-reference analysis remain available.
