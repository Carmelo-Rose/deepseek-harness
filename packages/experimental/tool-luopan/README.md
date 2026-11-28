---
description: "The model-facing `luopan_runs` / `luopan_events` / `luopan_board` / `luopan_product` tools: read-only queries over the external luopan collector's `compass.db` (Douyin Compass rank monitor), with adjacent-round ranks and product images on the conversation card, for users and maintainers choosing or configuring the deployment that hosts the collector."
kind: "package-reference"
---

# @deepseek-ai/dsh-experimental-tool-luopan

English | [中文](README.zh.md)

Four model-facing tools turn the luopan collector's SQLite database into a conversational board: `luopan_runs` lists collection rounds, `luopan_events` renders one round's new entries and rank climbs the way the collector's WeCom push renders them, `luopan_board` reads an arbitrary rank slice of one round's boards — a whole board, a fixed rank window, or the tail — and `luopan_product` follows one product's rank across rounds. The database is opened directly through `node:sqlite` in `readOnly` mode — the luopan Python project (Playwright + Douyin Compass) owns every write, and this package never issues DDL or DML. Experimental and private: it exists for the deployment machine whose disk also holds the collector checkout.

## Summary


Give the model the product-board readings the old dashboard could not produce. `luopan_events` reads one round's `ranking_event` rows under a `scope_key` prefix, optionally narrowed by category substring or event type, and renders them as Chinese board text grouped exactly like `notify/templates.py`. `luopan_board` returns an arbitrary rank slice and annotates each row with the previous round's rank. The conversation card downloads leading product images unless `attachImages` is `never`; `withImages` is the extra switch that also feeds those pictures to the model. `luopan_product` follows one product's rank across rounds, paying a deliberate full scan. Mount it only where the collector's `compass.db` lives.

## Table of Contents

