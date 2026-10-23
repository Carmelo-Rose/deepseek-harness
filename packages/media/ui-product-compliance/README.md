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

Open Product compliance in the composer tool row; its chip carries the Beta tag. This version offers Taobao links only: the dialog first shows whether the server's shared Taobao browser is signed in. When it is not, Scan to sign in opens the Taobao login page inside the dialog; checking starts only after sign-in. The material and shared-drive forms stay in the code but are hidden.

The report card states the result in one line: how many items to change and to confirm, or why the check failed. The results pane follows the company inspection sheet: each product starts with a verdict and the sections read, items to change show a thumbnail with the marked region, the quoted text, and the fix, and every sheet row then reads change, confirm, OK, compare with internal records, or not checked. Store banners and reviews are out of scope. A failed product shows its cause and Retry; when Taobao asks for verification mid-batch, Scan to sign in continues the batch afterwards. Rule ids, the model, and coordinates stay in the Excel export and the audit records.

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
