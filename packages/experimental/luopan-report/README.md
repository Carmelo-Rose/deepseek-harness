---
description: "The host half of luopan report delivery: serves `POST /__luopan/internal/deliveries` on the tenant backend, folds one frozen collector batch into the tenant's daily report Session (`luopan-<lane>-<YYYY-MM-DD>`) as a `plugin:luopan-report/report-published` card, and answers with the report coordinates — no model run involved."
kind: "package-reference"
---

# @deepseek-ai/dsh-experimental-luopan-report

English | [中文](README.zh.md)

The tenant-backend endpoint of the collector → gateway → backend luopan report pipeline. The gateway authenticates the collector, pins the lane → recipient mapping, and forwards `{ version: 1, lane, batchId, user, workspace, scopePrefixes }`; this plugin re-validates the same shared internal token and then publishes the batch into the tenant's daily report Session as one summary card, without ever starting a model turn. Experimental and private: it exists for the deployment machine whose disk also holds the collector's `compass.db`.

## Summary

Each Beijing day owns one deterministic Session per lane (`luopan-<lane>-<YYYY-MM-DD>`), titled `Main board · YYYY-MM-DD` or `Apparel · YYYY-MM-DD`. The first delivery of a day creates and names it; every delivery appends one `plugin:luopan-report/report-published` card with the frozen batch's coordinates and summary statistics — product rows stay in `compass.db`, joined through the batch's frozen event ids on demand. Republishing the same `batchId` returns the original coordinates without a second card, and the sequence survives restarts. The route answers only after the Session flushes and deliveries are serialized, so no two publishes can claim the same `reportId`. New publications use plugin records. Existing `luopan/report-published` and `luopan/picks-published` events remain readable.

## Table of Contents

