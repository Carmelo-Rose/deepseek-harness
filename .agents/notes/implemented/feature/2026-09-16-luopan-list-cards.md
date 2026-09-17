# Agent Note: luopan events and board list cards with adjacent-round ranks

Status: implemented

English | [中文](2026-09-16-luopan-list-cards.zh.md)

## Problem

The V1 luopan tools answered rounds, events, a board slice, and a product trend as Chinese text. Product images reached the conversation only when `withImages` was on, and the generic Web tool row dumped those pictures after the body. The Lark Base table this package replaced treated adjacent-round rank comparison as the column operators actually scanned; V1 events already carried `rankPrevious` / `rankDelta`, but `luopan_board` did not, and nothing in the Web UI made the climb the primary number. Restarting the collector or writing back to Lark was out of scope: the deployment asked for a DSH-only reading surface.

The owning V1 decision remains [the read-only tool package](2026-09-07-tool-luopan.md). This note owns the list-card presentation and the adjacent-round board annotation.

## Decision

Keep the four tools and the read-only `compass.db` connection. Add adjacent-round ranks to `luopan_board`, persist a replayable row list on `tool/result.meta`, and render `luopan_events` plus `luopan_board` as per-row Web cards in a new private UI package mounted only through the product-pipeline overlay.

- **Adjacent-round columns on the board.** For each `scope_key` in the current round, `previousSnapshotRunId` finds the newest earlier `products_snapshot` with `run_id < current`, and `annotateAdjacentRanks` copies that round's rank onto the current row. `rankDelta = rankPrevious - rankCurrent` (positive means climb), and `change` is `up | down | new | unchanged`. Events keep classifying a missing previous or current rank as `new`.
- **Card download vs model visibility.** The conversation card downloads leading product images unless `attachImages` is `never`. `withImages` stays off by default and is the extra switch that also emits model-visible image blocks; `auto` still checks the calling route. `maxImages` defaults to 24 so a typical events page can fill the card without flooding the model.
- **Replayable `list` plus `images` on `result.meta`.** `eventsPresentationMeta` / `boardPresentationMeta` persist one row per returned product (title, shop, URL, current / previous / delta, `change`, bands) beside the stored attachments. The Web card rebuilds from that envelope and does not import the Host tool package.
- **Overlay-only experimental UI package.** `@deepseek-ai/dsh-experimental-ui-tool-luopan` registers `tool.call.toolview` keys `luopan_events` and `luopan_board` to one list component: 48px thumbnail, title/shop, current, previous, and a prominent signed delta; clicking a thumbnail opens the shared `ImageLightbox` on the original, with left/right navigation when several rows have pictures. Both tool names also sit in `PROCESS_INDEPENDENT_TOOL_NAMES`, so Compact mode keeps the list card outside the "N tool calls" fold. It does not declare `tool.call.images` (already owned by `read_image`). Official `dsh-web-app` stays independent of experimental packages; `examples/web-cordis/product-pipeline.cordis.yml` inserts the UI row next to `tool-luopan`.
- **Text rank clause stays compact.** Model-facing rows render `#10 ← #200 ↑190`, `#199 ← — 新进`, `#80 ← #80 —`, or `↓` for a drop. The card shows the same facts as columns.

## Alternatives considered

- **A core `dsh-tools` card kind for image lists:** Rejected. The list is luopan-specific (adjacent ranks, shop, masked bands) and would force every generic tool through a new presentation kind. A keyed `tool.call.toolview` stays local to the overlay.
- **Declaring `tool.call.images` as a child of these toolviews:** Rejected. That child slot is already owned by `read_image`; a second declaration throws at load. The card resolves thumbnails through the chat node's `loadImage` instead.
- **Putting the UI package on the official Web bundle:** Rejected. `packages/experimental/AGENTS.md` forbids release apps from depending on experimental packages in `dependencies`. The overlay plus an `apps/cli` `devDependency` is how `tool-luopan` already reaches source launch.
- **Restarting the collector or writing back to Lark:** Out of scope. The reading surface does not start Playwright, schedule `run.py`, or revive `notify/lark.py`.
- **Feeding images to the model by default:** Rejected. Original-size CDN files still cost far more context than the row they illustrate; the card can show them while the model stays on text.
- **An arbitrary two-round `luopan_compare`:** Still deferred. Adjacent-round join of `products_snapshot` answers the operator's "what moved vs last scrape" question without recomputing an arbitrary pair.

## Consequences

`luopan_board` rows carry `rankPrevious`, `rankDelta`, and `change`. Events and board results persist `presentationMeta.list` plus `images`. The product-pipeline overlay mounts `@deepseek-ai/dsh-experimental-ui-tool-luopan`, which registers the two keyed toolviews and locale namespace `luopan`. Fixture coverage includes climb, drop, new-entry, and unchanged rows; UI tests re-parse malformed `meta` into fallback text. Collection, push, webhook ingress, and arbitrary two-round compare remain deferred on the V1 note.
