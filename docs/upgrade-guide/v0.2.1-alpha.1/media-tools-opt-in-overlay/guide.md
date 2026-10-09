---
kind: upgrade-guide
description: "The shared web-app host plane no longer registers generate_image, generate_video, image_to_prompt, or video_to_prompt; product deployments opt in through a patch overlay."
---

# Model-facing media tools leave the default web host plane

English | [中文](guide.zh.md)

## Change

In v0.2.1-alpha.1, `packages/bundle/web-app/cordis.patch.yml` mounted `tool-generate-image`, `tool-generate-video`, `tool-image-to-prompt`, and `tool-video-to-prompt` on the host tools registry. Every Web session's agent therefore inherited those four tools, including `minimal`, which broke the empty global catalog rule after agent presets.

The next release keeps the image-generation kernel, Image2 mode, upload/resolve services, and UI chips on the host plane, but does not register the four model-facing tools there. The host `tool-generate-video` row sets `registerTool: false` so the `videoGeneration` Remote (composer 生视频) still loads. Image2 composer 生图 continues through `remote.image2` without `generate_image`.

## Migration

1. Deployments that need the model tools (Baoluo gateway shared tenant patch, product-pipeline demos) apply [`examples/web-cordis/media-tools.cordis.yml`](../../../../examples/web-cordis/media-tools.cordis.yml) after the web-app bundle — or copy its rows into the deployment's own ordered patch list. That file sets `registerTool: true` on `tool-generate-video` and inserts the other three tools with the previous defaults (`MONO_IMAGE_API_KEY`, `ARK_API_KEY`, `DASHSCOPE_API_KEY` / `VIDEO_VISION_*`).
2. Role overlays that disabled `tool-generate-image` (and related Image2 rows) for members keep working once the shared patch inserts those ids again; confirm member backends still omit the tool and admin backends still list it.
3. Confirm: `ctx.tools.schemas()` on a stock `dsh web` boot is `[]`; a session with the media-tools overlay (or Baoluo shared patch) lists the four tools; Image2 and the video composer chip still run without that overlay.
