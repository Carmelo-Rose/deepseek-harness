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

Open Product compliance in the composer tool row. The material form accepts individual files, whole folders, ZIP files, pasted screenshots, and plain copy. Folder paths distinguish matching filenames. An unreadable folder leaves the existing selection intact. Folder reads preserve files added while reading; preview and inspection wait for those reads. Clearing the selection or closing the form discards unfinished reads. Choose one product for the whole selection or one per first-level folder; preview the products, confirm sections, and explicitly confirm grouping before starting.

Images & copy guides users from adding material to Preview & confirm, then Start inspection after confirmation. Unavailable actions show a short reason; the optional batch name stays collapsed. The dialog keeps its heading, source selection, and actions available while the material list scrolls.

Unavailable company roots stay disabled; Refresh probes the roots again. Browsing is read only, and the selected folder remains the inspection source rather than becoming a workspace. The report history belongs to the current conversation.

Configuration failures identify the missing inspection service and retain the batch for retry. Host diagnostics are excluded from user-facing messages.

Report cards open a saved right-sidebar report. Product, status, and rule filters work on the saved results. Original images open in the shared lightbox; captured text locations and image coordinates remain beside each finding. Follow-up buttons fill an empty composer with report coordinates and never replace a draft, attachments, or an engaged tool.

The report separates issues, suspected risks, evidence-needed items, and unchecked material in whole-batch counts. Findings use localized business rule names and show suggested actions before expandable evidence. Inspection details retain rule identifiers, model information, refresh, and relevant Taobao sign-out controls. Unfinished reports offer continuation or verification as the next action.

A completed product with no issue or suspected risk shows “No issues found in checked content.” Missing evidence and unchecked items remain listed and counted in the product summary. The report states that these results do not imply overall approval. Filters do not change the product judgment or those counts.

A report waiting for Taobao verification opens a temporary server-browser window. Mouse, drag, scroll, keys, and pasted text address that leased page. Completing verification releases browser control before continuing collection. Closing the window stops new input and releases the lease; screenshots and typed values are not uploaded as materials.

-----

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
- [Inspection tools](../tool-product-compliance/README.md) — conversational checks and saved-report queries.
- [Client resources](../../client/resources/README.md) — shared resource lifetime.
- [File upload](../../client/file-upload/README.md) — Session-owned staged files.

<a id="model-experience"></a>
## Model Experience

### Report follow-ups

#### What the model sees

Only the follow-up the user sends enters the ordinary conversation. It includes `reportId` and optional `productId` and asks the model to read saved results through `product_compliance_report`; viewing results and operating the temporary login page supply no model input. Detection calls belong to the kernel and its tool consumer.

#### Token effect

A sent follow-up has the ordinary user-message cost. Opening, filtering, and previewing saved report content starts no model round.

#### KV Cache effect

A sent follow-up appends after the reusable request prefix. Browser interactions do not alter model history.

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
