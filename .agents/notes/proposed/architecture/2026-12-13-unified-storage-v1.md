# Agent Note: Unified storage V1 for product image sets and the media library

Status: proposed

English | [中文](2026-12-13-unified-storage-v1.zh.md)

## Problem

Two tenants can browse the same product folder. If one generates an image set, only the tenant with access to that output should see it marked as published. Caching the entire response for everyone risks exposing that state. Scanning the same source tree separately for every tenant duplicates work.

A person opening the library wants the first page quickly, even after a restart. The following paths explain why returning fewer rows alone cannot bound startup memory or query work. These are source observations. The service machine has not been profiled.

| Path | Current work | Design consequence |
|---|---|---|
| [Domain open](../../../../packages/storage/storage-domain/src/index.ts) and [SQLite KV reads](../../../../packages/storage/storage-sqlite/src/unit.ts) | Opening a domain loads and validates all records. Its synchronous reads depend on that snapshot. | Routing the same domain to SQLite still loads the whole table. |
| [Personal library](../../../../packages/media/media-library/src/personal-source.ts) and [startup](../../../../packages/media/media-library/src/index.ts) | Startup builds maps and schedules video previews. Listing copies, counts, filters and sorts before slicing a page. | Move listing, counts and lookup by content key to indexed reads. Bound background work too. |
| [Product picker](../../../../packages/media/ui-product-pipeline/src/client/ProductPipelineChip.tsx) and [catalog service](../../../../packages/media/product-pipeline/src/index.ts) | A global search collects candidates from multiple folders. Template listing and usage requests both enumerate the catalog. The picker waits for both. | Reuse verified catalog data and separate usage from the first display. |
| [Shared media](../../../../packages/media/media-library/src/readonly-dir-source.ts) and [published images](../../../../packages/media/product-pipeline/src/download.ts) | A directory listing sorts before paging. Loading a result can repeatedly enumerate its output files. | Index folder entries and published file lists. Measure image transfer and rendering separately. |

## Proposal

**Agreed scope.** Deliver storage plugins, product image sets, the personal and shared library, and the complete Baoluo Console storage page together. Improve startup, memory use, search, scrolling and preview loading. Keep existing ownership and recovery rules for running jobs. This document records the V1 plan before implementation.

**Agreed deployment.** Start on one service machine. The platform runs a dedicated DSH profile to maintain public data. Tenants read published public data and keep private records in separate SQLite files. Redis caches both public and private results. Disk holds durable indexes and reusable previews. Leave development-machine and multi-host deployment for later through configurable providers and locations.

**Upstream compatibility.** Follow the [project rules](../../../../AGENTS.md) and [profile composition model](../../../../docs/architecture.md). Prefer independent Cordis plugins, bundles and profile patches. Keep the existing Storage hub, KV APIs, agent loop and session formats intact. Before an unavoidable upstream edit, explain the missing extension point, smallest diff and expected merge cost, then obtain the user's agreement.

This extends the [domain KV design](../../implemented/architecture/2026-07-24-domain-kv-storage-and-workspace.md) with an independent data form. It follows the distinction between authoritative and rebuildable data in [storage recovery](2026-07-28-storage-root-and-derived-medium-recovery.md). Small settings, workspace records, session logs and existing session search keep their current providers. Other products, including Image2 and compliance reports, can be assessed after V1.

The following module boundaries, data layouts and thresholds are proposals. The agreed behaviors remain the criteria for choosing an implementation.

## Data ownership and access

| Scope | Identity supplied by the Host | Visibility and examples |
|---|---|---|
| `global` | Published source and version | Only sources explicitly shared by the platform. The public instance writes, authorized tenants read. Examples include approved templates, common product codes and preview metadata. |
| `tenant` | Tenant identity and its storage root | Default. Personal assets, favorites, tags and settings can be shared across that tenant's sessions and workspaces. |
| `workspace` | Tenant and verified DSH workspace | Project-specific records stay with their workspace. |
| `session` | Tenant and authorized session | Session context and owner-only job operations stay with the originating session. |

Apply scope before reading records, cached results, counts, previews or change notifications. Recheck access on download and execution. Reject missing or inconsistent ownership. A missing workspace must never silently broaden a workspace request. Keep a domain's existing `global` singleton local to that domain.

