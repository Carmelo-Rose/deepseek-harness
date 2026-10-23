# Check product content

English | [中文](product-compliance.zh.md)

Open **Product compliance** in the conversation tool row. This version checks Taobao and Tmall product links against the content checklist and keeps the evidence in a saved result. Inspection does not modify or remove products.

## Import a batch

The dialog first shows whether the server's shared Taobao browser is signed in. When it is not, choose **Scan to sign in**, scan the QR code on the Taobao login page inside the dialog, then choose **I have signed in**. Paste product links one per line and start inspection only after the account is ready. The material and shared-drive forms remain in the package but are not offered here.

## Review the result

The report card states the result in one line: how many items to change and how many to confirm, or why the check failed. The results pane follows the company inspection sheet. Each product starts with a verdict and the listing sections that were read. Items to change show a thumbnail with the marked region, the quoted text, and the suggested fix. The sheet then answers every rule row as change, confirm, OK, compare with internal records, or not checked. Price and listing approval need internal records and cannot be proven from the listing alone. Store banners and customer reviews are out of scope in this version.

Download the Excel workbook for product summaries, detailed findings and unchecked items. Rule ids and image coordinates remain in the workbook and the audit record. **Ask about this product** prepares a conversation question without replacing an existing draft; follow-up questions read saved results rather than running inspection again. A product that could not be checked shows its cause and **Retry**.

If Taobao asks for verification in the middle of a batch, open the results and choose **Scan to sign in**; finished products are kept and inspection continues after sign-in. The Taobao account and browser are shared by the tenants on that Host, so do not sign out unless asked to.

## Enable the plugin

The optional [Web overlay](../../../apps/cli/config/examples/product-compliance.cordis.yml) mounts the service, tools and UI. Set the inspection model credentials through the application's normal credential provider. Use `PRODUCT_COMPLIANCE_VISION_BASE_URL`, `PRODUCT_COMPLIANCE_VISION_MODEL` and `PRODUCT_COMPLIANCE_VISION_KEY_ENV` to select another configured model route. The credential reference must match that route; reusing the product-angle model address does not select its credential automatically. The example disables model thinking for DeepSeek endpoints so the answer budget is not spent before any content is returned.

`PRODUCT_COMPLIANCE_P_ROOT` and `PRODUCT_COMPLIANCE_Z_ROOT` override company source folders. Set `PRODUCT_COMPLIANCE_BROWSER_CDP_URL` to the DevTools address of the logged-in Chrome shared by the tenants, started with remote debugging. Without it, the overlay uses a private browser directory under `DSH_HOME`, and `PRODUCT_COMPLIANCE_BROWSER_DIR` selects another absolute tenant-private directory outside release checkouts. Set `PRODUCT_COMPLIANCE_ALLOW_FAKE_IP=1` only when the Host's TUN proxy answers allowed Taobao hosts with fake-ip addresses; `PRODUCT_COMPLIANCE_DNS_SERVERS` instead pins comma-separated DNS server IPs while public-address checks remain enforced. The Host needs Chrome or a configured Chromium channel. Real Taobao and shared-drive acceptance must run on the target company deployment.
