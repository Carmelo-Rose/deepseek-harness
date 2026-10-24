# Check product content

English | [中文](product-compliance.zh.md)

Open **Product compliance** in the conversation tool row to inspect Taobao or Tmall links, pasted copy, screenshots, images, files, ZIP files, or one selected folder. Sending in this mode starts inspection directly, without an ordinary conversation-model turn, and does not modify or remove products.

## Submit from the composer

Activating the mode fills `请检测以下商品是否违规：` into the composer. Continue after that sentence, or use **Files / ZIP** and **Choose folder**; the folder action shows the selected file count. Then send the composer normally.

- With any attachment or selected folder, all files and entered copy become one material product. A folder or ZIP file is never split into products, and links in the copy are not fetched.
- Without attachments, all URLs in the entered text become a link batch. Each valid Taobao or Tmall product link is one product.
- Without attachments or URLs, the entered text becomes one copy-only material product.

The fixed sentence alone is not submitted; the composer asks for more content and retains it. An invalid or non-Taobao link is rejected beside the composer before a report or browser session starts. Any failure retains the text, attachments, and folder selection for retry. A successful submission retains the original text and attachments in the conversation before the report card, clears the consumed attachments and folder selection, and opens the report on the right. The composer returns to ordinary chat with no fixed sentence, ready for a follow-up. Activate Product compliance again to inspect another product. Same-named loose images are accepted separately; folder paths remain unchanged.

Supported material formats are images, TXT, Markdown, CSV, TSV, XLSX, and ZIP. PDF, Word, legacy XLS, and unsupported spreadsheet content are listed as not inspected. Submit materials for different products separately: this entry does not split products automatically, preview grouping, accept a dragged folder, or browse company shared drives. The Host keeps its configured shared-drive capability for other callers.

## Review the result

The report card states the result in one line: how many items to change and how many to confirm, or why the check failed. The automatically opened results pane follows the company inspection sheet. Each product starts with a verdict and the listing sections that were read. Items to change show a thumbnail with the marked region, the quoted text, and the suggested fix. The sheet then answers every rule row as change, confirm, OK, compare with internal records, or not inspected. Price and listing approval need internal records and cannot be established from the listing alone. Store banners and customer reviews are out of scope.

Download the Excel workbook for product summaries, detailed findings and unchecked items. Rule ids and image coordinates remain in the workbook and the audit record. **Ask about this product** returns to ordinary chat and prepares a report-aware question, replacing only an untouched inspection prefix and preserving other drafts; follow-up questions read saved results rather than running inspection again. Completion updates the report without waking the conversation model. A product that could not be checked shows its cause and **Retry**.

If Taobao asks for verification, use **Scan to sign in** in the results pane, scan the QR code, then choose **I have signed in**. Finished products are kept and inspection continues after sign-in. The Taobao account and browser are shared by the tenants on that Host, so do not sign out unless asked to.

## Enable the plugin

The optional [Web overlay](../../../apps/cli/config/examples/product-compliance.cordis.yml) mounts the service, tools and UI. Set the inspection model credentials through the application's normal credential provider. Use `PRODUCT_COMPLIANCE_VISION_BASE_URL`, `PRODUCT_COMPLIANCE_VISION_MODEL` and `PRODUCT_COMPLIANCE_VISION_KEY_ENV` to select another configured model route. The credential reference must match that route; reusing the product-angle model address does not select its credential automatically. The example disables model thinking for DeepSeek endpoints so the answer budget is not spent before any content is returned.

`PRODUCT_COMPLIANCE_P_ROOT` and `PRODUCT_COMPLIANCE_Z_ROOT` override Host source folders even though this composer entry does not display them. Set `PRODUCT_COMPLIANCE_BROWSER_CDP_URL` to the DevTools address of the logged-in Chrome shared by the tenants, started with remote debugging. Without it, the overlay uses a private browser directory under `DSH_HOME`, and `PRODUCT_COMPLIANCE_BROWSER_DIR` selects another absolute tenant-private directory outside release checkouts. Set `PRODUCT_COMPLIANCE_ALLOW_FAKE_IP=1` only when the Host's TUN proxy answers allowed Taobao hosts with fake-ip addresses; `PRODUCT_COMPLIANCE_DNS_SERVERS` instead pins comma-separated DNS server IPs while public-address checks remain enforced. The Host needs Chrome or a configured Chromium channel. Real Taobao login, company-network access, shared-drive permissions, and large-folder intake require acceptance on the target service machine.
