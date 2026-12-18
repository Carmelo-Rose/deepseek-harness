---
kind: "package-reference"
description: "Calculate inventory transfers between projects and download the result from the Web composer."
---

# Inventory reconciliation

English | [中文](README.zh.md)

## Summary

Inventory reconciliation reads the `进货表` and `出库表` sheets in an XLSX workbook. One send accepts up to 10 `.xlsx` workbooks dropped or picked into the composer. The browser reconciles each workbook separately and records that file name and its totals as its own conversation command. Each result card names its workbook and has its own download. A workbook that fails leaves the other results in place and shows that file's failure on its card. Download each result before closing or refreshing the page.

## Table of Contents

- [Run a reconciliation](#run-a-reconciliation)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

<a id="run-a-reconciliation"></a>

## Run a reconciliation

Start Web with `pnpm dsh web`. Drop one or more `.xlsx` workbooks onto the composer, or choose them with the composer's file button, and select Send. Select **Download result** on each card, including when it reports units to review. The first successful reconciliation names an untitled conversation `库存核对-MMDD`, using the host's local date. A send that includes a file that is not `.xlsx`, or more workbooks than `maxWorkbooks` (10 unless the deployment changes it), shows a message and does not drop those files silently.

The receipts, shipments, and optional `期初库存` (opening stock) sheets share a ten-column template. Column B holds the product code. Columns C and D hold product name and specifications in either order, with matching headers. For each product and project, subtract shipments from opening stock plus receipts, then match project deficits against available stock in column order.

The workbook opens on `最终`. The summary matrix reads from the owing project down the rows to the receiving project across the columns, and the same rows and columns to the right list amounts in yuan. An amount is the sum of the matching detail lines after each line is rounded to cents; a zero quantity is 0, and a missing or conflicting price leaves that cell and any total it feeds blank. The filterable detail below it lists the owing project, receiving project, barcode, quantity, unit price, and amount. If the workbook includes `单价表` (unit prices), match its column B product codes to column E prices. The amount is quantity times unit price, rounded to two decimal places. Missing, invalid, or conflicting unit prices leave both price fields blank and are counted once per affected product code. Without the price sheet, the workbook reports quantities with blank prices and amounts.

`往来明细` lists each transfer once. `待核差额` lists uncovered shortages with a separate amount when pricing is available. `库存结余` lists remaining stock. Each detail sheet supports filters and freezes its header row. The workbook uses green for the overview tab, blue for detail and remaining stock, orange for shortages to review, and gray for source sheets.

<a id="model-experience"></a>

## Model Experience

### Composer shortcut and result card

#### What the model sees

For an all-`.xlsx` batch without another tool in focus, the browser inspects sheet names locally. A workbook containing either `进货表` or `出库表` stays local, including incomplete templates. Other workbooks are normal chat attachments and can accompany text. Send the two kinds separately. The entry registers in `conversation.input.left` and stays hidden until a workbook is staged. Deleting the workbook name leaves the mode. The browser computes each workbook separately, and each session command records only that file name and its totals, or the failure category when that workbook cannot be reconciled. Command records are for conversation display and do not enter model context. Workbook bytes remain in the browser.

#### Token effect

Reconciliation makes no model request and consumes no tokens.

#### KV Cache effect

Reconciliation has no model cache effect. Each file name and its totals, or its failure category, remain in the conversation after a restart. Reopen the original workbook to regenerate a download after refreshing the browser.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- One send reconciles at most `maxWorkbooks` workbooks. The default is 10.
- The source sheets use fixed template headers, with blank cells or nonnegative whole numbers in the five project columns. Use text cells for long barcodes to preserve every digit.
- Use the plain inventory template for source sheets with images. The export includes the supported source sheets.
- Builds with this plugin can read both historical `inventory/reconciliation` events and inventory messages sent to a model by earlier test builds. New reconciliations use the standard `command/run` and `command/done` events.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

The reconciliation reads the workbook in a Web Worker. `packages/client/ui-inventory-reconciliation/src/client/workbook.ts` reads and rewrites sheets through ExcelJS, whose model setter names merge ranges `mergeCells` while its getter returns `merges`, and whose sheet view type omits `tabSelected`.

</details>