[Moving a session](../../../../packages/workspace/workspace/src/index.ts) can change its grouping without moving files. The proposed rule keeps session records with the session and workspace records with their original workspace. Recheck access after a move or removal. A reused login must not inherit old caches or data. Verify how the Gateway distinguishes successive accounts before migration.

## Components and data flow

| Request | Path on the service machine | If the cache misses |
|---|---|---|
| Public catalog | Tenant DSH → authorized public Redis entry | Read the published SQLite snapshot. Only the public instance may populate the shared cache. |
| Personal favorites | Tenant DSH → private Redis partition | Query that tenant's SQLite file and cache the authorized page. |
| Thumbnail | Authorized source → versioned disk preview | Read the verified original and encode once for concurrent requests. |
| Administrative action | Console → Gateway → responsible DSH instance | Read durable task state directly. Redis does not own task progress. |

The [Storage hub](../../../../packages/storage/storage/src/index.ts) supports additional data forms. Mount indexed access separately so a large table can open without `loadAll()`. Preserve validation on writes and on decoded results. A caller that requests an unsupported query must get an explicit failure rather than silently scanning everything.

| Proposed plugin | Responsibility |
|---|---|
| `storage-scope` | Bind trusted scope to a request, check access and derive cache partitions. |
| `storage-query` | Declare typed filters, ordering, page cursors, batch reads, counts and required indexes. |
| `storage-query-sqlite` | Own schemas, transactions, migrations and indexed reads off the Host's main thread. |
| `storage-cache` | Control expiry, quota, eviction, duplicate work and disk previews. |
| `storage-cache-redis` | Handle shared and tenant caches, access limits, change hints, reconnects and fallback. |
| `storage-index` | Maintain source catalogs, reconcile file changes and publish verified versions. |
| `storage-migration` | Track copy progress, changes, verification, cutover and rollback separately per tenant and dataset. |

The package count can change. Combine roles that evolve together. Business plugins own the meaning of filters, file validation and visibility. Use the existing DSH launcher and keep administrative control separate from ordinary reads.

### Product image sets

1. The public instance indexes explicitly shared product roots, browse folders and verified templates. Keep source identity, relative path, code, category, version, thumbnail reference and sort fields. A tenant-configured path remains private unless the platform publishes it. Keep review-only templates, tenant naming overrides and unpublished items outside public results.
2. For a matching catalog version, serve a cached page or query the index and cache the page. Merge [output availability](../../../../packages/media/product-pipeline/src/candidates.ts), saved parameters and authorized usage counts after resolving the caller. Never share that combined response. Show the template list while usage loads. Preserve any explicitly authorized aggregate without exposing individual records.
3. If tenants A and B can see code `A23` and only A has published output, both reuse the same source entry. A sees its output, B sees no output. Key [preview renditions](../../../../packages/media/product-pipeline/src/template-preview.ts) by permitted source, digest, size and encoding. Verify visibility again when serving an image.
4. Record a versioned output manifest on successful publication. Reconcile older or externally changed outputs. Show small previews for visible cards and read originals on demand. Keep task identity, owner checks, results awaiting session delivery and [job recovery](../../../../packages/media/product-pipeline/src/product-jobs.ts) intact. Query unfinished work and undelivered completions first. Never resubmit paid work to rebuild an index.

### Personal and shared library

**Personal library.** The tenant database becomes authoritative for migrated metadata. Keep stable asset IDs, attachment references, content keys, names, notes, tags, favorites, pinned subjects, collections, membership, origin data, dismissed items and backfill state. Preserve deduplication and prevent removed items from reappearing during backfill. Existing attachments stay in place.

**Paged reads.** For the [current 80-item screen](../../../../packages/client/ui-media-library/src/client/MediaLibraryPanel.tsx), query only the visible page and the fields needed by its cards. Index common combinations such as type, creation time and ID. Use a stable ID to break sort ties. Bind cursors to scope, source, filter, order and revision. On a stale cursor, refresh the page explicitly. Keep counts consistent with their existing view definitions and avoid recounting the whole library on every scroll.

