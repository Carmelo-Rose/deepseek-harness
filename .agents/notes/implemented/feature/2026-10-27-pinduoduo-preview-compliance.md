# Agent Note: Pinduoduo goods_detail preview joins product inspection

Status: implemented

English | [中文](2026-10-27-pinduoduo-preview-compliance.zh.md)

## Problem

Product inspection checks Taobao and Tmall listings as well as Pinduoduo merchant-backend links. The merchant form on the left is not the buyer-facing page; the right preview supplies the detail image sequence, including product parameters. The preview can open on a login page. Inspecting the form or adding a second tool would check the wrong text and split the checklist.

## Decision

`product_compliance_check` owns the batch and canonicalizes a merchant link to goods_detail. It scrolls the decoration preview to collect the complete detail sequence, and reads the title, carousel and SKU images from a buyer preview whose product ID matches. A sequence that cannot be reconciled remains incomplete. Pure brand-introduction detail images are excluded; mixed or unclear images are not silently excluded. The path does not submit, edit, or publish. A preview login is refreshed beside 预览; a merchant login without a preview fails the product. The shared CONNECT tunnel admits the required Pinduoduo image and page domains, while Taobao page routing retains its own policy. Preview images reuse cached responses or are fetched through the owned tab.

## Alternatives considered

**A separate 拼多多违禁检测 tool.** The checklist and the report stay on one tool. A second tool would duplicate judgment. It lost.

**Reading the left merchant form.** Those fields are not the buyer-facing listing, and the preview body is an image stack. It lost.

**A new OCR engine.** The inspection service already sends images to the vision model. Another recognizer would fork the checklist. It lost.

**Widening `taobaoNetworkUrl`.** Taobao page routing would then accept Pinduoduo hosts. The tunnel uses `inspectionTunnelUrl`, and a Pinduoduo page passes its own admit function. It lost.

**Reusing the Taobao QR login window.** Pinduoduo login is the merchant app, and this path does not type credentials. A login wall that 刷新 cannot clear fails the product. It lost.

## Consequences

- The path only reads the preview. It does not write to Pinduoduo.
- Live login, scrolling, and image hosts outside the three admitted domains still need the service machine. Unit tests drive a fake preview.
- The [shared browser](../architecture/2026-10-23-product-compliance-shared-taobao-browser.md) still serializes navigation. `browserAllowFakeIp` applies to every host that tunnel admits.
- Buyer links on `yangkeduo.com` and a mobile merchant backend are rejected.
