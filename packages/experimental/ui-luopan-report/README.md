---
description: "Luopan daily-report cards, paged sidebar reading, and report-aware questions for the Web client."
kind: package-reference
---

# @deepseek-ai/dsh-experimental-ui-luopan-report

English | [中文](README.zh.md)

Renders `luopan/report-published` events as permanent Chat summary cards and opens full reports in the right sidebar. It uses the [Conversation](../../../docs/subsystems/conversation.md) and sidebar extension points; it does not start a model turn when a report arrives or opens.

## Summary

Web cards and sidebar pages for the luopan daily report: frozen events and board snapshots loaded page by page as the reader scrolls, retryable reads, a lane-wide candidate list kept by the Host, and editable report-aware questions that carry an answer format. No model turn starts on arrival, open, or draft insertion; submitted questions reach the Luopan tools with the `reportId` pinned, and the gateway preserves deep links through login.

## Table of Contents

- [Summary](#summary)
- [Use this package](#use-this-package)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

<a id="use-this-package"></a>
## Use this package

Compose this package beside [luopan-report](../luopan-report/README.md) and [tool-luopan](../tool-luopan/README.md) in a Web profile. The gateway tenant overlay includes all three. The Host report plugin authorizes every data read using the published report in the current tenant's Session.

Cards show the lane, movement total, collected secondary-category count, and first-level category counts sorted by descending movement count. Only non-zero collection failures appear. The timestamp names the batch freeze time and displays `YYYY-MM-DD HH:mm` in Beijing time, independent of the browser timezone. The sidebar opens on rank movements sorted by largest climb. The header names the lane and `MM-DD` date and states the movement and category counts, the finish time, and the rounds a backlog batch merged in one line; the failed-category count appears, in red, only when it is non-zero. **Ask about report** is its primary action, beside a round pill that appears only when the report spans more than one collection round (all rounds for movements, the latest round for the board). One toolbar row holds the view segmented control, board chips that carry each board's frozen event count and filter both views (long names are shortened, with the full name on hover), a movement-type filter chip, a search icon that expands into the title search, the climb/rank sort, and a list/grid layout switch that the browser remembers. List rows show a 112px image, a one-line title, the leaf category tag and shop, the price, and the payment band with thousands written as `k`; the board adds clicks and card orders. The rank block leads with what the sort orders by: the climb under climb sort, with the previous and current rank beneath, and the current rank under rank sort and on the board, with the movement beneath; a product without a previous rank reads as a new entry. The grid shows three square images per line, each with the same rank badge, above the title, price, and payment band. The title opens the product page in a new tab, clicking the image enlarges it in a preview dialog, and ask is the only command button, shown on hover or keyboard focus. Rows load in pages as the reader nears the end, with the loaded count under the list and skeleton rows at first; failed reads offer retry, and changing filters cancels outstanding reads.

**+ Pick** keeps a product as a candidate through the [luopan-report](../luopan-report/README.md) candidate routes: candidates belong to the tenant and the report's lane, keyed by product ID, so a pick stays selected in every later daily report of that lane and on every browser. Picked rows carry an amber marker and a solid **✓ Picked** button; grid tiles show the same choice as an icon on the image. A dock at the bottom counts the lane's candidates, lists them for removal or a single-product question, copies them as a tab-separated table (title, product ID, board, rank and payment band when picked, price, pick date, link) for pasting into a sheet, and asks about all of them at once. When the Host serves no candidate routes, the pick controls and the dock stay hidden.

Links of the form `/?session=luopan-main-YYYY-MM-DD&report=1` authorize the report before selecting its existing Session and opening the corresponding sidebar tab. The gateway preserves a signed local destination through login, failed password attempts, and account switching. A mismatched recipient sees an account-switch page without report data.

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

**Ask about report**, each row's ask action, a candidate's ask action, and **Ask about N** place an editable question in the current Session's main composer, including the selected report number and Beijing batch freeze time. Product questions name the board key and product ID; the candidate question lists every candidate. Every question ends with an answer format: a word limit, the verdict first (keep watching or drop for now), one table of only the rounds the tools returned, at most three points written as possible cause, evidence, and what still needs verifying, and one next step. Its rules forbid computing multiples from masked bands, asserting traffic sources or causes of rank changes, filling in data the tool results lack, and reading a new entry as a continuous rank. An existing draft or attachment is preserved and the user is asked to resolve it first. Sending the draft creates the ordinary logged user message; the prompt asks the model to pass `reportId` to the Luopan tools, whose Host executor independently enforces report ownership and allowed scopes.

#### Token effect

None until the user sends the draft; then the ordinary user-message history, including the answer-format paragraph of roughly 150–250 tokens, and subsequent tool calls and results.

#### KV Cache effect

None until the user sends the draft; then append-only tool reads do not invalidate existing cache entries.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- The collector database must retain the batches, events, and snapshots referenced by published reports. Reports do not copy product rows into the Session log.
- Product links and images come from the collector and require browser access to their HTTP(S) destinations.
- The gateway's lane recipients, workspace, shared token, database path, and collector delivery switch remain deployment configuration.

<a id="dev-note"></a>
### Dev Note

No runtime invariant companion is published: this package renders logged facts and request-local query results; it owns no independent Host state to compare; candidates live in the Host plugin. Browser response schemas validate the report payloads before rendering. Host data routes and tool authorization remain with their owning packages.
