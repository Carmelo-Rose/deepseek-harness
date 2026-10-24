---
description: "Submit product links, copy, screenshots, files, ZIP files, or a folder directly from the composer, then review saved evidence and complete private Taobao login."
kind: "package-reference"
---

# @deepseek-ai/dsh-ui-product-compliance

English | [中文](README.zh.md)

## Summary

Start product inspection directly from the composer with links, copy, screenshots, images, files, ZIP files, or one selected folder. The mode routes the captured input without an ordinary conversation-model turn and opens the saved report after submission succeeds. Use the report to filter findings, inspect original evidence, download Excel, or prepare a follow-up without restarting inspection.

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

Open Product compliance in the composer tool row; its chip carries the Beta tag. Activation fills `请检测以下商品是否违规：` into the real draft. Continue with links or copy, paste a screenshot, or choose **Files / ZIP** or **Choose folder**. The folder action shows the selected file count. Send from the composer to start inspection; there is no source dialog, tab, grouping preview, or section confirmation.

- Any attachment or selected folder takes precedence: all files and entered copy form one `materials` product, and URLs in the copy are not fetched. A folder or ZIP remains one product.
- With no attachments, every URL in the entered text becomes one `links` product after Host validation. A non-Taobao or invalid URL produces an inline input problem without creating a failed report.
- With no attachments or URLs, the entered text becomes one copy-only `materials` product. The fixed sentence alone produces an add-content prompt and remains editable.

Ordinary composer files reuse their completed upload receipts. Images, pasted screenshots, and folder contents upload only when needed; loose images receive distinct paths even when their filenames match, while folder files keep their relative paths. A failed submission retains the full draft, attachments, and folder selection. A successful submission saves the original text and attachments as a user message before the report card, releases consumed attachments, clears the folder selection, returns to ordinary chat without restoring the fixed sentence, and opens the report on the right. Activate the mode again to inspect another product.

The Host publication creates and updates one collapsible report card without a model tool-call row. The card shows batch progress or change and confirmation counts, with a verdict for each product. It starts expanded, shows the first five products, and reveals the rest on demand. The automatically opened results pane is a three-pane workbench: an overlapping product-status filter and risk-sorted product queue, the selected product's grouped inspection sheet, and a persistent evidence pane with the marked image, quoted text, location, and suggested change. The Unchecked filter includes unfinished products and missing or partial collection. Internal price and approval records remain separate from automated confirmations, OK rows share an expandable summary, and store banners and reviews remain out of scope. A failed product shows its cause and Retry; when Taobao asks for verification, Scan to sign in continues the batch afterwards. Rule ids, the model, and coordinates stay in the Excel export and the audit records.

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

- **One material product per submission** — attachments, a folder, or a ZIP are not split automatically. Submit another product separately.
- **No pre-submit organizer** — the composer does not preview or correct grouping, accept a dragged folder, or browse configured company shared drives. The Host retains its shared-drive operations for other callers.
- **Material formats stay bounded** — images, TXT, Markdown, CSV, TSV, XLSX, and ZIP are inspected. PDF, Word, legacy XLS, and unsupported spreadsheet content are reported as not inspected.
- **Unsubmitted browser files are local** — a page refresh can discard them. Submitted reports live on the Host, and submission failures retain the current draft for retry.
- **Browser interaction requires an active lease** — an unavailable or expired login window must be reopened; a failed release does not continue collection.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>
