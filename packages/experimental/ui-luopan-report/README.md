---
description: "Luopan daily-report cards, paged sidebar reading, and report-aware questions for the Web client."
kind: package-reference
---

# @deepseek-ai/dsh-experimental-ui-luopan-report

English | [中文](README.zh.md)

Renders `luopan/report-published` events as permanent Chat summary cards and opens full reports in the right sidebar. It uses the [Conversation](../../../docs/subsystems/conversation.md) and sidebar extension points; it does not start a model turn when a report arrives or opens.

## Summary

Web cards and sidebar pages for the luopan daily report: frozen events and board snapshots loaded page by page as the reader scrolls, retryable reads, and one editable report-level question that carries an answer format. No model turn starts on arrival, open, or draft insertion; submitted questions reach the Luopan tools with the `reportId` pinned, and the gateway preserves deep links through login.

## Table of Contents

- [Summary](#summary)
- [Use this package](#use-this-package)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

<a id="use-this-package"></a>
## Use this package

Compose this package beside [luopan-report](../luopan-report/README.md) and [tool-luopan](../tool-luopan/README.md) in a Web profile. The gateway tenant overlay includes all three. The Host report plugin authorizes every data read using the published report in the current tenant's Session.

Cards show the lane, movement total, collected secondary-category count, and first-level category counts sorted by descending movement count. Only non-zero collection failures appear. The timestamp names the batch freeze time and displays `YYYY-MM-DD HH:mm` in Beijing time, independent of the browser timezone. The sidebar opens on rank movements sorted by largest climb. The header names the lane and `MM-DD` date and has no movement, category, failure, finish, or backlog line. **Ask about report** is the only follow-up, beside a round pill that appears only when the report spans more than one collection round (all rounds for movements, the latest round for the board). The category group shows **All** with no count, up to three common categories chosen by frozen event count (the current category stays visible when it is outside that set), and an always-visible **All categories** button. That button opens a vertical list the pointer can scroll to the last category. Category buttons show names only. The current category stays pressed on its chip and selected in the list. The same toolbar keeps the view segmented control, the movement-type filter chip, a search icon that expands into the title search, the climb/rank sort, and a list/grid layout switch that the browser remembers. List rows and grid tiles show the image, a one-line title, the price, and the rank change. Shop, payment band, leaf category, and board clicks and card orders appear inside **Details**, which is expanded by default and can be collapsed. The rank block leads with what the sort orders by: the climb under climb sort, with the previous and current rank beneath, and the current rank under rank sort and on the board, with the movement beneath; a product without a previous rank reads as a new entry. The title opens the product page in a new tab, and clicking the image enlarges it in a preview dialog. Rows load in pages as the reader nears the end, with the loaded count under the list and skeleton rows at first; failed reads offer retry, and changing filters cancels outstanding reads. Report follow-up stays **Ask about report**. Asking about one product is only on the picks detail, and it only fills the composer.

Links of the form `/?session=luopan-main-YYYY-MM-DD&report=1` authorize the report before selecting its existing Session and opening the corresponding sidebar tab. The gateway preserves a signed local destination through login, failed password attempts, and account switching. A mismatched recipient sees an account-switch page without report data.

`luopan/picks-published` events render as recommendation cards in the daily Session `推荐 · <date>`. The header reads AI选品 with the category and the count of rows on screen (the source tag is never shown). Algorithm rows scored from that day's published batches, and buyer selections from the handoff snapshot, arrive on the same reply and count in the header after the rows load. A copy with no published batch, or a snapshot with no selection, shows that source's empty line; a failed read keeps the published count and does not invent products. The ranking window stays, and an **Updated** badge appears when the day already held a sheet of that category. Rows load from `/__luopan/picks/items` when the card renders. The card shows legacy imported checks under 导入核查 and groups scored products and buyer selections without a configured leg under 算法推荐. Other delivery legs use their configured labels in both the list and the product detail. A leg with a recorded empty delivery and no products shows an empty-delivery notice. Every other verdict is one collapsed group, 不建议跟 · N 款, noted as 导入时的结论，不是你跳过的. Each row keeps a thumbnail slot (the collector image when it has an http(s) URL, otherwise a plain placeholder), the title, 已加入测款 or 已跳过 when decided, and aligned Douyin price, buying price, and multiple columns. The list does not show climb, round counts, or rank trails. A title with an http(s) product URL opens that page in a new tab. A missing, empty, or non-http(s) product URL stays ordinary text. Clicking a main image opens a preview. The preview closes from the backdrop or Escape. A placeholder stays empty. The rest of the row, outside the title and the thumbnail, opens the in-app detail. The multiple column hides when the card is narrow. A Douyin price cell is reduced to its first price or band and shown muted when it was read out of a remark; a multiple shows with one decimal, rounded down, or as a range. A confirmed buying price shows as `¥52`, the cheapest unconfirmed 1688 lead as `≈¥18`, otherwise `未找到` or `未确认`. After the rows load, the card opens the first 推荐 in the right sidebar; closing that tab leaves it closed. The header uses the accent color for **测款库**, or **测款库 · N** when the library has products. Rows have no add, ask, or skip control. That control switches the one right-sidebar tab for that card (`dsh-resource://luopan-picks/<Session>/<card>`), and the card marks the product it shows. The detail title follows the same product-URL rule, and clicking its image opens the same preview. The detail leads with the reason and the three prices. **Add to testing** is the solid action, **Ask about this product** is quieter text beside it, and **Skip** is a text link below. Confirming add or skip moves to the next product. Algorithm climb appears only in the detail, once: the signal name in gray, the current place as 现第 N 名, and one trail such as 连上 4 轮 · #28 → #21 → #15 → #9. Imported rows have no climb. Empty 1688 sourcing, market, and check-note blocks are omitted, including their titles. The names 稳步连涨, 黑马急升, and 高开新进 appear there as plain text. Skip opens a dialog with reasons grouped by their effect. Skip directly is selected by default and applies only to the current product. A brand reason records a shop block preference when the shop is known. A style reason records a preference to lower the weight of similar products. These preferences stay on the current page for review and do not change recommendation ranking. The confirmation names the preference recorded. Decided rows read 已加入测款 or 已跳过 in gray. After any decision the card links to this batch's added and skipped lists. After adding a product, **View test library** opens that product directly. The card header opens the first pending product or the first filled product when all results are saved. The library lists pending products first and gives each row a **Fill result** or **View result** action. Pick a result and use **Save result** to record it, or **Cancel** to discard the selection. A saved result shows its review and can be edited or withdrawn. Withdrawing returns the product to the pending group with its original added date. **Remove from test library** uses a distinct icon and confirms once the product has left the library. When a result is saved, the control explains that adding the same product again on that card restores the result. The original added date and any saved result survive a page reload. Manage preferences opens from the skip confirmation or the dialog. It can remove individual preferences or reset them all. Asking only fills the composer. Report cards stay on movement detail and board snapshot, and a report card keeps only **View full report**. Links of the form `/?session=luopan-picks-YYYY-MM-DD&picks=1` read that card before selecting its Session.

<a id="model-experience"></a>
## Model Experience

### Report arrival

#### What the model sees

A `luopan/report-published` event renders as a permanent Chat card with the lane, Beijing batch freeze time, movement and collected-category counts, a category distribution, and non-zero collection failures; no model message is produced.

#### Token effect

None while rendering; only the event's own log history exists.

#### KV Cache effect

None; the card is Session history and opening a report adds no request traffic.

### Report questions

#### What the model sees

**Ask about report** places one editable question in the current Session's main composer, including the selected report number and Beijing batch freeze time. The question asks for at most five products that deserve attention. It ends with an answer format: a word limit, one table giving each product a verdict, at most three points written as possible cause, evidence, and what still needs verifying, and one next step. Its rules forbid computing multiples from masked bands, asserting traffic sources or causes of rank changes, filling in data the tool results lack, and reading a new entry as a continuous rank. An existing draft or attachment is preserved and the user is asked to resolve it first. Sending the draft creates the ordinary logged user message; the prompt asks the model to pass `reportId` to the Luopan tools, whose Host executor independently enforces report ownership and allowed scopes.

#### Token effect

None until the user sends the draft; then the ordinary user-message history, including the answer-format paragraph of roughly 150–250 tokens, and subsequent tool calls and results.

#### KV Cache effect

None until the user sends the draft; then append-only tool reads do not invalidate existing cache entries.

### Product follow-up

#### What the model sees

**Ask about this product** places one editable draft in the current Session's composer. The draft names the product title and, when the sheet has one, the reason. It does not send. Opening a detail or switching products does not write a draft. An occupied composer is left as it is and the detail says so.

#### Token effect

None until the user sends the draft; then the ordinary user-message history.

#### KV Cache effect

None until the user sends the draft.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- The collector database must retain the batches, events, and snapshots referenced by published reports. Reports do not copy product rows into the Session log.
- Product links and images come from the collector and require browser access to their HTTP(S) destinations.
- The gateway's lane recipients, workspace, shared token, database path, and collector delivery switch remain deployment configuration.
- The test library reads and saves through the Host. A failed read offers retry. A save updates the visible library after acknowledgement and keeps an unsaved result draft available to retry. Skips and screening preferences stay in the current page.
- Algorithm rows come from a read-only compass copy scored for the card's Beijing date, and buyer selections come from a local handoff snapshot. Neither section uses fixed sample products. A missing copy or snapshot is an empty line. The list does not repeat the climb that the detail shows. Stored sheet rows still have no climb of their own.

<a id="dev-note"></a>
### Dev Note

No runtime invariant companion is published: this package renders logged facts and request-local query results; it owns no independent Host state to compare. Browser response schemas validate the report payloads before rendering. Host data routes, including any candidate routes, and tool authorization remain with their owning packages.
