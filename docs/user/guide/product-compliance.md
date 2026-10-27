# Check product content

English | [中文](product-compliance.zh.md)

Open **Product compliance** in the conversation tool row to inspect Taobao, Tmall, or Pinduoduo merchant goods_detail links, pasted copy, screenshots, images, files, ZIP files, or one selected folder. Sending in this mode starts inspection directly, without an ordinary conversation-model turn, and does not modify or remove products.

## Submit from the composer

Activating the mode fills `请检测以下商品是否违规：` into the composer. Continue after that sentence, or use **Files / ZIP** and **Choose folder**; the folder action shows the selected file count. Send to review the product groups before starting a material inspection.

- With attachments, review the proposed groups: each loose file, selected folder, and ZIP starts as a separate product. Rename products and move materials between groups to merge or split them. A ZIP stays together; unpack it before uploading if its contents belong to different products. Pasted copy appears separately so you can assign it to the intended product. Links beside attachments remain copy and are not fetched.
- Without attachments, all URLs in the entered text become a link batch. Each valid Taobao, Tmall, or Pinduoduo merchant goods_detail link is one product. A Pinduoduo link is read only from the phone preview on the goods detail page and stops when the heading 产品参数 appears.
- Without attachments or URLs, the entered text becomes one copy-only material product.

Check the product count and material assignments before confirming. Cancelling the grouping step retains the draft and attachments; an unsuccessful start retains the edited groups for retry. The fixed sentence alone asks for more content. An invalid link, including one that is not a Taobao, Tmall, or Pinduoduo merchant goods_detail URL, is rejected beside the composer before a report or browser session starts. A successful submission retains the original text and attachments in the conversation before the report card, clears consumed attachments, and opens the report on the right. The composer returns to ordinary chat without restoring the fixed sentence. Activate Product compliance again for another inspection. Same-named loose images remain distinct, and folder paths are retained.

Supported material formats are images, TXT, Markdown, CSV, TSV, XLSX, and ZIP. PDF, Word, legacy XLS, and unsupported spreadsheet content are listed as not inspected. Groups are confirmed by you rather than inferred from the number of images. This entry does not accept a dragged folder or browse company shared drives; the Host retains its shared-drive capability for other callers.

Inspection covers product titles, main images, detail content, SKUs, and promotional copy embedded in the product material. Store headers, platform controls, store banners, and customer reviews are excluded. Content whose scope is unclear remains uninspected. Small fragments of unclear ownership on an image whose product content was read are only listed in the report details and do not mark the product as partly unchecked. Missing authorization is not proof of infringement; different SKU parameters and sales versus inventory are not contradictions by themselves.

## Review the result

The report card shows changes, confirmations, and uninspected content for each confirmed product. Processing completion does not mean the entire listing was inspected: missing sections, unreadable images, and unsupported files remain visible and cannot receive a clean result. The right pane follows the company inspection sheet and links findings to the original evidence and suggested change. Price and listing approval need internal records and cannot be established from the listing alone.

Submitted inspections remain in history after a page refresh, including sessions without a conversation-model turn. Reopen the report card to read the saved results. After a Host interruption, the card and report show the recoverable state. If a report refresh fails, retain the visible results and use its read-retry action; reloading a report does not rerun inspection.

Use the selected product's retry action for a recoverable recognition or assessment failure. Successful image recognition is reused and other completed products are preserved. Unsupported files or material that was never supplied require replacement or supplementation; retrying cannot create that evidence. A failed retry retains earlier findings and visibly reports the unfinished work.

Saved reports retain their original grouping and inspection rules. To split a product in an old report, submit its materials again and confirm the groups. Reports made with a different rule revision or model remain readable but require a new inspection rather than mixing old and new judgments. If submission loses its connection before confirmation, check the conversation for an admitted report before trying again.

Download Excel for product summaries, findings, and unchecked items. **Ask about this product** prepares a question tied to the selected product and report, preserves an occupied draft, and returns to ordinary chat. Only sending that question starts a conversation-model turn; it reads saved results, including failure reasons, without automatically restarting inspection. Completing or continuing inspection does not wake the conversation model.

If Taobao asks for verification, use **Scan to sign in** in the results pane, scan the QR code, then choose **I have signed in**. Finished products are kept and inspection continues after sign-in. The Taobao account and browser are shared by the tenants on that Host, so do not sign out unless asked to.

## Enable the plugin

The optional [Web overlay](../../../apps/cli/config/examples/product-compliance.cordis.yml) mounts the service, tools and UI. Set the inspection model credentials through the application's normal credential provider. Use `PRODUCT_COMPLIANCE_VISION_BASE_URL`, `PRODUCT_COMPLIANCE_VISION_MODEL` and `PRODUCT_COMPLIANCE_VISION_KEY_ENV` to select another configured model route. The credential reference must match that route; reusing the product-angle model address does not select its credential automatically. The example disables model thinking for DeepSeek endpoints so the answer budget is not spent before any content is returned.

`PRODUCT_COMPLIANCE_P_ROOT` and `PRODUCT_COMPLIANCE_Z_ROOT` override Host source folders even though this composer entry does not display them. Set `PRODUCT_COMPLIANCE_BROWSER_CDP_URL` to the DevTools address of the logged-in Chrome shared by the tenants, started with remote debugging. Without it, the overlay uses a private browser directory under `DSH_HOME`, and `PRODUCT_COMPLIANCE_BROWSER_DIR` selects another absolute tenant-private directory outside release checkouts. Set `PRODUCT_COMPLIANCE_ALLOW_FAKE_IP=1` only when the Host's TUN proxy answers tunnel-admitted hosts with fake-ip addresses; `PRODUCT_COMPLIANCE_DNS_SERVERS` instead pins comma-separated DNS server IPs while public-address checks remain enforced. The Host needs Chrome or a configured Chromium channel. Real Taobao login, company-network access, shared-drive permissions, and large-folder intake require acceptance on the target service machine.

Shared Chrome must also use `PRODUCT_COMPLIANCE_BROWSER_TUNNEL_URL` as its CONNECT proxy. A single management Host owns the listener; tenant Hosts reference it. See the [inspection package](../../../packages/media/product-compliance/README.md#use-this-package) for native networking and the shared-browser migration.