- [Tools](#tools)
- [Config](#config)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

-----

<a id="tools"></a>
## Tools

| Tool | Args | Behavior |
|---|---|---|
| `luopan_runs` | `scopePrefix` (optional `scope_key` prefix), `limit` (optional round count) | Groups `ranking_event` by `(run_id, scope_key)`, folds the groups into one row per round, and returns the newest rounds with their Beijing-time label, event count, and board list. |
| `luopan_events` | `runId` (optional; newest round under the prefix by default), `scopePrefix`, `category` (substring matched against all four category columns), `eventType` (`RANK_UP_150` / `RANK_UP_100` / `RANK_UP_50` / `NEW_ENTRY`), `limit`, `withImages` (default off) | Reads one round's events highest-jump-first, counts the round's full match set for the omitted-row note, and downloads leading product images for the conversation card unless `attachImages` is `never`; `withImages` is the extra switch that also sends those pictures to the model. |
| `luopan_board` | `runId` (optional; newest round that captured a board under the prefix by default), `scopePrefix`, `category` (substring matched against the `scope_key` and all four category columns), `tail`, `rankFrom`, `rankTo` (`tail` and `rankFrom`/`rankTo` are mutually exclusive), `limit`, `withImages` (default off) | Reads one round's `products_snapshot` rows for each board under the scope prefix and returns the requested rank slice of each — a whole board, an absolute rank window, or the last rows in rank order — with each slice headed by that board's real size and highest rank this round (boards hold 130–200 ranks whose range is not always contiguous, so the tail is read as rows rather than derived arithmetically). Each row carries title, shop, price range, payment amount, click and product-card order bands, plus the previous round's rank and signed delta (`#10 ← #200 ↑190`); the board reads select on the `(run_id, scope_key)` index. |
| `luopan_product` | `productId` (exact) or `title` (substring), `limit` (products a title match may resolve to) | Scans `products_snapshot` for the product's `(run_id, scope_key, rank)` observations, keeps the newest `productPoints` of them, and returns the trend plus every ranking event the product triggered. |

Rank is a position: a smaller number is better, and `rankDelta = rankPrevious - rankCurrent` is positive when a product climbed — the same invariant the collector's `monitor/diff.py` writes.

-----

All four tools accept an optional `reportId` naming a published card in the calling Agent's Session. With it, events come from the frozen batch, rounds and board snapshots stay within its recorded rounds, and product history stops at the newest report round. Unknown reports and rounds outside the report are rejected. Without it, the ordinary latest-round behavior remains. Every tool, including product-id and title searches, restricts SQL reads to `allowedScopePrefixes` (default `['video']`; an empty list denies access). An explicit `scopePrefix` may narrow but never widen that authorization. Report-aware calls require the `luopanReportAccess` provider from [luopan-report](../luopan-report/README.md). The `./db` export supplies read-only queries to that provider, including `selectReportRecommendations` and `listPublishedReportBatches` for scoring one published batch's rank trajectory.

<a id="config"></a>
## Config

| Key | Default | Meaning |
|---|---|---|
| `dbPath` | `D:\workspace\claude\code\luopan\data\compass.db` | Absolute path of the collector's `compass.db`. |
| `defaultScopePrefix` | `video` | `scope_key` prefix used when a call names none; `video` excludes the retired `card_order_*` boards. |
| `runsLimit` | `10` | Rounds `luopan_runs` returns when the call names no limit. |
| `eventsLimit` | `50` | Events `luopan_events` returns when the call names no limit. |
| `boardLimit` | `30` | Board rows `luopan_board` returns when the call names no limit. |
| `productLimit` | `5` | Products `luopan_product` resolves from a title match when the call names no limit. |
| `productPoints` | `60` | Rank observations kept per product; the newest are kept. |
| `maxImages` | `24` | Product images one events or board call may attach to the conversation card. |
| `maxImageBytes` | `2097152` | Largest product image accepted, judged from the CDN URL's `_sx_<bytes>` suffix before any request. |
| `imageTimeoutMs` | `15000` | Per-image download deadline. |
| `attachImages` | `auto` | Card download unless `never`. `auto` also feeds the model when `withImages` is set and the route declares image input; `always` feeds the model whenever `withImages` is set; `never` skips download entirely. |
| `busyTimeoutMs` | `10000` | Milliseconds one statement waits for the collector's write lock. |

```yaml
- id: tool-luopan
  name: '@deepseek-ai/dsh-experimental-tool-luopan'
  config:
    dbPath: !!js process.env.LUOPAN_DB_PATH || 'D:\\workspace\\claude\\code\\luopan\\data\\compass.db'
```

-----

<a id="model-experience"></a>
## Model Experience

### Tool schema

#### What the model sees

The model sees the generated [`luopan_runs`, `luopan_events`, `luopan_board`, and `luopan_product` schemas](../../../docs/tool-catalog.md#deepseek-aidsh-experimental-tool-luopan).

#### Token effect

Fixed schema cost per request while the four tools are registered and unscoped.

#### KV Cache effect

Prefix-stable while the schemas are unchanged. Config-driven enum or description changes and plugin lifecycle may invalidate reuse from the first changed schema token.

### Tool result

#### What the model sees

`luopan_runs` returns a numbered Chinese round list, each line carrying the Beijing-time label, the event count, up to five board names (then a total), and the raw `run_id` to pass back to `luopan_events`. `luopan_events` returns a board heading (round label, active filters, total events, and how many of them this page returned) followed by the push-template groups in their fixed order, one numbered row per product with rank clause (`#10 ← #200 ↑190`, `#199 ← — 新进`, or `#80 ← #80 —`), category, shop, payment band, price, and detail URL; unknown event types fall into a trailing `❓ 其他事件类型` group rather than being dropped. `luopan_board` returns one block per matching board: a heading naming the scope key and that board's real size and highest rank this round (the size and highest rank lead, because a board is not always 200 ranks and its ranks are not always contiguous, so the tail cannot be inferred), then the requested rows in rank order, each with the same rank clause, title, category, shop, price range, payment amount, click and product-card order bands, and detail URL; a closing line reports the total rows the slice holds and how many this page omitted. `luopan_product` returns one block per resolved product: its rank observations oldest-first as `label scope_key #rank` with the business bands appended where the snapshot row carried them, then the ranking events it triggered. The conversation card downloads leading product images unless `attachImages` is `never`; a closing line names how many there are and which products they belong to, and image blocks follow only when `withImages` is set and `attachImages` admits them. Empty result sets return an explicit "nothing matched" sentence rather than a bare list, and argument or round-resolution failures (`productId` and `title` both given, a limit out of range, a scope prefix with no rounds) return `Error: <message>` with `isError` so the model can correct itself. Persisted `tool/result.meta` carries `list` plus `images`, so the dedicated Web card can rebuild the row list on replay.

#### Token effect

Only the retained result or error adds tokens; resent until compaction. `withImages` is off by default because each attached image costs far more context than the row it illustrates.

#### KV Cache effect

Append-only; the result follows the reusable request prefix and does not invalidate existing KV-cache entries.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- **Read-only by construction, and the collector is a separate project** — the connection is `readOnly`, so collection, diffing, scheduling, and the WeCom push all stay in the luopan Python project. Nothing here starts Playwright or touches the collector's dedicated Chrome profile.
- **`busyTimeoutMs` is a lock wait, not a query timeout** — `node:sqlite` is a synchronous API with no `interrupt()`, so the only budget available is `DatabaseSync`'s `timeout`, which bounds how long a statement waits for the collector's write lock. A long scan cannot be cancelled mid-flight.
- **Per-product queries are full scans** — `products_snapshot` is indexed only by `(run_id, scope_key)`, so one `luopan_product` call costs roughly a second on the production database. A read-only connection cannot create the index that would fix it.
- **`luopan_runs` reports events, not distinct products** — the round summary folds a single `(run_id, scope_key)` grouping, which cannot also yield a cross-board distinct product count; a second full scan was not worth it for a number the event rows already approximate.
- **No arbitrary two-round comparison** — events already carry the collector's adjacent-round delta, and `luopan_board` joins the newest earlier `products_snapshot` for the same `scope_key`. Comparing two arbitrary rounds would still have to recompute from snapshots and stays deferred to a `luopan_compare` tool.
- **Images are original-size or skipped** — the CDN rejects `~tplv-*` scaling templates and ignores `?x-oss-process`, so there is no thumbnail to fetch; the budget works by reading the size the URL states and skipping anything over `maxImageBytes`, and a URL without that suffix is only judged after the download.
- **Deliberate sandbox bypass** — `dbPath` is opened through `node:sqlite` because `ctx.fs` is confined to the tenant sandbox root and the collector checkout is outside it; the bypass is limited to that one configured file, opened read-only.
- **No push, no ingress** — the board is pull-only: it answers when asked. A webhook adapter that lets the collector open a session stays deferred. The Web list cards live in `@deepseek-ai/dsh-experimental-ui-tool-luopan` and mount only through the product-pipeline overlay.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

The collector stays an independent repository: DSH reads its schema, never its code, and the two table definitions are copied verbatim into the test fixtures so a schema drift shows up as a failing test. The connection opens lazily on the first tool call, which keeps plugin load — and the `gen-tool-catalog` schema harvest — free of any machine-local file. The production database's newest round is a two-month-old snapshot because collection itself is stopped; that is the collector's state, not a fault in this package.

No runtime invariant companion is published; the package registers four stateless read-only tools whose only side effects are the durable attachment writes owned by their own service, beyond the tool registry's own contracts.

</details>
