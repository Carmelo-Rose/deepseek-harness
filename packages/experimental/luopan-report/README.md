---
description: "The host half of luopan report delivery: serves `POST /__luopan/internal/deliveries` on the tenant backend, folds one frozen collector batch into the tenant's daily report Session (`luopan-<lane>-<YYYY-MM-DD>`) as a `luopan/report-published` card, and answers with the report coordinates — no model run involved."
kind: "package-reference"
---

# @deepseek-ai/dsh-experimental-luopan-report

English | [中文](README.zh.md)

The tenant-backend endpoint of the collector → gateway → backend luopan report pipeline. The gateway authenticates the collector, pins the lane → recipient mapping, and forwards `{ version: 1, lane, batchId, user, workspace, scopePrefixes }`; this plugin re-validates the same shared internal token and then publishes the batch into the tenant's daily report Session as one summary card, without ever starting a model turn. Experimental and private: it exists for the deployment machine whose disk also holds the collector's `compass.db`.

## Summary

Each Beijing day owns one deterministic Session per lane (`luopan-<lane>-<YYYY-MM-DD>`), titled `Main board · YYYY-MM-DD` or `Apparel · YYYY-MM-DD`. The first delivery of a day creates and names it; every delivery appends one `luopan/report-published` card with the frozen batch's coordinates and summary statistics — product rows stay in `compass.db`, joined through the batch's frozen event ids on demand. Republishing the same `batchId` returns the original coordinates without a second card, and the sequence survives restarts. The route answers only after the Session flushes and deliveries are serialized, so no two publishes can claim the same `reportId`.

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
3. **Publish idempotently.** The `luopanReports` projection — rebuilt from the event log on resume — maps every published `batchId` to its `reportId`. A repeat delivery returns the original coordinates with `duplicate: true`; a new batch appends `luopan/report-published` with `reportId = reports.length + 1`, and the day's first append also renames the Session to `罗盘<laneLabel> · <date>`.
4. **Answer after durability.** `sessions.flush` is awaited before the reply, so the collector marks a batch published only when the card is on disk; otherwise it keeps the batch pending and republishes it unchanged.

-----

The browser data routes `POST /__luopan/report/meta`, `/events`, and `/board` require `sessionId` and `reportId`, the connection trust checks, and an existing published report in this tenant. They refuse missing Sessions without creating one, constrain event rows to the frozen batch, and constrain board queries to the batch rounds and published scope. Both views accept an exact `scopeKey` inside the lane's prefix, and meta answers `scopeCounts`, the batch's frozen event count per board.

The candidate routes `POST /__luopan/candidates/list`, `/put`, and `/remove` take the same coordinates and checks. The lane comes from the authorized report's batch, never from the request, and candidates are stored in the `luopan_candidates` storage domain keyed by `<lane>:<productId>`, so one pick is shared by every report of that lane in this tenant. `put` validates and bounds the product fields (numeric product id, text length limits, at most 500 candidates per lane) and keeps the first pick's time and source report when the product is picked again; `remove` answers whether a record existed; `list` answers the lane's candidates newest first. The routes register only when the composition provides `storageDomain`; without it they answer 404 and the panel hides its candidate controls. The `luopanReportAccess` provider supplies the same authorization to model tools. Projection version 2 rebuilds each report's allowed prefixes from its publication event. [ui-luopan-report](../ui-luopan-report/README.md) owns cards, pagination, and deep-link navigation.

<a id="recommendation-cards"></a>
## Recommendation Cards

The `picks` lane publishes recommendation sheets instead of collector batches. `pnpm luopan:import-picks <csv> --category 围巾` (run on the machine holding `picks.db`) parses the sheet by header name — only 商品 and 结论 are required, column order and extra columns do not matter — and writes one frozen batch to `picks.db` (`pick_batch` + `pick_item`; default `D:\hyk_sort\apps\luopan-picks\picks.db`, overridable with `--db` or `LUOPAN_PICKS_DB_PATH`). The batch id digests source, category, and file bytes, so the same file imported again reuses its batch. The import also copies each product's newest main image and Douyin product link from the collector's `compass.db` (`--compass`, default `LUOPAN_DB_PATH` or the server path; snapshots first, then events) into the row; an unknown product or an unreadable `compass.db` leaves them empty instead of failing, and importing the same file again fills the ones still empty. `--gateway <url>` then posts `{ version: 1, lane: "picks", batchId }` with the shared token for the gateway to fan out; `--backend <url>` posts a full envelope straight to one backend for local testing.

A `picks` delivery reads that batch from `picks.db` instead of `compass.db` and skips the scope check (a sheet is not a board slice). It folds into `luopan-picks-<date>` (titled `推荐 · <date>`, date = Beijing import day) as one `luopan/picks-published` event carrying counts only — category, source, ranking window, rows per verdict, and `revision` (how many sheets of that category the day already holds, so an edited sheet shows as an update). The host-only `luopanPicks` projection makes redelivery idempotent exactly like `luopanReports`, and the reply's `url` is `/?session=<id>&picks=<n>`.

