---
description: "Baoluo video remake intake and delivery cards for manually fulfilled requests."
kind: package-reference
---

# @deepseek-ai/dsh-video-remake

English | [中文](README.zh.md)

## Summary

An optional Baoluo extension for coworkers to request a video remake and receive the final filename and shared directory in their original conversation. The operator runs the remake in their local Codex project after reviewing the request.

## Table of Contents

- [Use this package](#use-this-package)
- [Dev Note](#dev-note)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)

-----

<a id="use-this-package"></a>
## Use this package

Load the package in the Baoluo tenant Web composition with video remake enabled. In the composer, open the active **Generate video** chip and choose **Video remake** to select **Replace product** or **Replace person and product**. Add the original video and required reference images, optionally enter instructions, and choose **Send**. The conversation shows **Processing**. Unnamed conversations receive the title `视频复刻 - MMDD` when the Host accepts the request.

New requests reach the assigned operator’s workspace in a `YYYY-MM-DD` conversation. The operator reviews the materials, copies the task prompt, and starts the local `video_edit_learning` workflow manually. A tenant request identifies its shared work and delivery folders and the Grsai key label without including the key. If the work share is unavailable, the card shows that files are being prepared and the Gateway retries. After the approved file reaches the delivery directory, the local workflow records its filename and the operator chooses **Deliver**.

The original conversation shows **Video remake delivered** with **Play preview** and **Copy path**. A short notice links to the receipt while the page is open. The conversation remains unread until the receipt comes into view, including when delivery arrives while the page is closed. If the preview is unavailable, the receipt still offers the path.

<a id="dev-note"></a>
## Dev Note

The Gateway calls `POST /api/internal/video-remake/events` on the originating Host and `POST /api/internal/video-remake/operator-events` on the designated operator Host. Both use HMAC-SHA256 with `DSH_GATEWAY_SHARE_TOKEN` and `video-remake-event-v1`. The operator callback receives the workspace ID and the frozen date in the Gateway machine’s time zone, resolves or creates `video-remake-YYYY-MM-DD` in that workspace, and acknowledges after the Session log flushes. Identical retries keep the original card position. Both routes require the Baoluo tenant environment.

The originating Host returns the delivered record’s sequence after flushing the log. The Gateway stores unread receipts only after this acknowledgement. The Web client uses the sequence to load and locate the receipt, and acknowledges viewing through the Gateway under the submitter’s login.

<a id="model-experience"></a>
## Model Experience

None, as tenant status and operator cards are ignorable display records, and delivery writes no model input or turn.

#### KV Cache effect

None; those records stay out of the model request, and delivery does not append model input.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- **Manual fulfillment** — the operator produces the file in the local `video_edit_learning` workflow and writes `delivery.json` before choosing Deliver; this package does not run the remake.
