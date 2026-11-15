---
description: "Luopan daily-report cards, paged sidebar reading, and report-aware questions for the Web client."
kind: package-reference
---

# @deepseek-ai/dsh-experimental-ui-luopan-report

English | [中文](README.zh.md)

Renders `luopan/report-published` events as permanent Chat summary cards and opens full reports in the right sidebar. It uses the [Conversation](../../../docs/subsystems/conversation.md) and sidebar extension points; it does not start a model turn when a report arrives or opens.

## Summary

Web cards and sidebar pages for the luopan daily report: scored product recommendations with two-stage screening and outcome attribution, live board drop-off checks, paged frozen events and board snapshots, and editable report- or product-level follow-up questions. No model turn starts on arrival, open, or draft insertion; submitted questions reach the Luopan tools with the `reportId` pinned, and the gateway preserves deep links through login.

## Table of Contents

- [Summary](#summary)
- [Use this package](#use-this-package)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

<a id="use-this-package"></a>
## Use this package

Compose this package beside [luopan-report](../luopan-report/README.md) and [tool-luopan](../tool-luopan/README.md) in a Web profile. The gateway tenant overlay includes all three. The Host report plugin authorizes every data read using the published report in the current tenant's Session.

Cards show the lane, movement total, collected secondary-category count, first-level category counts sorted by descending movement count, non-zero collection failures, and Beijing batch freeze time (`YYYY-MM-DD HH:mm`), with **View recommended picks** opening the sidebar directly on recommendations alongside **Open full report**. The sidebar switches between **Recommended picks**, **Rank movements**, **Board snapshot**, and (when candidate storage is mounted) **Testing pool** with a live picked-count badge. **Recommended picks** frames the basket honestly without promising hits, displays active muted shops and category weights with one-click reset controls, surfaces due outcome reminders, and renders cards with multi-round trajectories, signal badges, factual recommendation basis, upfront risk cautions, **Pick for test**, inline one-click **Skip** reason pills (replacing skipped cards from backups and muting unfollowable shops or down-weighting mismatched categories), and **Ask about product**. **Testing pool** cross-checks picked items against the newest `compass.db` snapshot to flag live climbs or drop-off alerts, records post-test outcomes (**Hit (orders)**, **Clicks, no orders**, **No traffic**), and renders automatic attribution distinguishing market-wide fade-outs from operational bottlenecks with a one-click **Ask for optimization ideas** draft, plus a collapsible skipped history. **Rank movements** and **Board snapshot** retain category chips, full scrollable **All categories** menu, movement filter, search, climb/rank sort, list/grid layout, **Details** disclosure, image lightbox, and inline quick-pick and product-ask controls.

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

**Ask about report**, **Ask about product**, and **Ask for optimization ideas** place an editable question in the current Session's main composer with the selected report number, Beijing batch freeze time, and answer-format guardrails. Report-level drafts ask for at most five notable products in a verdict table; product and optimization drafts pass the item's `productId`, board, price, and live status so the model calls `luopan_product` and returns evidence-backed selling points, main-image angles, or bottleneck fixes. Rules forbid computing multiples from masked bands, asserting traffic sources or causes of rank changes, guessing missing fields, and treating a new entry as a continuous rank. Existing drafts or attachments stay untouched until resolved. Sending the draft creates an ordinary logged user message with `reportId` pinned, enforced independently by the Host tool executor.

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

No runtime invariant companion is published: this package renders logged facts and request-local query results; it owns no independent Host state to compare. Browser response schemas validate the report payloads before rendering. Host data routes, including any candidate routes, and tool authorization remain with their owning packages.