`POST /__luopan/picks/items { sessionId, pickId }` answers `{ card, items }` for the browser card. It passes the same connection fence, accepts only `luopan-picks-<date>` Sessions that already exist, and needs the pick in this tenant's `luopanPicks` index before `picks.db` is read. Each stored row's `image` and `productUrl` are the values stored at import; those rows do not scan the collector `compass.db`. The same reply adds algorithm rows scored from `recommendationDbPath` (a read-only copy; empty when that copy has no published batch for the card's Beijing date) and buyer selections read from `buyerSnapshotPath`. The reply includes `sources` for both groups. Neither group is filled with sample products. The buying price stays empty unless the sheet's cell is itself a price: prices next to unconfirmed 1688 leads are kept only as lead prices.

<a id="config"></a>
## Config

| Key | Default | Meaning |
|---|---|---|
| `tokenFile` | `gateway/.luopan-internal-token` | Shared internal token file; relative paths resolve against the backend working directory (the gateway supervisor sets it to the repository root). Must name the same file the gateway's `luopan.tokenFile` names. |
| `dbPath` | `D:\hyk_sort\apps\luopan\data\compass.db` | Absolute path of the collector's `compass.db`. |
| `busyTimeoutMs` | `10000` | Milliseconds one statement waits for the collector's write lock. |
| `defaultWorkspace` | `''` | Workspace registry id or path used when a delivery names none; empty leaves the Session unassigned to a Workspace. |
| `picksDbPath` | `D:\hyk_sort\apps\luopan-picks\picks.db` | Absolute path of the recommendation store `picks.db` the `picks` lane reads. |
| `recommendationDbPath` | `''` | Read-only `compass.db` copy for algorithm scores. Empty uses `$DSH_HOME/compass.db` when `DSH_HOME` is set, and never `dbPath`. |
| `buyerSnapshotPath` | `''` | Buyer handoff CSV file or directory. Empty uses `$DSH_HOME/buyer-picks` when `DSH_HOME` is set. |
| `recommendationLimit` | `8` | Algorithm rows kept on one card, highest score first. |

```yaml
- id: luopan-report
  name: '@deepseek-ai/dsh-experimental-luopan-report'
  config:
    dbPath: !!js process.env.LUOPAN_DB_PATH || 'D:\\hyk_sort\\apps\\luopan\\data\\compass.db'
    picksDbPath: !!js process.env.LUOPAN_PICKS_DB_PATH || 'D:\\hyk_sort\\apps\\luopan-picks\\picks.db'
    recommendationDbPath: ''
    buyerSnapshotPath: ''
```

<a id="model-experience"></a>
## Model Experience

### Batch delivery

#### What the model sees

The only model-visible input is the `luopan/report-published` event card — coordinates, batch statistics, and the backlog flag — which turns the daily Session into a report-reading context; delivery itself never starts a model turn.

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

- **Deliberate sandbox bypass** — `dbPath`, `picksDbPath`, and `recommendationDbPath` are opened through `node:sqlite` because `ctx.fs` is confined to the tenant sandbox root and these stores are outside it; the bypass is limited to those configured files, opened read-only. The buyer snapshot is read as local CSV, not from the collector database.
- **No tenant-name check** — the envelope's `user` is validated for shape but not compared against the running tenant; the boundary is the per-user backend process plus Workspace resolution, and the gateway is the only component allowed to aim a delivery at a tenant.
- **Lane labels cover the known lanes** — `main` renders 大盘, `acc` renders 服配, and `picks` renders 推荐; any future lane renders as its own name until the table grows.
- **Recommendation screening stays in the browser** — add, skip, blocked shops, downranked titles, and test results are not written to the Session log or to `picks.db`. Stored sheet rows have no climb. Algorithm rows on the same reply carry the rank trajectory scored from the copy. Scoring thresholds (`recommendationHistoryRounds` 5, `surgeDeltaThreshold` 50, `lowPriceCautionMax` 15, `highPriceCautionMin` 199, `ultraLowPriceMax` 9.9) are config fields.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

The batch ledger tables (`report_delivery` etc.) live in the collector's database and are queried through `@deepseek-ai/dsh-experimental-tool-luopan`'s `db.ts`, the single home of `compass.db` access; a database whose ledger tables do not exist yet reads as "no batches" rather than failing. The idempotency state is a host-only Session projection (never sent to clients), following the repository's rule that resumed state comes from projections rather than synchronous event-log reads. Session-list recency advances when `luopan/report-published` is appended, through the event handler in `packages/api/session-controller/src/list.ts`; it uses the same activity rule as `image2/job-start`.

No runtime invariant companion is published; the package registers one projection, one delivery route, authorized read routes, and the candidate routes over one storage domain; it owns no independently mutable replica of the collector data, and the candidate records have no second copy to diverge from.

</details>
