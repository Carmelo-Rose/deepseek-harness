# Agent Note: Product inspection report reads as an honest checklist

Status: implemented

English | [中文](2026-10-22-product-inspection-checklist-report.zh.md)

## Problem

A merchant's listing inspection follows a fixed company sheet, and each row is a rule family that the business checks. A single clean-or-not verdict misleads for two reasons. Some rows cannot be decided from the listing: the price floor depends on internal price tables, and approval status depends on sign-off records. Other rows are not read at all in this release, such as store banners and reviews. A model that reports nothing for such a row does not mean the row passed. An operator who sees one green verdict cannot tell "checked and clean" from "not checked here".

## Decision

The saved report is the company inspection sheet, not a list of raw model findings.

- **Fixed rows in fixed order.** `CHECKLIST` in `packages/media/ui-product-compliance/src/client/report-view.ts` lists 17 rows, from `row.price` to `row.model`. Each row collects the saved findings whose `ruleId` it names.
- **Five answers per row.** `checklist()` gives every row one `ChecklistStatus`:
  - `fix`: at least one finding has status `issue`.
  - `confirm`: findings exist, none of them `issue` (`suspected` or `needs-evidence`).
  - `record`: no finding, and the row is record-only (`row.price` or `row.approval`). It reads "要对照内部价格表核对，系统查不了" or "要对照审核 / 签批记录核对，系统查不了".
  - `ok`: no finding, and the product has completed. It reads "没问题".
  - `unchecked`: the product has not completed yet.
- **Record-only rows are never `ok`.** A completed product with no price or approval observation still shows `record`. The system cannot see the internal price table or the approval records, so it must not imply they passed.
- **Placeholders are not confirmations.** `isRecordPlaceholder()` recognizes the fixed "needs internal records" entry: a finding under `price-floor`, `approval-status` or `parameter-accuracy` with an empty quote and no asset. Row answers and the confirm count both skip it.
- **Out-of-scope rows stay visible.** Store banners and reviews appear on the sheet as "本版不查" rather than disappearing.
- **Observations outside the sheet stay visible.** A finding whose `ruleId` matches no row is listed under "其他" (`otherFindings()`). Sections that were not read appear under "没检查到的内容" (`uncheckedNotes()`).
- **Verdict line.** The product line counts `issue` findings as fixes and the rows answered `confirm` as confirmations. The verdict can read "没发现要改的问题" while `record` rows still need a manual check.

## Testing

`packages/media/ui-product-compliance/tests/report.client.spec.tsx` pins the sheet: row answers and their texts, placeholder exclusion, "其他" and unchecked lists, verdict wording for fix-only and confirm-only products, overlapping product-status filters, one selected product, keyboard navigation, persistent evidence selection, and the card headline counts.

## Alternatives considered

**A single pass or fail verdict per product.** This is the simplest report, but it drops which rule failed and merges "not checkable here" into "clean". It lost.

**Answering record-only rows `ok` when the model finds nothing.** The sheet then looks complete, but it asserts a check the system never performed. It lost; the price and approval rows keep the `record` answer.

**Hiding empty record-only rows.** The sheet gets shorter, but the operator would not learn that these checks remain manual. It lost.

**Counting placeholders as confirmations.** The "需确认" count would then include entries that name no observation. It lost.

**Showing unread material as clean.** A running product or an out-of-scope area would look inspected. It lost: out-of-scope rows say "本版不查", and unread sections are listed separately.

## Consequences

Operators get a sheet they can act on row by row, and the report never claims a check it did not run. The cost is visible: a product with no fixes can still need manual confirmation of its `record` rows, so "没发现要改的问题" is not a full pass. Mapping a rule to a row is code, so a new rule that belongs in an existing row must be added to `CHECKLIST`. Any rule absent from `CHECKLIST` falls into "其他" rather than a row.
