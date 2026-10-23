---
description: "Inspect product material batches, review saved evidence, and complete private Taobao login from the conversation."
kind: "package-reference"
---

# @deepseek-ai/dsh-ui-product-compliance

English | [中文](README.zh.md)

## Summary

Check product links, pasted copy, screenshots, folders, ZIP files, and configured company drives from the conversation. Preview product grouping and material sections before submitting a material batch. Open the saved report to filter findings, inspect original evidence, download Excel, or prepare a follow-up without restarting detection.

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

Open Product compliance in the composer tool row; its chip carries the Beta tag. This version offers Taobao links only. Paste one link per line and choose Fill conversation to prepare an editable request, then send it from the composer to start checking. The chip stays selected until its exit control is used. When the shared Taobao browser is signed out, Scan to sign in opens its login page inside the dialog; the fill action stays disabled until sign-in completes. Signed-in account details are hidden. The material and shared-drive forms stay in the code but are hidden.

One compact tool row records the submission. The collapsible report card shows batch progress or change and confirmation counts, with a verdict for each product. It starts expanded, shows the first five products, and reveals the rest on demand. Viewing a product opens the results pane at that product; submission leaves the pane closed. The results pane is a three-pane workbench: an overlapping product-status filter and risk-sorted product queue, the selected product's grouped inspection sheet, and a persistent evidence pane with the marked image, quoted text, location, and suggested change. The Unchecked filter includes unfinished products and missing or partial collection. Internal price and approval records remain separate from automated confirmations, OK rows share an expandable summary, and store banners and reviews remain out of scope. A failed product shows its cause and Retry; when Taobao asks for verification mid-batch, Scan to sign in continues the batch afterwards. Rule ids, the model, and coordinates stay in the Excel export and the audit records.

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

The generated Agent-scoped Remote face supplies all Host operations. The UI retains unsent form state, while report and image reads use the shared resource model. One publication identity folds lifecycle updates into one conversation card. Object URLs leave with their preview, and login input has a separate transient lifetime from report data.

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

A sent inspection draft is an ordinary user message with the prefix `请检测以下商品是否违规：` and one product link per line. The model starts the batch through `product_compliance_check`. A sent follow-up includes `reportId` and optional `productId` and asks the model to read saved results through `product_compliance_report`. Filling the draft, viewing results, and operating the temporary login page supply no model input.

#### Token effect

A sent request or follow-up has the ordinary user-message cost. Opening, filtering, and previewing saved report content starts no model round.

#### KV Cache effect

A sent request or follow-up appends after the reusable request prefix. Browser interactions do not alter model history.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

These limits apply to the browser UI.

- **Unsent intake is local** — selections survive closing the dialog while its composer entry remains mounted, but not a page refresh. Submitted reports live on the Host.
- **Drive availability is Host availability** — reconnecting the browser computer alone cannot mount a drive missing from the Host process. Refresh shows the current Host probe.
- **Browser interaction requires an active lease** — an unavailable or expired login window must be reopened; a failed release does not continue collection.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>
