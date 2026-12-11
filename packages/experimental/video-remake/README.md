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

Load the package in the Baoluo tenant Web composition with video remake enabled. In the composer, open the active **Generate video** chip and choose **Video remake** to select **Replace product**, **Replace person**, or **Replace person and product**, switch back to **Generate video**, or close the chip directly. Add the original video and required reference images, optionally enter instructions, and choose **Send**. Person-only requests retain the original product and require person photos, not product images. The conversation shows **Processing**. Unnamed conversations receive the title `视频复刻 - MMDD` when the Host accepts the request.

Files can be added through the Add menu or dropped on their material slot, into the composer, or on the surrounding page. Videos fill the original-video slot. In person-and-product mode, image recognition places images containing a person in person photos and other images in product images. Single-role modes assign images directly to the corresponding slot. A slot drop uses that slot directly. Images can be moved between image slots; failed recognition retains the image for retry or manual assignment.

New requests reach the assigned operator’s workspace in a `YYYY-MM-DD` conversation. Each task card identifies the tenant by its configured display name when available. An expanded card shows the full product image and a paused source video. Click the video image to play in place. Choose the service or development machine for subtitle inpainting before copying the task prompt; the service machine is selected initially. The selection changes the prompt, and the operator still runs it in the video remake workflow. Use the card to copy paths, reply to the submitter, or deliver the approved video. Choose **Decline** and confirm to remove the task from the pending count. Delivered and declined cards collapse automatically and remain available in the conversation. The browser tab counts pending tasks and unread delivery receipts from unarchived conversations.

When the Gateway finds the approved video and matching delivery record, the open operator card automatically shows **Ready to deliver**. The Deliver button remains available before that state; the operator must still choose it to deliver.

The original conversation shows a status card with any operator replies and the current progress or **Declined** status. After delivery, click the paused video in the delivery card to play it in place. If playback fails, retry in the card or copy the path to the delivered file. A short notice links to the receipt while the page is open. The conversation row keeps a **Delivered** tag until the receipt comes into view, including when delivery arrives while the page is closed.

<a id="dev-note"></a>
## Dev Note

The Gateway calls `POST /api/internal/video-remake/events` on the originating Host and `POST /api/internal/video-remake/operator-events` on the designated operator Host to sync task progress. Both use HMAC-SHA256 with `DSH_GATEWAY_SHARE_TOKEN` and `video-remake-event-v1`. The operator callback receives a workspace ID and a date fixed in the Gateway machine’s time zone. It writes to `video-remake-YYYY-MM-DD` and acknowledges after the Session log flushes. Identical retries keep the original card position. Rejection settles the Gateway job, then syncs both Hosts through the existing retry queue. Both routes require the Baoluo tenant environment.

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
