# Check product content

English | [中文](product-compliance.zh.md)

Open **Product compliance** in the conversation tool row. Choose **Taobao links**, **Images & copy** or **Shared drives**. Inspection reports keep evidence and distinguish issues, suspected risks, missing records and unchecked content; they do not modify or remove products.

## Import a batch

Paste product links one per line. For materials, paste copy or screenshots, select files, select a folder, or upload a ZIP. Supported files are JPG/JPEG/PNG/WebP, TXT/MD, CSV/TSV and XLSX cell text. Word, PDF, XLS and spreadsheet drawings are listed as unchecked.

For materials and company drives, select **Preview & confirm** before starting. Use one product for a single item, or group first-level product folders separately. Confirm each image's section when its role is unclear, then check the confirmation and start inspection. Repeated filenames in different directories keep their original paths.

Company drives are read by the Host process, rather than the browser's computer. An unavailable P/Z source can be refreshed after that Host regains access. Deployment source roots can be restricted to the folders the company's operators may inspect.

## Review the result

Open the report card to see separate batch counts for issues, suspected risks, missing evidence and unchecked content. Filter by product, rule or judgment; expand the evidence to read its original location, or open the original image. Price, approval, authorization and real-product parameters remain pending when their records are missing. MINISO and 名创优品 are allowed house-brand names; the remaining content rules still apply.

Download the Excel workbook for product summaries, detailed findings and unchecked items. The product summary separates the checked-content assessment from missing-evidence and unchecked counts; no issues found in checked content does not mean the entire product passes. **Ask about this report** and **Ask about this product** prepare a conversation question without replacing an existing draft. Follow-up questions read saved results rather than running inspection again.

If Taobao requests verification, open the report's login window, scan or complete the page's challenge, then continue. Login state belongs to that tenant's inspection browser. Closing its control window does not sign out. Unfinished products can be continued after cancellation or interruption; completed results remain readable.

## Enable the plugin

The optional [Web overlay](../../../apps/cli/config/examples/product-compliance.cordis.yml) mounts the service, tools and UI. Set the inspection model credentials through the application's normal credential provider. Use `PRODUCT_COMPLIANCE_VISION_BASE_URL`, `PRODUCT_COMPLIANCE_VISION_MODEL` and `PRODUCT_COMPLIANCE_VISION_KEY_ENV` to select another configured model route. The credential reference must match that route. The overlay disables DeepSeek reasoning to reserve the completion budget for inspection results; configure this provider option explicitly when selecting another endpoint.

The overlay uses a private browser directory under `DSH_HOME`; `PRODUCT_COMPLIANCE_BROWSER_DIR` can select another absolute tenant-private directory outside release checkouts. Set `PRODUCT_COMPLIANCE_DNS_SERVERS` to comma-separated DNS server IPs if the company resolver returns proxy FakeIP addresses; public-address checks remain enforced. The Host needs Chrome or a configured Chromium channel. `PRODUCT_COMPLIANCE_P_ROOT` and `PRODUCT_COMPLIANCE_Z_ROOT` override company source folders; the example also honors the product-pipeline roots. Real Taobao and shared-drive acceptance must run on the target company deployment.