**Search and display.** Keep substring matches across names, notes, prompts, tags and product paths, including two-character Chinese terms such as “短袖” and fragments such as “23”. The [FTS5 trigram tokenizer](https://sqlite.org/fts5.html#the_trigram_tokenizer) alone misses short terms in full-text queries. Evaluate a short-term index with exact substring verification. Load video covers and images near the viewport first, bound prewarming and limit mounted cards as the user scrolls.

**Shared library.** Reuse [media source registration](../../../../packages/media/media-library/src/source.ts) where applicable. Index authorized folders and their children, preserving the separate behavior of product browsing and shared library browsing. A read-only directory configured for one tenant is not automatically public. Keep validation of the actual file and allowed root on preview, download and export.

## Storage, caching and recovery

| Data | Source of truth | What can be discarded |
|---|---|---|
| Shared templates, products and directories | Published source files, manifests and platform access policy | Superseded indexes and previews after a usable replacement exists |
| Tenant metadata and jobs | Old store until cutover, then tenant SQLite | Query caches and rebuildable indexes only |
| Originals and conversation history | Existing attachment store, publication directories and session logs | Derived previews only |
| Migration state and administrative actions | Durable checkpoints, change journal and audit records | No eviction through cache controls |

**SQLite layout.** Keep active databases on persistent local disks even when source files are on a network share. Use one public writer and publish consistent, versioned read-only snapshots to authorized readers. Keep the last usable snapshot until its replacement opens successfully. Do not copy a live database file without its committed state. See [SQLite snapshots](https://www.sqlite.org/backup.html) and [WAL constraints](https://sqlite.org/wal.html).

Use one private database per tenant, with workspace and session ownership recorded where needed. Index frequently filtered fields and keep variable parameters in validated JSON. For example, a media table needs content-key lookup, a tag membership index and a stable creation-time order. A job table needs owner and recovery-state lookups. Bound open connections, worker queues and transaction duration. Return an explicit retryable error when a write cannot safely complete.

**Cache reads and writes.** Use Redis for hot pages, common lookups and recent summaries. Use disk for indexed data and thumbnails. Keep original files, credentials, durable actions and sole copies of user data out of Redis. Derive cache keys from environment, trusted scope and owner, dataset, permission version, data revision and normalized request. Coalesce identical authorized misses. Keep sensitive search text out of keys and logs.

Commit a private change and advance its revision in one SQLite transaction. Invalidate affected pages and counts after commit. A request after a successful edit must observe the committed value. Check the authoritative revision on reconnect and before reusing older entries. [Redis notifications](https://redis.io/docs/latest/develop/pubsub/) can be missed. They only accelerate refresh. Use bounded expiry and reject stale writes from earlier refreshes.

**Quotas.** Apply platform defaults with per-tenant overrides for Redis and disk caches. Allocate dynamically with no reserved capacity. At a tenant limit, prevent further growth for that tenant without borrowing another tenant’s quota. Charge shared content once to a separate public budget. Account for tenant usage at the cache service, expire or evict that tenant's cold entries first and bypass new cache writes under pressure. Reconcile counters after expiry, restarts or manual cleanup. [Redis memory limits](https://redis.io/docs/latest/develop/reference/eviction/) apply to an instance, so tenant limits require separate accounting and headroom for overhead.

**Automatic recovery.** Changes trigger incremental updates. Scheduled reconciliation catches missed changes, and administrators can request refresh or rebuild. Stage and verify each update before publishing it. Keep the last good version on failure and retry automatically in the background. Record the source, last success, progress and error. A failed scan is not evidence of deletion. Remove confirmed deletions and invalidate affected previews. When access is revoked, deny further access even if a cached result exists.

| Failure | User experience and recovery |
|---|---|
| Redis unavailable or full | Stop waiting after a bounded timeout, use SQLite and disk, reconnect in the background and refill on demand. |
| Public service stopped or source offline | Serve the last authorized version with its age and a warning. Check files before use. With no usable version, show an unavailable state and retry. |
| Damaged index or tenant database | Rebuild derived data separately. Stop affected writes on authoritative corruption, preserve evidence and restore a verified backup with subsequent changes. |

## Migration and rollback

Migrate personal asset metadata and product job history by tenant and dataset. Rebuild public catalogs from their sources, reuse valid thumbnails and leave originals and session logs in place. Keep a durable migration ID, schema versions, last applied change, verification results and active store selection. Only one store accepts business writes for a dataset at any moment.

| Step | Required behavior |
|---|---|
| 1. Prepare | Back up the old store. Identify every writer, including background jobs. Establish a durable change journal before taking the baseline. If changes cannot be captured reliably, do not start cutover. |
| 2. Copy | Keep serving from the old store. Copy automatically in bounded, restartable background batches. Limit CPU, disk bandwidth and concurrent tenants. Replay creates, edits and deletions in order without duplicating records. |
| 3. Verify | Compare IDs, normalized values, counts, attachment references, collection membership, hidden items, owners, pending jobs and delivery state. Record mismatches per tenant. Keep the old store active on any unexplained difference. |
| 4. Switch | Briefly hold new writes only for the affected tenant and dataset. Drain accepted writes, replay the tail, verify the final revision and atomically select the new store. Refresh cache versions. Resume queued writes exactly once or return a clear retry result. |
| 5. Recover | On timeout before the switch, release writes to the old store. After interruption, read the durable selection before retrying. After cutover, retain the backup and capture new changes for rollback. |

A rollback must bring the old representation up to the latest acknowledged change, verify it under the same write guard, then change the active store. If reverse conversion cannot preserve data, block rollback, retain the new store and escalate recovery. Test this path before allowing a tenant to switch. A backup from before cutover alone cannot provide lossless rollback.

## Baoluo Console and Gateway

**All authenticated Console administrators have full storage management rights.** Keep existing login and server-side checks. Do not add permission tiers. Sidebar visibility only controls navigation. Reading storage statistics does not require exposing private images, prompts or conversations. Require a second confirmation showing target, scope and consequences for cache clearing, full rebuilds, disruptive configuration changes, cutover and rollback.

Follow the [Baoluo deployment model](../../../../docs/lan-managed-workspaces.md). The browser calls the Console, which forwards authenticated management requests to the Gateway. The Gateway coordinates the public DSH instance and relevant tenant services. Keep database credentials and Redis connections out of the browser. Reject a stale configuration edit and ask the administrator to refresh.

Add **Storage management** under Baoluo. Build the following six views alongside the services they control. Display unavailable metrics as unknown, with the last successful sample time.

| View | Information and actions |
|---|---|
| Overview | Service health, Redis connectivity, SQLite size, disk space, cache hit rate, query latency, degraded reads and recent errors. |
| Public indexes | Counts and last success by source, incremental refresh, rebuild, progress, pause, resume and failure details. |
| Tenant storage | Asset and job counts, database and cache usage, quota overrides, reset to defaults, clear selected cache and rebuild selected indexes. |
| Cache management | Public and private usage, hits and evictions by business area, expired entries, scoped cleanup and fallback status. |
| Migration | Per-tenant progress, last checkpoint, errors, verification, backup and rollback readiness. Support pause, resume, retry, recheck and guarded rollback. |
| Settings | Redis endpoint and limits, default and public quotas, expiry, cleanup, watchers, reconciliation cadence, concurrency, transfer rate and retry policy. Mask secrets. |

**Cross-project work.** In the Baoluo checkout, extend `frontend/src/menu-layout.ts`, the router and views, the Console proxy allowlist in `console/app/routes/baoluo_routes.py` and Gateway management routes. Reuse the existing operation history and progress presentation. Record actor, time, target, action, scope, task ID and outcome without secrets. Give long jobs durable IDs and checkpoints so a browser refresh or Gateway restart can recover progress. Repeated submissions must return the existing task while it is running.

## Delivery sequence

| Phase | Deliverable | Evidence before proceeding |
|---|---|---|
| 1. Foundation | Measure the old system, confirm Windows Redis hosting, local storage and profile wiring. Define the management API and scope resolver. | Start and stop the public profile independently. Verify old profiles still work. Identify any unavoidable upstream edits before making them. |
| 2. SQLite | Deliver query and ownership rules, versioned schemas and the change capture design. | Trace a first page, deep page and restart without loading all records. Demonstrate access isolation. |
| 3. Caching | Connect Redis and disk previews, quota management and health views. | Exercise two tenants, full cache, outage, reconnect and permission revocation. |
| 4. Product sets | Integrate catalog, usage, published results and job recovery. Add index controls. | Verify shared code lookup, distinct output flags and no repeated paid jobs after restart. |
| 5. Library | Integrate personal and shared browsing, previews and tenant controls. | Compare search results, ordering, counts and first-page memory against the baseline. |
| 6. Migration | Rehearse copying, switching and rollback on isolated data. Expose progress and recovery controls. | Interrupt each phase, reconcile concurrent edits and demonstrate lossless rollback after new writes. |
| 7. Rollout | Integrate all six views, review metrics and rehearse a limited tenant rollout. | Verify confirmations, audit history and restart recovery. Obtain separate deployment authorization before a production pilot, then expand only on satisfactory results. |

## Alternatives considered

**Route all domains to SQLite.** That changes how records are written but preserves full snapshot reads. A separate query plugin keeps the synchronous KV interface useful for small data while allowing indexed tables to load on demand.

**SQLite with only process-local memory caches.** It avoids an extra service, but each tenant process keeps its own hot catalog. Redis adds deployment and capacity management in return for cross-process reuse and centralized cache controls.

**MongoDB or PostgreSQL as the primary store.** Flexible documents or centralized concurrent writes could justify a database service later. V1 has one public writer and separate private databases. Revisit this choice if multiple machines must update shared records or write contention exceeds the measured budget.

**Run indexing inside the Gateway or stop all tenants for migration.** An independent DSH profile keeps source monitoring and indexing portable. A bounded wait for affected writes allows other tenants to continue, at the cost of change tracking and recovery logic.

## Acceptance criteria

**Required behavior.** Run the following scenarios through the shipped profiles and Console in an authorized, isolated environment. These are future acceptance conditions. No performance or recovery result has been measured for this proposal.

- Two tenants with identical product codes and overlapping local IDs share approved public entries only. Private lists, counts, cursors, jobs, thumbnails and notifications never cross scopes. Revoke access while a cache entry is hot and confirm denial.
- Verify two-character search, partial product codes, stable pagination with equal sort values, stale cursors and correct edits. Restart without building a full asset map. Verify a deep page does not enumerate every directory or sort the full collection again.
- Disconnect the share, interrupt indexing, fill and clear Redis, miss an update notification and restart the service. Recover without deleting originals, returning withdrawn data, exposing unverified catalog versions or losing acknowledged edits.
- Every Console administrator can manage storage. Ordinary tenant sessions cannot invoke administrative actions. Verify target previews, confirmations, conflicting configuration updates, action history and resumable progress.
- Exercise migration with writes, deletions, active jobs, failed verification, timeout, restart and post-cutover rollback. Require zero lost acknowledged changes, zero duplicate billable jobs and zero unauthorized records.

**Proposed performance targets.** Use 100,000 public product codes, 1,000 templates and 100,000 assets for one tenant. These synthetic workload sizes carry no production capacity guarantee. Compare before and after on the same machine and dataset, separating cold start, warm reads and Redis outages. Record hardware, tenant concurrency, sample count, cache state and p95, the time within which 95% of requests complete.

| Measure | Candidate target |
|---|---|
| Ordinary list query, p95 | ≤ 100 ms |
| Hot cache lookup, p95 | ≤ 20 ms |
| Product code search, p95 | ≤ 200 ms |
| First usable list | ≤ 1 second from opening the view until the first page accepts interaction |

Measure process readiness, first usable library page, idle and peak memory per tenant, aggregate Redis memory, disk use, thumbnail transfer, decoding and scrolling separately. Set startup and memory budgets from the baseline before rollout. If query latency improves but scrolling still stalls, investigate the image and rendering path.

## Risks

- **Deployment and isolation.** Confirm the supported Windows Redis installation, service supervision, local disk capacity and backup restoration. The documented Windows tenant processes share an OS account. Directory layout and Redis key names alone cannot enforce isolation. Verify server authorization, restricted Redis commands and key access, and direct file access before rollout.
- **Shared capacity.** Dynamic limits do not reserve RAM. Measure accounting accuracy, eviction fairness, snapshot storage and worker memory under competing tenants. Set quota defaults, refresh intervals and write-wait limits only after measurements.
- **Correctness under failure.** Confirm durable change capture for every old writer, reverse conversion, backup retention and the policy for an unavailable audit sink. In-memory job tracking alone cannot support restart recovery. Keep a tenant on the old store until the recovery evidence is complete.
- **Integration cost.** Recheck the current DSH and Baoluo source versions when implementation starts. If the existing plugin interfaces cannot cover a required read, write or recovery path, stop that change for the upstream discussion. Replacing the session format, deploying to a development machine and moving to multiple servers remain outside V1.
