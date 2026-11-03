---
kind: "package-reference"
description: "Calculate inventory transfers between projects and download the result from the Web composer."
---

# Inventory reconciliation

English | [中文](README.zh.md)

## Summary

The Inventory reconciliation composer shortcut reads the `进货表` and `出库表` sheets in an XLSX workbook. The browser calculates the result and shows a summary and download in the current conversation. Download the result before closing or refreshing the page.

## Table of Contents

- [Run a reconciliation](#run-a-reconciliation)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

<a id="run-a-reconciliation"></a>

## Run a reconciliation

Start Web with `pnpm dsh web --patch apps/cli/config/examples/inventory-reconciliation.cordis.yml`. Open **More → Inventory reconciliation** in the composer and choose a workbook. Calculation starts on selection. Select **Download result** on the completed card, including when it reports units to review.

The two source sheets use the same ten columns. Product codes in column B identify inventory across both sheets. For each code, the calculation matches project deficits against available stock in column order on both sides. The workbook opens on `最终`, with totals and a matrix that reads from the owing project down the rows to the receiving project across the columns. `往来明细` lists each transfer once. `待核差额` lists uncovered shortages and `库存结余` lists remaining stock. The four report sheets center their contents. Each of the three detail sheets supports filters and freezes its header row.

<a id="model-experience"></a>

## Model Experience

### Composer shortcut and result card

#### What the model sees

The composer chip registers in the `conversation.input.left` slot and the result card registers in `conversation.localActivity`; both stay in the browser page. This package registers no tool, prompt, or Session event, so a model turn carries only the text the user submits.

#### Token effect

No direct tokens; selecting a workbook, calculating, and downloading never enter a model request.

#### KV Cache effect

No direct effect on model requests. The activity and the workbook bytes it owns are released with the browser page.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- The source sheets use fixed template headers, with blank cells or nonnegative whole numbers in the five project columns. Use text cells for long barcodes to preserve every digit.
- Use the plain inventory template for source sheets with images. The export copies the two inventory sheets into a new workbook.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

The reconciliation runs in a Web Worker over the two source sheets and never uploads them. `packages/client/ui-inventory-reconciliation/src/client/workbook.ts` reads and rewrites sheets through ExcelJS, whose model setter names merge ranges `mergeCells` while its getter returns `merges`, and whose sheet view type omits `tabSelected`.

</details>