- [Route](#route)
- [Delivery Flow](#delivery-flow)
- [Recommendation Cards](#recommendation-cards)
- [Config](#config)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

-----

<a id="route"></a>
## Route

| Route | Method | Auth | Behavior |
|---|---|---|---|
| `/__luopan/internal/deliveries` | `POST` | `x-dsh-luopan-token` header, compared in constant time against the token file (re-read per request, so rotation needs no restart); an unreadable token file means the endpoint answers a flat 404, exactly like the gateway's disabled state | Validates the envelope (`version: 1`, tight `lane`/`batchId` alphabets, string `user`/`workspace`, string-list `scopePrefixes`, 16 KiB ceiling), then runs the [delivery flow](#delivery-flow) and replies `{ reportId, sessionId, url, duplicate }`. An unexpected internal failure replies `{ error, reason }` carrying the failing message, because the collector's log is the operator's only record of the attempt. |

The gateway already stripped this header from every browser-relayed request, so its presence here proves the call came through the gateway; the route therefore needs no cookie check of its own. `url` is the relative deep link `/?session=<id>&report=<n>` — the collector prefixes its configured public base for the WeCom summary, and resolving the link in the web client (plus the signed login redirect) is handled by ui-luopan-report and the gateway.

-----

<a id="delivery-flow"></a>
## Delivery Flow

1. **Read the frozen batch.** `compass.db` is opened lazily and read-only through `node:sqlite`. A `batchId` the ledger does not know answers 404; a batch whose ledger lane differs from the envelope lane answers 400.
2. **Resolve the daily Session.** The batch's `beijing_time` fixes the Beijing date and the Session id `luopan-<lane>-<YYYY-MM-DD>`; the first delivery creates it and later deliveries resume it. The delivery's `workspace` (falling back to `defaultWorkspace`) is resolved against this tenant's registry by id first, then by path; the Session is attached to that workspace, and a mismatched working directory rejects the delivery.
3. **Publish idempotently.** The `luopanReports` projection — rebuilt from the event log on resume — maps every published `batchId` to its `reportId`. A repeat delivery returns the original coordinates with `duplicate: true`; a new batch appends `plugin:luopan-report/report-published` with `reportId = reports.length + 1`, and the day's first append also renames the Session to `罗盘<laneLabel> · <date>`.
4. **Answer after durability.** `sessions.flush` is awaited before the reply, so the collector marks a batch published only when the card is on disk; otherwise it keeps the batch pending and republishes it unchanged.

-----

The browser data routes `POST /__luopan/report/meta`, `/events`, and `/board` require `sessionId` and `reportId`, the connection trust checks, and an existing published report in this tenant. They refuse missing Sessions without creating one, constrain event rows to the frozen batch, and constrain board queries to the batch rounds and published scope. Both views accept an exact `scopeKey` inside the lane's prefix, and meta answers `scopeCounts`, the batch's frozen event count per board.

The candidate routes `POST /__luopan/candidates/list`, `/put`, and `/remove` take the same coordinates and checks. The lane comes from the authorized report's batch, never from the request, and candidates are stored in the `luopan_candidates` storage domain keyed by `<lane>:<productId>`, so one pick is shared by every report of that lane in this tenant. `put` validates and bounds the product fields (numeric product id, text length limits, at most 500 candidates per lane) and keeps the first pick's time and source report when the product is picked again; `remove` answers whether a record existed; `list` answers the lane's candidates newest first. The routes register only when the composition provides `storageDomain`; without it they answer 404 and the panel hides its candidate controls. The `luopanReportAccess` provider supplies the same authorization to model tools. Projection version 2 rebuilds each report's allowed prefixes from its publication event. [ui-luopan-report](../ui-luopan-report/README.md) owns cards, pagination, and deep-link navigation.

<a id="recommendation-cards"></a>
## Recommendation Cards

The `picks` lane delivers frozen product data from `picks.db`. A Grok review sheet and an algorithm result can each publish a batch independently. Run the importer on the machine that owns the official recommendation database. The following commands store a batch locally.

```sh
pnpm luopan:import-picks ./report.csv --category 围巾 --date 2026-01-10 --db ./official/picks.db
pnpm luopan:import-picks --algorithm --category 围巾 --date 2026-01-10 --copy ./ledger-copy/compass.db --db ./official/picks.db
```

The CSV importer reads 商品 and 结论 by header name and keeps every verdict. It recognizes listing IDs in Douyin and Compass product links and preserves the product page. It can fill missing images and links from `--compass <path>`. A first CSV import without `--date` uses the Beijing day of import. Retrying that file without a date on another day reuses the original batch. Supply `--date` to release the same file for a different business day.

After the collector records publication and refreshes the ledger copy, run the algorithm importer once per target category. It scores the category across all published batches for the specified Beijing day, keeps each product’s best score, and freezes its reason and rank trajectory. Use `--limit` to set the number selected. The first empty selection leaves the day without an algorithm card. If a published board has ranked rows but no longer yields any recommendations, the importer writes an empty revision to withdraw the prior selection. A missing board cannot withdraw it. Source batches and observation rounds identify revisions, and replay preserves their original publication order.

Add `--gateway <delivery-endpoint-url>` and, when needed, `--token-file <path>` to deliver the stored batch to the configured recipients. Use `--backend <url>` to deliver to a single test backend. Repeating an identical import and delivery reuses the existing batch and card. A `plugin:luopan-report/picks-published` event carries the batch coordinates, category, counts and revision. Its deep link is `/?session=luopan-picks-YYYY-MM-DD&picks=<n>`.

`POST /__luopan/picks/items` accepts the published `sessionId` and `pickId`. Its `items` retain the rows of that original report. `recommendations` groups explicitly recommended listings from the day's cards delivered to the requesting tenant and retains each source's reason. Items from different shops with distinct product IDs remain separate. `saved` contains the tenant's persisted selection. `POST /__luopan/picks/library/put` requires a published card available to this tenant that recommends the product. `/__luopan/picks/library/remove` removes a saved product; `/__luopan/picks/library/result` records or clears its test result. Opening the card reads published data only.

To control recommendations independently of reports, set `requirePicksAccess: true` on `luopan-report` and mount `@deepseek-ai/dsh-experimental-luopan-report/picks-access` for authorized tenants. Without that plugin, picks delivery and all four picks data routes return 403; report delivery and report routes remain available. The default is `false` for compositions without this policy. Revocation does not erase existing Sessions: their published event metadata, including category and counts, remains accessible through Session APIs.

### Private buyer trial import

Run the [trial importer](scripts/sync_buyer_trials.py) separately against a dedicated internal SQLite file. It accepts an inclusive Beijing date range, UTF-8 handoff CSVs (with or without a BOM), and an optional result file produced by the scorer. The public report service and delivery command do not read this database.

```sh
python packages/experimental/luopan-report/scripts/sync_buyer_trials.py --bets-dir ./handoffs --db ./internal/buyer-trials.sqlite3 --from-date 2026-01-01 --through-date 2026-01-10 --outcomes ./internal/scored.json
```

Use the historical start date and advance the end date on each daily run to pick up late and corrected submissions and their results. A missing file is counted separately from a header-only submission. Append `_更正` or `_更正2` to the original stem for a replacement or a later numbered correction. A retry keeps one effective submission per category and day. The `current_trial_bet` view exposes the effective bets and their results.

Each version 1 outcome names the handoff path relative to `--bets-dir` (use `/`), its SHA-256 digest, and its one-based CSV data record number (exclude the header and blank records). Date and category must match the handoff. Use `pending`, `unverified`, `excluded`, `hit`, or `miss` for `status`, and a positive rank or `null`. `startingRank`, `checkedAt` (with UTC offset), and `note` are optional. Until the scorer supplies a row, the view reports `awaiting_result`. A mismatch aborts the sync transaction.

```json
{"version":1,"rows":[{"file":"押注_0101.csv","sha256":"<sha256 of original CSV bytes>","row":1,"date":"2026-01-01","category":"围巾","status":"hit","startingRank":4,"rank":3,"checkedAt":"2026-01-04T16:55:00+08:00"}]}
```

<a id="config"></a>
## Config

| Key | Default | Meaning |
|---|---|---|
| `tokenFile` | `gateway/.luopan-internal-token` | Shared internal token file; relative paths resolve against the backend working directory (the gateway supervisor sets it to the repository root). Must name the same file the gateway's `luopan.tokenFile` names. |
| `dbPath` | `D:\hyk_sort\apps\luopan\data\compass.db` | Absolute path of the collector's `compass.db`. |
| `busyTimeoutMs` | `10000` | Milliseconds one statement waits for the collector's write lock. |
| `defaultWorkspace` | `''` | Workspace registry id or path used when a delivery names none; empty leaves the Session unassigned to a Workspace. |
| `picksDbPath` | `D:\hyk_sort\apps\luopan-picks\picks.db` | Absolute path of the recommendation store `picks.db` the `picks` lane reads. |
| `requirePicksAccess` | `false` | Require the separately mounted picks access plugin for recommendation delivery and data access. |

```yaml
- id: luopan-report
  name: '@deepseek-ai/dsh-experimental-luopan-report'
  config:
    dbPath: !!js process.env.LUOPAN_DB_PATH || 'D:\\hyk_sort\\apps\\luopan\\data\\compass.db'
    picksDbPath: !!js process.env.LUOPAN_PICKS_DB_PATH || 'D:\\hyk_sort\\apps\\luopan-picks\\picks.db'
```

<a id="model-experience"></a>
## Model Experience

### Batch delivery

#### What the model sees

The only model-visible input is the `plugin:luopan-report/report-published` event card — coordinates, batch statistics, and the backlog flag — which turns the daily Session into a report-reading context; delivery itself never starts a model turn.

#### Token effect

None on delivery; the endpoint folds the batch and flushes the Session without a model request.

#### KV Cache effect

None; the card appends ordinary Session history, so no existing prefix is invalidated.

### Report reads

#### What the model sees

`luopanReportAccess` authorizes model tools with the same tenant and scope rules the browser routes use; a question about a report reaches the tools with `reportId` already pinned, and tools reject queries outside the published scopes.

#### Token effect

Only each tool read's retained result or error.

#### KV Cache effect

Tool reads append normal Session request/result history and do not invalidate existing cache entries.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- The tenant backend opens the configured collector and official picks databases read-only through `node:sqlite`. The private trial importer requires a separate local destination.
- **No tenant-name check** — the envelope's `user` is validated for shape but not compared against the running tenant; the boundary is the per-user backend process plus Workspace resolution, and the gateway is the only component allowed to aim a delivery at a tenant.
- **Lane labels cover the known lanes** — `main` renders 大盘, `acc` renders 服配, and `picks` renders 推荐; any future lane renders as its own name until the table grows.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

The batch ledger tables (`report_delivery` etc.) live in the collector's database and are queried through `@deepseek-ai/dsh-experimental-tool-luopan`'s `db.ts`, the single home of `compass.db` access; a database whose ledger tables do not exist yet reads as "no batches" rather than failing. The idempotency state is a host-only Session projection (never sent to clients), following the repository's rule that resumed state comes from projections rather than synchronous event-log reads. Session-list recency advances when `plugin:luopan-report/report-published` is appended, through the event handler in `packages/api/session-controller/src/list.ts`; it uses the same activity rule as `image2/job-start`.

The Session projections track published report and pick coordinates. The collector owns the frozen board data, and tenant storage owns the saved selection.

</details>
