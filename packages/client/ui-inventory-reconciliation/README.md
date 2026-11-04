---
kind: "package-reference"
description: "Calculate inventory transfers between projects and download the result from the Web composer."
---

# Inventory reconciliation

English | [中文](README.zh.md)

## Summary

The Inventory reconciliation composer shortcut reads the `进货表` and `出库表` sheets in an XLSX workbook. The chosen file enters the composer; Send calculates in the browser and submits the summary as an ordinary conversation turn. Download the result before closing or refreshing the page.

## Table of Contents

- [Run a reconciliation](#run-a-reconciliation)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

<a id="run-a-reconciliation"></a>

## Run a reconciliation

Start Web with `pnpm dsh web --patch apps/cli/config/examples/inventory-reconciliation.cordis.yml`. Open **More → Inventory reconciliation**, choose a workbook, optionally enter a note, and select Send. Select **Download result** in the conversation, including when it reports units to review.

The two source sheets use the same ten columns. Product codes in column B identify inventory across both sheets. For each code, the calculation matches project deficits against available stock in column order on both sides. The workbook opens on `最终`, with totals and a matrix that reads from the owing project down the rows to the receiving project across the columns. `往来明细` lists each transfer once. `待核差额` lists uncovered shortages and `库存结余` lists remaining stock. The four report sheets center their contents. Each of the three detail sheets supports filters and freezes its header row.

<a id="model-experience"></a>

## Model Experience

### Composer shortcut and result card

#### What the model sees

The composer chip registers in `conversation.input.left`. Once the browser finishes calculating, the ordinary user message includes the file name, user note, and totals. The selected model receives those facts and replies in the same Session. The workbook and output bytes remain in the browser.

#### Token effect

The submitted note, file name, totals, and model reply consume tokens. Workbook contents do not enter the request.

#### KV Cache effect

The submitted message and reply remain in conversation history and follow the selected provider's cache behavior. The result file is released with the browser page.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- The source sheets use fixed template headers, with blank cells or nonnegative whole numbers in the five project columns. Use text cells for long barcodes to preserve every digit.
- Use the plain inventory template for source sheets with images. The export copies the two inventory sheets into a new workbook.
- Historical `inventory/reconciliation` events from test builds remain readable in versions containing this plugin. Older builds that do not recognize those events cannot open those Sessions; new submissions use ordinary Session messages.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

The reconciliation runs in a Web Worker over the two source sheets and never uploads them. `packages/client/ui-inventory-reconciliation/src/client/workbook.ts` reads and rewrites sheets through ExcelJS, whose model setter names merge ranges `mergeCells` while its getter returns `merges`, and whose sheet view type omits `tabSelected`.

</details>
