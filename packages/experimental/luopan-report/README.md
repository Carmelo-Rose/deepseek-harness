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

The browser data routes `POST /__luopan/report/meta`, `/events`, `/board`, and `/recommendations` require `sessionId` and `reportId`, the connection trust checks, and an existing published report in this tenant. They refuse missing Sessions without creating one, constrain event rows to the frozen batch, constrain board queries to the batch rounds and published scope, and score category-balanced product recommendations with multi-round trajectories, signal tags, and upfront verification cautions. Both paged views accept an exact `scopeKey` inside the lane's prefix, and meta answers `scopeCounts` plus `candidatesEnabled`.

The candidate and feedback routes `POST /__luopan/candidates/list`, `/put`, `/outcome`, `/preferences`, and `/remove` take the same coordinates and checks. The lane comes from the authorized report's batch, never from the request, and records live in the `luopan_candidates` storage domain (version 2, compatible with version 1) with `<lane>:<productId>` candidate entries and `<lane>` preference entries. `put` records picked (`status: 'picked'`) or skipped (`status: 'dismissed'`) screening decisions, muting shops on `shop_unfollowable` and down-weighting categories on `category_mismatch`; `outcome` records post-test outcomes (`pending` / `hit` / `clicks_no_orders` / `no_traffic`), boosting hit categories and penalizing single-round spikes after `no_traffic` flops; `preferences` unmutes shops, restores categories, or resets lane preferences; `list` annotates picked items with live `compass.db` board status (`still_climbing` / `holding` / `slipping` / `dropped` / `awaiting_next_round`) and due follow-up flags. The candidate routes register only when the composition provides `storageDomain`; without it they answer 404 while `/__luopan/report/recommendations` still serves unpersonalized recommendations. The `luopanReportAccess` provider supplies the same authorization to model tools. Projection version 2 rebuilds each report's allowed prefixes from its publication event. [ui-luopan-report](../ui-luopan-report/README.md) owns cards, recommendations, candidate tracking, and deep-link navigation.

<a id="config"></a>
## Config

| Key | Default | Meaning |
|---|---|---|
| `tokenFile` | `gateway/.luopan-internal-token` | Shared internal token file; relative paths resolve against the backend working directory (the gateway supervisor sets it to the repository root). Must name the same file the gateway's `luopan.tokenFile` names. |
| `dbPath` | `D:\hyk_sort\apps\luopan\data\compass.db` | Absolute path of the collector's `compass.db`. |
| `busyTimeoutMs` | `10000` | Milliseconds one statement waits for the collector's write lock. |
| `defaultWorkspace` | `''` | Workspace registry id or path used when a delivery names none; empty leaves the Session unassigned to a Workspace. |
| `recommendationLimit` | `8` | Primary recommended product count returned per report when the request names no limit. |
| `recommendationHistoryRounds` | `5` | Recent snapshot rounds inspected for multi-round trajectory and climb consistency. |
| `recommendationCategoryCap` | `2` | Maximum primary slots one category takes while other categories still have candidates. |
| `surgeDeltaThreshold` | `50` | Single-round rank climb threshold classifying a surging dark horse. |
| `lowPriceCautionMax` | `15` | Price ceiling in CNY at or below which `low_price_margin` caution is raised. |
| `highPriceCautionMin` | `199` | Price floor in CNY at or above which `high_price_ticket` caution is raised. |
| `ultraLowPriceMax` | `9.9` | Price ceiling in CNY at or below which ultra-low-price items lose recommendation score. |
| `dismissCooldownDays` | `7` | Days a dismissed product stays excluded from recommendations. |
| `feedbackReminderDays` | `3` | Days after picking a pending candidate before outcome follow-up is flagged due. |

```yaml
- id: luopan-report
  name: '@deepseek-ai/dsh-experimental-luopan-report'
  config:
    dbPath: !!js process.env.LUOPAN_DB_PATH || 'D:\\hyk_sort\\apps\\luopan\\data\\compass.db'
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

### Selection tools

#### What the model sees

When the composition mounts a tool registry, the plugin registers `luopan_recommendations` (the report's ranked picks with scores, trajectories, and cautions); beside `storageDomain` it also registers `luopan_candidates` (the lane's testing pool with live board status, test outcomes, due follow-ups, and active preferences) and `luopan_feedback` (writes a pick, a skip with its reason, or a test outcome the user stated in conversation). Every call requires `reportId` and is authorized against the calling Session like the browser routes. Reads and writes run the same ranking and candidate operations as the panel; a write accepts only a product id, and its product facts come from the report batch or the stored record. Records keep the surface of their latest write in `via` (`panel` or `chat`).

#### Token effect

A composition that registers these tools carries three more tool schemas on every request; each call retains its text result — at most `recommendationLimit` primary picks plus backups, or the lane's picked records.

#### KV Cache effect

The tool schemas are static, so they extend the cached tool prefix once; calls append normal Session request/result history.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- **Deliberate sandbox bypass** — `dbPath` is opened through `node:sqlite` because `ctx.fs` is confined to the tenant sandbox root and the collector checkout is outside it; the bypass is limited to that one configured file, opened read-only.
- **No tenant-name check** — the envelope's `user` is validated for shape but not compared against the running tenant; the boundary is the per-user backend process plus Workspace resolution, and the gateway is the only component allowed to aim a delivery at a tenant.
- **Lane labels cover the two known lanes** — `main` renders 大盘 and `acc` renders 服配; any future lane renders as its own name until the table grows.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

The batch ledger tables (`report_delivery` etc.) live in the collector's database and are queried through `@deepseek-ai/dsh-experimental-tool-luopan`'s `db.ts`, the single home of `compass.db` access; a database whose ledger tables do not exist yet reads as "no batches" rather than failing. The idempotency state is a host-only Session projection (never sent to clients), following the repository's rule that resumed state comes from projections rather than synchronous event-log reads. Session-list recency advances when `luopan/report-published` is appended, through the event handler in `packages/api/session-controller/src/list.ts`; it uses the same activity rule as `image2/job-start`.

No runtime invariant companion is published; the package registers one projection, one delivery route, authorized read routes, and the candidate routes over one storage domain; it owns no independently mutable replica of the collector data, and the candidate records have no second copy to diverge from.

</details>
