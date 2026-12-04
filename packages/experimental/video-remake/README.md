---
description: "Baoluo video remake intake and delivery cards for manually fulfilled requests."
kind: package-reference
---

# @deepseek-ai/dsh-video-remake

English | [中文](README.zh.md)

## Summary

An optional Baoluo extension for coworkers to request a video remake and receive the final filename and shared directory in their original conversation. The operator runs the remake in their local Codex project after reviewing the request.

## Use this package

Load the package in the Baoluo tenant Web composition with video remake enabled. In the composer, open the active **Generate video** chip and choose **Video remake** to select **Replace product** or **Replace person and product**. Add the original video and required reference images, optionally enter instructions, and choose **Send**. The conversation shows **Processing**. Unnamed conversations receive the title `视频复刻 - MMDD` when the Host accepts the request.

New requests reach the assigned operator’s workspace in a `YYYY-MM-DD` conversation. The operator reviews the materials, copies the task prompt, and starts the local `video_edit_learning` workflow manually. The prompt points to `request.json` in the job’s shared work folder. After the approved file reaches the delivery directory, the local workflow writes its filename to the same job’s `delivery.json`; the operator chooses **Deliver** on the task card, and the original conversation receives the filename and a **Copy path** control.

## Model Experience

The Gateway keeps the job and file access policy. The Host stores tenant status and operator cards as separate ignorable plugin records. The cards are display data and delivery writes no model input or turn.

## Dev Note

The Gateway calls `POST /api/internal/video-remake/events` on the originating Host and `POST /api/internal/video-remake/operator-events` on the designated operator Host. Both use HMAC-SHA256 with `DSH_GATEWAY_SHARE_TOKEN` and `video-remake-event-v1`. The operator callback receives the workspace ID and the frozen date in the Gateway machine’s time zone, resolves or creates `video-remake-YYYY-MM-DD` in that workspace, and acknowledges after the Session log flushes. Identical retries keep the original card position. Both routes require the Baoluo tenant environment.
