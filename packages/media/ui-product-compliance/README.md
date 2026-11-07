---
description: "Submit product links, copy, screenshots, files, ZIP files, or a folder directly from the composer, then review saved evidence and complete private Taobao login."
kind: "package-reference"
---

# @deepseek-ai/dsh-ui-product-compliance

English | [中文](README.zh.md)

## Summary

Start product inspection from the composer with links, copy, screenshots, images, files, ZIPs, or a selected or dropped folder. **View results** shows what needs changing or confirmation; expand a finding for its evidence and suggested action, or retry unfinished checks. **Forward** lists the report's product names plus configured WeCom or workbench recipients, with a search field on each channel and a scrolling list; it starts with nobody selected and sends only checks on the current channel. When the visible department cannot be read, the dialog shows one line and leaves Send disabled. When operations enable WeCom test mode, the dialog says so and a send is simulated. When the Host has a gateway login, the workbench list is the gateway directory with that login removed, and a failed read disables Send. Each login's result uses a localized reason, including a report or attachment that is too large. Gateway error text is not shown. A shared report opens the same overview and evidence. **Received reports** opens reports shared with the signed-in account on this Host, and reports delivered to the gateway login when one is present. Viewing, exporting, and forwarding saved results never restarts inspection.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Further Exploration](#further-exploration)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

-----

<a id="use-this-package"></a>
## Use this package

Compose the UI with the [inspection kernel](../product-compliance/README.md), file upload, resource, conversation, and right-sidebar services in the company Web profile. This browser plugin has no configuration fields.

```yaml
- name: '@deepseek-ai/dsh-ui-product-compliance'
```

Open Product compliance in the composer tool row; its chip carries the Beta tag. Activation fills `请检测以下商品是否违规：` into the real draft. Continue with links or copy, paste screenshots, choose **Files / ZIP** or **Choose folder**, or drop a folder into the composer. Each folder appears as a collapsed card with its name, image count, and original size. **View contents** loads previews; **Remove** removes the whole folder. Use the blue **Send message** button to submit folders directly, including with empty text. One folder is one product, and text accompanying a single folder belongs to that product. **Adjust groups** opens the optional organizer; mixed loose files, screenshots, or ZIPs still open it before inspection. The inspection covers product titles, main images, details, SKUs, and promotional copy; store headers, avatars, and platform controls are excluded.

To add multiple folders in a browser, select them in the system file manager and drag them into the composer together. Choosing or dropping folders adds only JPG, JPEG, PNG, and WebP files. To inspect text or spreadsheets, choose them through **Files / ZIP**. When the material list is long, scroll inside the organizer; its action buttons remain visible. Folder inspection covers the final submitted selection. Unsubmitted sections do not count as missing; unreadable submitted material remains unchecked.

- Attachments take precedence over links in entered copy. Each loose file or screenshot starts as one suggested product, each selected or dropped folder starts as one group, and each ZIP remains one assignable archive. The organizer submits the operator-confirmed groups over original upload paths; the Host expands archives within their assigned product.
- Copied text with mixed materials or multiple folders starts as a separately named product. Move it to the intended product or merge its group; text is assigned once and is never duplicated across products. Cancel returns the complete captured draft and attachments, and a rejected start keeps edited groups available for retry.
- With no attachments, every URL in the entered text becomes one `links` product after Host validation. A link that is not a Taobao, Tmall, or Pinduoduo merchant goods_detail URL produces an inline input problem without creating a failed report.
- With no attachments or URLs, the entered text becomes one copy-only `materials` product. The fixed sentence alone produces an add-content prompt and remains editable.

Ordinary composer files reuse their completed upload receipts. Folder originals remain local until submission, upload once through the shared file queue, and retain completed receipts for retry. The card shows upload progress. Loose same-name files receive distinct paths, while folder files keep their relative paths. Switching Sessions retains each draft; leaving this mode removes its folder originals while preserving other draft content. A failed submission retains the full draft, attachments, and folder selection. A transport failure during admission reports an unknown outcome and blocks another start across composer remounts: inspect the conversation or saved report before resubmitting. A successful submission saves the original text and attachments as a user message before the report card, releases consumed attachments, and returns to ordinary chat without restoring the fixed sentence. New user messages retain folder membership and display collapsed folder cards after reload or fork; older messages retain their original display. The report stays closed until opened from the card. Activate the mode again to inspect another product.

The Host publication creates and updates one collapsible report card without a model tool-call row. The card and report share the authorized report resource, retain the last available results after a failed read, and offer **Reload report**. The report shows the execution state separately from findings and incomplete checks. The owning Session's report stays on that sheet. A report opened from a dsh share adds the overview counts, per-product bars, and priority list above the same sheet. A single product opens directly on its result; multiple products have a risk-sorted queue, replaced by a compact product selector when the report is narrow. Finding details start collapsed and expand beside their row. Opening a specific finding from the conversation selects and scrolls to it. Original images, quoted text, comparison evidence, and suggested changes stay together.

A technical rule-review failure affects only that category. The report keeps completed results visible and puts short reasons, original-image access, and detailed diagnostics in one collapsed unavailable-check section. Fully checked categories with no findings are counted separately from categories that exclude unread images. **Inspection scope** shows image-read counts; these are not counts of passed images. Reports without image-reading records do not invent counts. Missing workbook evidence affects workbook checks. Missing sections, assessment failures, and unscoped historical failures retain their unavailable results. No findings refers only to inspected content, and a completed job with no usable results says so.

**Retry** appears beside the unavailable-check summary even when it is collapsed, only when the Host marks the selected product recoverable. Unsupported formats have no retry action. Retrying preserves successful recognition and may reassess findings across that product; other products are retained. A failed retry keeps the saved results visible. Report-read failures offer a reload without starting a model round, and Taobao sign-in continues the saved batch. Inspection scope names skipped brand introductions and inapplicable checks. **Workbook reference** retains the selected record, saved default dimension unit, and operations approval; selection controls appear with the relevant workbook information.

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

The composer submit interceptor claims only this focused direct mode and converts the captured draft and attachments to a `links` or `materials` request with the original text. The Host resolves upload receipts and records the admitted user message without starting a chat turn. Generic files cite the composer's staged receipts; images and folder files use the same file-upload service on demand. The UI releases browser-owned attachments only after Host admission, while report and image reads use the shared resource model. One publication identity folds lifecycle updates into one conversation card. Object URLs leave with their preview, and login input has a separate transient lifetime from report data.

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

- [Inspection kernel](../product-compliance/README.md) — sources, rules, and saved results.
- [Checklist report decision](../../../.agents/notes/implemented/feature/2026-10-22-product-inspection-checklist-report.md) — why the report is a fixed sheet whose record-only rows are never "ok".
- [Inspection tools](../tool-product-compliance/README.md) — conversational checks and saved-report queries.
- [Client resources](../../client/resources/README.md) — shared resource lifetime.
- [File upload](../../client/file-upload/README.md) — Session-owned staged files.

<a id="model-experience"></a>
## Model Experience

### Inspection requests and report follow-ups

#### What the model sees

A direct inspection submission is intercepted before the ordinary prompt path. The fixed sentence is removed from the material text but retained in the saved user message. Submission and completion start no ordinary chat turn; the original text and admitted attachments remain in history for a later user-requested conversation. The configured inspection model receives the selected product evidence as described by the [inspection kernel](../product-compliance/README.md). The report's follow-up action exits inspection mode and inserts `reportId` and optional `productId`, asking the conversation model to read saved results through `product_compliance_report`. Editing the draft, viewing results, and operating the temporary login page supply no model input.

#### Token effect

A direct inspection request incurs the kernel's inspection-model calls but no ordinary conversation-model turn. A later sent follow-up includes the retained user messages and attachments in its ordinary conversation cost. Opening, filtering, and previewing saved report content starts no model round.

#### KV Cache effect

A direct inspection request appends its user message without requesting a model response. A later follow-up extends that retained conversation prefix. Browser interactions do not alter model history.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

These limits apply to the browser UI.

- **Grouping needs operator confirmation** — selection structure supplies suggestions, without inferring which screenshots depict the same product. ZIP contents stay together within their assigned product.
- **Folder intake uses the picker or a drop** — compliance mode expands a dropped folder into its files; other modes keep the ordinary composer drop, which refuses a directory. The composer does not browse configured company shared drives, and the Host retains shared-drive operations for other callers.
- **Material formats stay bounded** — images, TXT, Markdown, CSV, TSV, XLSX, and ZIP are inspected. PDF, Word, legacy XLS, and unsupported spreadsheet content are reported as not inspected.
- **Unsubmitted browser files are local** — a page refresh can discard them. Submitted reports live on the Host, and submission failures retain the current draft for retry.
- **Browser interaction requires an active lease** — an unavailable or expired login window must be reopened; a failed release does not continue collection.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>
