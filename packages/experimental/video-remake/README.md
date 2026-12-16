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

Load the package in the Baoluo tenant Web composition with video remake enabled. In the composer, open the active **Generate video** chip and choose **Video remake**. Select **Replace product**, **Replace person**, or **Replace person and product**, add the required materials, and choose **Send**. Person-only requests retain the original product. Unnamed conversations receive the title `视频复刻 - MMDD` when the Host accepts the request.

The Studio's quick shelves show only Library media marked as frequent. Search in the Studio to find other media, or choose **More videos**, **More images**, or **Pick from Library** on a shelf to open the Library picker.

Studio selections identify Library media by both source and asset ID, so equal paths in different sources remain separate.

Files can be added through the Add menu or dropped on their material slot, into the composer, or on the surrounding page. Videos fill the original-video slot. In person-and-product mode, image recognition places images containing a person in person photos and other images in product images. Single-role modes assign images directly to the corresponding slot. A slot drop uses that slot directly. Images can be moved between image slots; failed recognition retains the image for retry or manual assignment.

In the original conversation, the order card places the source video beside the first image for each replacement type. Open other submitted files by name. The editor keeps the same layout and shows local replacements before saving. Narrow cards stack the previews. Reduced motion disables the entrance and progress animations.

Before production starts, you can cancel an order in the original conversation. If the operator starts production at the same time, the Gateway accepts the first action and both cards show that result. For orders that support editing, choose **Edit order** to change the mode, notes or materials while keeping the same order number.

Requests reach the assigned operator's workspace in a `YYYY-MM-DD` conversation. The task card puts material previews beside the production controls. Choose a machine for subtitle inpainting, then choose **Start production**. The Gateway locks the displayed revision. The browser then copies its task prompt. If copying fails, use **Retry copying task prompt** on the started order.

Choose **Materials folder** or **Delivery folder** to open the corresponding share in Windows File Explorer using the Baoluo folder opener. The materials folder belongs to the displayed revision. The delivery folder holds approved videos for the tenant. The task card also supports replies, declines, and deliverable confirmation. Delivered and declined cards collapse automatically.

When the Gateway finds the approved video and matching delivery record, the open operator card shows **Ready to deliver**. The operator chooses **Deliver video** to confirm delivery.

The original conversation shows progress and operator replies. After delivery, click the video preview to play it in place. If playback fails, retry or copy the path to the delivered file. A short notice links to the receipt while the page is open. The conversation row keeps a **Delivered** tag until the receipt comes into view.

For videos delivered after repair support went live, request changes from the latest delivery. Describe specific adjustments such as subtitle timing or volume. Open a separate order to change the product, person or reference video. You can add details or withdraw the request until the original operator starts the repair.

The operator receives the request in the original workspace with the source materials and the previous video. Starting work locks the instructions. The last successful delivery stays available throughout the repair. After withdrawal or rejection you can request another repair on the same video. A successful delivery replaces the preview and becomes the starting point for the next request.

<a id="dev-note"></a>
## Dev Note

The Gateway calls `POST /api/internal/video-remake/events` on the originating Host and `POST /api/internal/video-remake/operator-events` on the designated operator Host to sync task progress. Both use HMAC-SHA256 with `DSH_GATEWAY_SHARE_TOKEN` and `video-remake-event-v1`. The operator callback receives a workspace ID and a date fixed in the Gateway machine’s time zone. It writes to `video-remake-YYYY-MM-DD` and acknowledges after the Session log flushes. Identical retries keep the original card position. Rejection settles the Gateway job, then syncs both Hosts through the existing retry queue. Both routes require the Baoluo tenant environment.

The originating Host returns the delivered record’s sequence after flushing the log. The Gateway stores unread receipts only after this acknowledgement. The Web client uses the sequence to load and locate the receipt, and acknowledges viewing through the Gateway under the submitter’s login.

For revision-enabled orders, the Gateway sends versioned submission, update, and start records. Retrying a callback or publishing a newer revision updates the original card and preserves prior replies. Delivery acknowledgement identifies the original conversation and the sequence of the delivered event.

Each repair has a distinct job ID. Its `repair` fields identify the original order, the target delivery and its version, and the instructions for this revision. The Gateway increments `deliveryVersion` only on delivery. Older receipts without this field remain viewable. A `cancelled` record closes an order or withdraws a repair and removes it from the operator’s pending count.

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
