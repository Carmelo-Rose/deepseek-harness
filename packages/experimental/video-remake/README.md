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

Load the package in the Baoluo tenant Web composition with video remake enabled. In the composer, open the active **Generate video** chip and choose **Video remake** to switch into remake mode with **Replace product** or **Replace person and product**, switch back to **Generate video**, or close the chip directly. Add the original video and required reference images, optionally enter instructions, and choose **Send**. The conversation shows **Processing**. Unnamed conversations receive the title `视频复刻 - MMDD` when the Host accepts the request.

Files can be added through the Add menu or dropped on their material slot, into the composer, or on the surrounding page. Videos fill the original-video slot. In person-and-product mode, image recognition places images containing a person in person photos and other images in product images. A slot drop uses that slot directly. Images can be moved between image slots; failed recognition retains the image for retry or manual assignment.

New requests reach the assigned operator’s workspace in a `YYYY-MM-DD` conversation whose footer shows live pending counts and status filters instead of the chat composer. That conversation row shows a **N to deliver** tag until every task in it is delivered, an open page shows a short notice linking to the conversation when a new task arrives, and the browser tab adds a `(N)` title prefix and favicon dot for pending work. Each task card previews submitted images in an inline lightbox, plays the source video inline or in a new tab, keeps directory paths single-line with one-click copy, lets the operator reply back to the submitter, copies the task prompt, and delivers the finished video once approved. Delivered cards collapse automatically and can be expanded to review their details.

The original conversation shows a three-step status card (**Submitted**, **In progress**, **Delivered**) with any operator replies, followed by **Video remake delivered** once complete with **Play preview** and compact path copy. A short notice links to the receipt while the page is open. The conversation row keeps a **Delivered** tag and the browser tab shows the unread count until the receipt comes into view, including when delivery arrives while the page is closed. If the preview is unavailable, the receipt still offers the path.

<a id="dev-note"></a>
## Dev Note

The Gateway calls `POST /api/internal/video-remake/events` on the originating Host and `POST /api/internal/video-remake/operator-events` on the designated operator Host for submission, delivery, and `stage: 'reply'` messages (`replyId`, `message`, `repliedAt`, optional `sender`). Both use HMAC-SHA256 with `DSH_GATEWAY_SHARE_TOKEN` and `video-remake-event-v1`. The operator callback receives the workspace ID and the frozen date in the Gateway machine’s time zone, resolves or creates `video-remake-YYYY-MM-DD` in that workspace, and acknowledges after the Session log flushes. Identical retries keep the original card position. Both routes require the Baoluo tenant environment.

The originating Host returns the delivered record’s sequence after flushing the log. The Gateway stores unread receipts only after this acknowledgement. The Web client uses the sequence to load and locate the receipt, and acknowledges viewing through the Gateway under the submitter’s login.

Image classification uses the owner-authenticated Host route `/api/remake-image-classification`. The Host stores the original image as an attachment and flushes a Session record with the reconstructable model input before sending the image to the vision provider. It uses product-pipeline's `PRODUCT_ANGLE_VISION_BASE_URL`, `PRODUCT_ANGLE_VISION_MODEL`, and `DEEPSEEK_API_KEY`, with `https://api.deepseek.com` and `deepseek-flash` as endpoint and model defaults. A gateway `productAngle` model assignment overrides these settings and supplies its own credential. `visionBaseUrl`, `visionModel`, `visionApiKeyEnv`, `visionTimeoutMs`, and `visionMaxImageBytes` configure the endpoint, model, environment credential reference, deadline, and image limit; the deadline and size limit default to 30 seconds and 10 MiB. The provider receives the image before Send; credentials are excluded from the Session record. Missing credentials or provider failures retain the image for retry or manual assignment.

<a id="model-experience"></a>
## Model Experience

### Image classification request

#### What the model sees

Each classification call sends the original image and this fixed instruction to the configured vision model. Before the request, the Session records the model, endpoint, instruction, `temperature` `0`, `maxTokens` `64`, the thinking-disabled setting, media type, and durable original attachment. Credentials, tenant status, and operator cards do not enter the model input.

##### Person-or-product instruction

```markdown
Is any human person visible in this image? Reply with only PERSON or PRODUCT. If any person is visible, choose PERSON; otherwise choose PRODUCT.
```

#### Token effect

Each accepted image starts one request with a fixed instruction and one image. The reconstructable input stays in the Session log; it does not join the conversation model's context.

#### KV Cache effect

Independent model request. Classification does not share or invalidate the conversation request prefix. Delivery does not append model input.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- **Manual fulfillment** — the operator produces the file in the local `video_edit_learning` workflow and writes `delivery.json` before choosing Deliver; this package does not run the remake.
