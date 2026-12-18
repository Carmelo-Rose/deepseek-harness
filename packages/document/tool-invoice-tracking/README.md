---
description: "Record bank receipts and supplier invoices in a two-sheet Excel workbook shared by sessions in one workspace."
kind: "package-reference"
---

# @deepseek-ai/dsh-tool-invoice-tracking

English | [中文](README.zh.md)

## Summary

Upload a bank payment receipt in one conversation and its supplier invoice in another conversation in the same local workspace. The model reads the documents. Two tools append the extracted fields to separate sheets in `发票跟踪演示.xlsx`. The workbook stays in the workspace between uploads.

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

The Web standard and PTC presets include this plugin. Use a dedicated, writable local workspace with redacted samples and an image-capable model. Scanned PDFs also require a working Office renderer.

1. Upload a bank receipt. Open the linked workbook and compare the payer, payee, transaction time, amount and note in `回单明细` with the original.
2. Start another conversation in the same directory and upload only the invoice. Check the invoice number, date, buyer, seller and total in `发票明细`. The first sheet retains the receipt.

If the invoice tool cannot find the workbook, check the workspace and filename. It cannot create a substitute. After an uncertain result, inspect the workbook before retrying because each successful call appends a row.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

The session directory determines the file path. Neither tool accepts a path. The plugin refuses read-only sessions and remote filesystems. The workbook holds the records across sessions, so no running task or access to another conversation’s attachments is required.

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

- [Document tools](../tool-document/README.md) describe how to render a PDF for the model.
- [Web application](../../bundle/web-app/README.md) describes the available presets.

<a id="model-experience"></a>
## Model Experience

### register_bank_receipt, register_supplier_invoice

#### What the model sees

The prompt routes receipt uploads to `register_bank_receipt` and invoice uploads to `register_supplier_invoice` unless the user requests another action. Both tools return the workbook path, sheet name and row number. The model must ask about unreadable required fields.

#### Token effect

Two tool declarations and one routing instruction add fixed context. The input documents and extracted fields determine the remaining token cost.

#### KV Cache effect

The declarations stay fixed while the plugin is mounted. Calls and results append to the conversation without injecting the workbook into the prompt.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- **Single workbook per directory** — each workspace keeps one `发票跟踪演示.xlsx`; anyone with file access can read its records.
- **Extraction depends on the model and the document** — unrecognized or ambiguous fields require user confirmation; the tools do not measure recognition accuracy.
- **No tax or reconciliation checks** — the tools do not verify tax data, reconcile payments, suppress duplicate entries or monitor email.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

The [preset integration test](../../bundle/web-app/tests/invoice-tracking.spec.ts) exercises two sessions with supplied fields. It does not measure document recognition.

</details>
