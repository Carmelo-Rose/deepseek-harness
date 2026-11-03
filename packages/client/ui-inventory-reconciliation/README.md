---
kind: "package-reference"
description: "Calculate inventory transfers between projects and download the result from the Web composer."
---

# Inventory reconciliation

English | [中文](README.zh.md)

## Summary

The Inventory reconciliation composer shortcut reads the `进货表` and `出库表` sheets in an XLSX workbook. It downloads a copy of both source sheets and a new `最终` sheet. The browser processes the workbook and keeps the selected file and result in the dialog until it closes or the selection changes.

## Table of Contents

- [Run a reconciliation](#run-a-reconciliation)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)

<a id="run-a-reconciliation"></a>

## Run a reconciliation

Start Web with `pnpm dsh web --patch apps/cli/config/examples/inventory-reconciliation.cordis.yml`. Open **More → Inventory reconciliation** in the composer, choose the workbook, select **Calculate**, then **Download result**.

The two source sheets use the same ten columns. Product codes in column B identify inventory across both sheets. For each code, the five project columns supply receipts and shipments. The calculation matches project deficits against available stock in column order on both sides. The final sheet groups what each project owes and what others owe it, then lists unmatched shortages and remaining stock. Each transfer contributes once to the displayed totals.

<a id="model-experience"></a>

## Model Experience

This shortcut runs inside the browser. It adds no model tools, messages, tokens, or KV-cache inputs.

<a id="known-limitations-and-deferred-work"></a>

## Known Limitations and Deferred Work

- The source sheets use fixed template headers, with blank cells or nonnegative whole numbers in the five project columns. Use text cells for long barcodes to preserve every digit.
- Use the plain inventory template for source sheets with images. The export copies the two inventory sheets into a new workbook.
