---
description: "Register receipts and invoices, review allocations and export a shared finance ledger."
kind: "package-reference"
---

# @deepseek-ai/dsh-tool-invoice-tracking

English | [中文](README.zh.md)

## Summary

Finance members share a ledger and archived originals across accounts. Upload receipts, invoice PDFs or Zhejiang tax download screenshots in any order. The standalone local preset retains its two-sheet demonstration workbook.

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

Web standard and PTC include this plugin. Configure an absolute local `finance.root` outside the BC tenant tree and assign the finance role. The gateway supplies `DSH_FINANCE_ENABLED=1`, `DSH_FINANCE_ROOT` and `DSH_FINANCE_ACTOR`. Managed accounts without a grant get no ledger tools. Use an image-capable model, Office rendering and a writable local workspace.

1. Upload the batch. Check the invoice title, parties, date and total. Clear one-to-one amounts match automatically. Review splits, combinations, partial payments and suspected duplicates after registration. Skipping a choice leaves balances unchanged.
2. Ask for outstanding receipts by supplier or date, download an original, or export `回单明细`, `发票明细` and `匹配跟踪` in one Excel snapshot. Confirm edits, reversals and voids in the conversation. Local edits to exports do not update the ledger.

A later upload can complete an earlier month. The ledger starts empty. Upload older receipts as needed. There is no scheduled reminder or spreadsheet import. Outside BC, upload a receipt first and then the invoice in the same workspace to append to `发票跟踪演示.xlsx`.

The shared ledger reads the labelled invoice number and the two name columns from the PDF before checking for duplicates. It keeps leading zeros and reports fields replaced from the PDF. Verify the receipt separately. The payer corresponds to the buyer and the payee to the seller, including when your company receives payment and issues the invoice.

The confirmation card covers the latest upload and related older entries, including split payments. Ask to review all pending entries to reopen unrelated cases. When two unallocated documents in the batch have equal amounts and only one party matches, the tool flags the differing side for inspection. Check both originals before approving an allocation or correcting a record.

When every uploaded file already belongs to an active entry, the latest workbook appears without another registration. Use `listOnly=true` to list attachments only. After batch confirmation, a batch with registered documents exports a complete workbook to the local workspace, including when no choices were needed. The Web Client opens the workbook in the right sidebar. Select the file card in the conversation to reopen that snapshot. If export fails, registrations remain saved and `invoice_export` can retry. An empty batch creates no workbook.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

The published package includes the shared store imported at preset startup and the finance and QR modules loaded on demand. The gateway owns access and identity. SQLite stores documents, originals, allocations in integer fen and before/after audit entries in `invoices.sqlite`. Review waits outside the transaction. A stale revision requires a fresh decision. Archive data survives session deletion. Restrict the directory with host permissions and back it up as a database. Processes with unrestricted access under the same operating system identity share that trust boundary.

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

In finance mode, `invoice_uploads` lists the last user batch. Use `invoice_receipt_preview` with the upload index to inspect a receipt image in chat without running shell commands or converting a document. `invoice_fetch_pdf` retrieves an original. After registration, `invoice_reconcile` and `invoice_confirm_batch` separate automatic decisions from human choices. Use `invoice_allocate` and `invoice_correct` for reviewed changes. `invoice_query`, `invoice_history`, `invoice_original` and `invoice_export` provide balances, history and files. The standalone tools return a workbook path, sheet and row.

#### Token effect

The active role determines the fixed tool declarations. Document content, unresolved choices and query pages determine the variable cost.

#### KV Cache effect

The declarations stay fixed while the plugin is mounted. Calls and results append to the conversation without injecting the workbook into the prompt.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- **Retrieval** — The host needs Chrome with a desktop session. Only Zhejiang tax download codes are supported. Retry failed retrievals or upload the PDF. The upload limit is 32 MB per original and the QR flow accepts up to 20 MB.
- **Recognition** — PDF verification uses the first page. An unreadable number or name layout prevents automatic allocation. Registration accepts 8 or 20 digits for invoice numbers and holds other formats for correction. On Windows with Chinese OCR, two enlarged views of a receipt cross-check explicitly labelled payer and payee names. If a vertical rule interrupts one reading, a third view can confirm the submitted name only when two clean readings agree with it. Receipt registration returns the stored names in `registered` and the file key for `invoice_original` in `original`. When both readings agree on a single Chinese character correction in an otherwise identical name, registration reports the correction and retains the supplied business annotation. Conflicting or truncated readings require review. Other layouts and hosts rely on the model. A bank name ending in the individual business annotation “（个体工商户）” can prompt a same-amount review when all other names agree. It never authorizes automatic matching across that difference. Re-uploading a file does not rewrite an existing record.
- **Scope** — Matching does not certify tax validity or settle a bank payment. Human review can allocate combinations beyond the suggested candidates. The standalone workbook only appends rows and has no shared archive.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

The [preset integration test](../../bundle/web-app/tests/invoice-tracking.spec.ts) supplies extracted fields. Package tests cover reconciliation, SQLite transactions, exports and QR restrictions. They do not establish recognition accuracy or availability of the live tax site.

</details>
