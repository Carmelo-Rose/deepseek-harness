# Agent Note: Pinduoduo goods_detail preview joins product inspection

Status: implemented

English | [中文](2026-10-27-pinduoduo-preview-compliance.zh.md)

## Problem

Product inspection already checks Taobao and Tmall listings. Merchants also paste a Pinduoduo merchant-backend URL. The phone preview on goods_detail is a long image stack, and the heading 产品参数 is where that listing's buyer-facing images end. The form on the left is the merchant editor, not the page a buyer sees. The preview often opens on a login page. Inspecting the form, or adding a second tool, would check the wrong text and split the checklist.

## Decision

`product_compliance_check` still owns the batch. A `mms.pinduoduo.com` link is rewritten to `https://mms.pinduoduo.com/goods/goods_detail?goods_id=…` before navigation. An edit-product path is not opened. Collection reads only the `decoration_preview` or `yangkeduo` iframe, scrolls it slowly, and stops when 产品参数 is visible. Images above that heading are stored and sent through the existing vision recognition path. The parameter card, content below the heading, and the left form are not inspection inputs. The path does not submit, edit, or publish. `requiresLogin` stays false. A preview login is recovered by clicking 刷新 beside 预览. A merchant login page with no preview fails that product. The shared CONNECT tunnel also admits `pinduoduo.com`, `yangkeduo.com`, and `pddpic.com`. Taobao page routing still uses `taobaoNetworkUrl` alone. Preview image bytes are downloaded on a separate page that uses the Pinduoduo admit function, the same guard Taobao image downloads use.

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
