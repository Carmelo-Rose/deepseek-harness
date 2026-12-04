---
description: "Baoluo video remake intake and delivery cards for manually fulfilled requests."
kind: package-reference
---

# @deepseek-ai/dsh-video-remake

English | [中文](README.zh.md)

## Summary

An optional Baoluo extension for coworkers to request a video remake and receive the final filename and shared directory in their original conversation. The operator runs the remake in their local Codex project after reviewing the request.

## Use this package

Load it in the Baoluo tenant Web composition with the Gateway's video remake feature enabled. The Gateway checks which accounts may submit or handle requests. In the composer, open the active video generation chip or the **Video remake** shortcut, then choose **Replace product** or **Replace person and product**. Add the original video and required reference images in the composer, optionally enter instructions, then use the composer’s **Send** button. The conversation shows **Processing**. Unnamed conversations receive the title `视频复刻 - MMDD` when the Host accepts the request. An operator-authorized delivery adds a message containing the filename and a **Copy path** control.

## Model Experience

The Gateway keeps original materials and instructions in the operator inbox. The Host records status, the final filename, and the shared directory as ignorable plugin records. These records are display data and do not enter model input or start a model turn.

## Dev Note

The Gateway calls `POST /api/internal/video-remake/events` on the originating tenant Host. The Host accepts a bearer derived from the tenant process secret `DSH_GATEWAY_SHARE_TOKEN` with HMAC-SHA256 and the message `video-remake-event-v1`. The handler resolves only an existing Session and returns a successful receipt after its log has flushed. A replay of the same submission or final delivery keeps the original card position. The route is absent outside the Baoluo tenant environment.
