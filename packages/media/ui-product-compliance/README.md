---
description: "Submit product links, copy, screenshots, files, ZIP files, or a folder directly from the composer, then review saved evidence and complete private Taobao login."
kind: "package-reference"
---

# @deepseek-ai/dsh-ui-product-compliance

English | [中文](README.zh.md)

## Summary

Start product inspection directly from the composer with links, copy, screenshots, images, files, ZIP files, or one selected or dropped folder. The mode routes the captured input without an ordinary conversation-model turn. The conversation card names up to three problems per product and folds clean products into one line; the saved report opens on the right only when you choose View report or a problem, which selects that problem's evidence. Use the report to filter findings, inspect original evidence, download Excel, or prepare a follow-up without restarting inspection.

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

Open Product compliance in the composer tool row; its chip carries the Beta tag. Activation fills `请检测以下商品是否违规：` into the real draft. Continue with links or copy, paste screenshots, choose **Files / ZIP** or **Choose folder**, or drop a folder into the composer. Each folder appears as a collapsed card with its name, image count, and original size. **View contents** loads previews; **Remove** removes the whole folder. **Start inspection** submits folders directly, including with empty text. One folder is one product, and text accompanying a single folder belongs to that product. **Adjust groups** opens the optional organizer; mixed loose files, screenshots, or ZIPs still open it before inspection. The inspection covers product titles, main images, details, SKUs, and promotional copy; store headers, avatars, and platform controls are excluded.

When choosing or dropping a folder, only files with JPG, JPEG, PNG, or WebP extensions are added; other files are excluded before upload. To inspect text or spreadsheets, choose them through **Files / ZIP**. When the material list is long, scroll inside the organizer; its action buttons remain visible. Folder inspection covers the final submitted selection. Unsubmitted sections do not count as missing; unreadable submitted material remains unchecked.

- Attachments take precedence over links in entered copy. Each loose file or screenshot starts as one suggested product, each selected or dropped folder starts as one group, and each ZIP remains one assignable archive. The organizer submits the operator-confirmed groups over original upload paths; the Host expands archives within their assigned product.
- Copied text with mixed materials or multiple folders starts as a separately named product. Move it to the intended product or merge its group; text is assigned once and is never duplicated across products. Cancel returns the complete captured draft and attachments, and a rejected start keeps edited groups available for retry.
- With no attachments, every URL in the entered text becomes one `links` product after Host validation. A link that is not a Taobao, Tmall, or Pinduoduo merchant goods_detail URL produces an inline input problem without creating a failed report.
- With no attachments or URLs, the entered text becomes one copy-only `materials` product. The fixed sentence alone produces an add-content prompt and remains editable.

Ordinary composer files reuse their completed upload receipts. Folder originals remain local until Start inspection, upload once through the shared file queue, and retain completed receipts for retry. The card shows upload progress. Loose same-name files receive distinct paths, while folder files keep their relative paths. Switching Sessions retains each draft; leaving this mode removes its folder originals while preserving other draft content. A failed submission retains the full draft, attachments, and folder selection. A transport failure during admission reports an unknown outcome and blocks another start across composer remounts: inspect the conversation or saved report before resubmitting. A successful submission saves the original text and attachments as a user message before the report card, releases consumed attachments, and returns to ordinary chat without restoring the fixed sentence. New user messages retain folder membership and display collapsed folder cards after reload or fork; older messages retain their original display. The report stays closed until opened from the card. Activate the mode again to inspect another product.

The Host publication creates and updates one collapsible report card without a model tool-call row. The card reads authoritative report state on mount and reconnect; failed reads retain the publication and offer **Reload report**. It starts expanded, shows the first five products, and reveals the rest on demand. The results pane presents a risk-sorted product queue, the selected issue's image and grouped findings, and details with quoted text and suggested changes. Older reports also show clearer wording for uncertain image attribution and verified spelling corrections, without changing the saved findings. In the side-by-side layout, the selected problem details stay visible while the findings scroll; long details scroll independently. The summary of other checks with no findings stays visible. A local submission without main images marks main-image Logo position as not applicable, excluding it from clean and unchecked counts. **Workbook reference** retains the selected record, its saved default dimension unit when available, and operations approval.

A technical rule-review failure affects only that check. When some images have saved recognition and others do not, the report shows recognized and total image counts, lists the remaining images with original-image access, and retains findings and checked-content results. These checklist results explicitly exclude the remaining images; the product stays incomplete. Missing workbook evidence affects workbook checks. Missing sections, an assessment failure, an unscoped historical failure, or a report with no recognized images keeps the affected checklist unavailable. Counts of unavailable checks refer to categories rather than images. No findings refers only to inspected content.

**Retry failed checks for this product** targets only that product when the Host marks its failures recoverable; unsupported formats have no retry action. Completed inspections place **Retry unrecognized images** beside the remaining image list when images are missing; other failures retain the action beside the unassessed-check summary, including while it is collapsed. Retrying retains successful recognition and may reassess product-wide findings. Recoverable recognition failures suggest retrying instead of assuming poor image quality or incorrect model configuration. Report-read failures retain the last good report and offer an explicit reload without starting a model round. Taobao sign-in continues the saved batch afterwards. The report names skipped brand-introduction images. Missing or ambiguous reference values require manual verification; an operator can select the correct workbook row.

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
