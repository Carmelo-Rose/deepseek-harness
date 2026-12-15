---
description: "Unified media library Host service (`ctx.mediaLibrary`): a tenant-scoped personal index over `attachments/v1`, automatic indexing and startup backfill of chat, image, video, and remake media, readonly shared directory sources, thumbnail caching, HTTP content/upload/ZIP routes, and a Typert Remote API."
kind: package-reference
---
# @deepseek-ai/dsh-media-library

English | [中文](README.zh.md)

## Summary

Host media library: one tenant-scoped personal index over `attachments/v1` plus readonly shared directory sources, exposed as `ctx.mediaLibrary`, a Typert Remote API, and HTTP content / upload / ZIP routes with byte-range seeking. It indexes chat, image, video, and remake media automatically, backfills recent Sessions on startup, and caches derived thumbnails within a byte budget. Removal drops the index record, never the underlying attachment blob. Consumers read records and stream bytes; nothing here reaches a model on its own.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Further Exploration](#further-exploration)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

-----

<a id="use-this-package"></a>
## Use this package

Mount the plugin in a Host profile to get `ctx.mediaLibrary` and the matching Remote endpoints the browser media-library surfaces call. Personal assets are stored per tenant, so two tenants sharing a Host never see each other's records.

Call `ctx.mediaLibrary.registerSource(provider)` to contribute another source and keep its disposer; `sources()` reports what is registered and what each source can do. Reads go through `list`, `get`, `browse`, and the content route; writes through `saveFromAttachment`, `importFromSource`, `update`, `batchUpdate`, `removeAssets`, and `toggleFavoriteByKey`. Collections are managed with `listCollections`, `createCollection`, `renameCollection`, and `deleteCollection`.

Set `sharedRoots` in configuration to expose a readonly directory tree, and `backfillOnStart` to control the startup pass. `syncNow()` runs the same idempotent pass on demand.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

### Service API

- `ctx.mediaLibrary.registerSource(provider)` — registers an additional `MediaLibrarySource` provider and returns a disposer.
- `ctx.mediaLibrary.sources()` — lists all registered sources and their capabilities.
- `ctx.mediaLibrary.list(query)` — queries indexed assets with filtering, sorting, and cursor pagination.
- `ctx.mediaLibrary.browse(request)` — browses directories and media files in a readonly shared directory source.
- `ctx.mediaLibrary.get(request)` — fetches a single asset record by source and ID.
- `ctx.mediaLibrary.saveFromAttachment(input)` — saves or updates an existing attachment reference in the personal library.
- `ctx.mediaLibrary.importFromSource(input)` — copies a readonly source asset into the personal library.
- `ctx.mediaLibrary.update(input)` / `batchUpdate(input)` / `remove(input)` — updates metadata or removes records from the index without deleting underlying attachment blobs.
- `ctx.mediaLibrary.listCollections()` / `createCollection` / `renameCollection` / `deleteCollection` — manages user collections.
- `ctx.mediaLibrary.syncNow()` — triggers an idempotent backfill pass.

### Configuration

| Field | Default | Description |
| --- | --- | --- |
| `sharedRoots` | `[]` | Readonly shared directory sources (`{ id, label, path, defaultRole? }`). |
| `maxUploadBytes` | `536870912` | Maximum upload byte length (512 MiB). |
| `thumbCacheMaxBytes` | `536870912` | Maximum tenant-local thumbnail cache size (512 MiB). |
| `thumbMaxEdge` | `360` | Maximum pixel edge for image grid thumbnails. |
| `videoThumbConcurrency` | `2` | Maximum video covers extracted concurrently, shared by foreground requests and background warming. |
| `videoThumbTimeoutMs` | `30000` | Maximum time for one ffmpeg video-cover extraction. |
| `ffmpegPath` | `ffmpeg` | ffmpeg executable name or absolute path. |
| `displayMaxEdge` | `1600` | Maximum pixel edge for display previews. |
| `defaultPageSize` | `60` | Default pagination size for `list` and `browse`. |
| `maxPageSize` | `200` | Maximum pagination size for `list` and `browse`. |
| `maxTagsPerAsset` | `20` | Maximum tags per asset. |
| `maxTagLength` | `40` | Maximum characters per tag. |
| `maxNoteLength` | `1000` | Maximum characters in asset notes. |
| `maxZipItems` | `100` | Maximum items in a single ZIP download. |
| `maxZipBytes` | `536870912` | Maximum aggregate bytes in a single ZIP download. |
| `backfillOnStart` | `true` | Whether to run background backfill on first startup. |
| `backfillMaxSessions` | `200` | Maximum recent sessions scanned during startup backfill. |
| `autoIndexChatDocuments` | `false` | Whether to automatically index non-media document attachments from chat messages. |

`PersonalLibrarySource` owns the tenant index: metadata lives in the storage root, bytes stay in `attachments/v1`, and one content key per file identity deduplicates repeats. `ReadonlyDirSource` walks a configured root and returns entries without copying or writing. `indexer.ts` turns Session events into indexable media, and `applyAutoIndexBatch` writes a batch idempotently. `MediaThumbCache` derives grid and display variants inside `thumbCacheMaxBytes`.

Every mutation that changes records, collections, or the registered source set emits `media-library/changed` with `MediaLibraryChangedEvent`: a monotonic `revision` and a `reason` of `upsert`, `update`, `remove`, `collection`, `backfill`, or `sources`. Consumers refresh from the Remote rather than trusting the payload, so a dropped event costs one stale page, not a lost record.

-----

Video `variant=thumb` responses use a 720-pixel maximum edge by default; pass `edge=720` or `edge=1080` to select either cached size. Covers preserve aspect ratio, never upscale, use Lanczos resampling, and encode as WebP quality 92. Existing personal-library video attachments and new video uploads warm both sizes in ascending order; ffmpeg must be installed or configured at `ffmpegPath`. Extraction failures return HTTP 503 so clients can fall back to the original video.

The default personal index remains the existing `media_library` storage domain. Mount `@deepseek-ai/dsh-unified-storage` with the tenant role to enable indexed SQLite reads, bounded query caching, a tenant preview directory, public directory pages, and migration management. Without that service, the media library uses the existing domain and directory scanning behavior.

The SQLite catalog stores tenant-owned assets, collections, collection membership, tags, dismissed content keys, and session backfill state. It keeps attachment blobs in `attachments/v1`. Indexed pages use a stable query-bound cursor, substring search including one- and two-character terms, indexed sorting and collection membership, and aggregate counts cached for the current database revision. A stale or cross-tenant cursor returns an empty page with `cursorExpired`; the client asks the user to refresh before requesting another page.

Shared directory sources call `authorizeRoot()` before browsing, resolving an item, or serving its bytes. Public indexed pages supply directory and file metadata without opening each listed file; preview and download requests resolve the configured root again and validate the real path and file. Indexed entries include a revision derived from file identity and timestamps, so browsing avoids per-file stats; older entries without one use a legacy list version until refreshed. Preview requests reauthorize the root and recheck the live revision after generation or before a conditional response. If a configured root is removed from the authorization policy, the source stays unavailable instead of falling back to private directory scanning.

Migration copies legacy rows in batches while the legacy domain remains authoritative. The storage manager must explicitly verify and switch. Verification reconciles added, changed, and deleted assets, collections, dismissed keys, and backfill metadata before comparing the complete snapshot. Rollback copies the latest SQLite records back, verifies them, and only then returns authority to the domain.

A small separate domain records the cutover state. Removing the tenant storage plugin after cutover makes media access fail closed; restore the plugin before starting that tenant. A newly created empty SQLite file cannot be treated as proof that rollback completed.

Personal pages, short-substring matching, and counts use a separate read-only SQLite worker. Each read uses a single committed revision. The Host rechecks that revision before returning a cached page. The gallery mounts interactive cards and video metadata only near the viewport, preserving offscreen geometry and keyboard focus. Additional pages contain up to 80 cards.

Private shared directories keep the existing per-folder filesystem scan when the public catalog has no entry for that authorized root; they do not yet have a durable tenant directory index.

Gallery cells and placeholders for every loaded page remain in the DOM to preserve scroll geometry; only offscreen card media is unmounted. Service-machine latency measurements remain unverified.

<a id="further-exploration"></a>
## Further Exploration

- [Browser media library surface](../../client/ui-media-library/README.md) — the panels, picker, and cached client snapshot built on this service
- [Attachments](../../attachment/README.md) — the blob store whose references these records point at

-----

<a id="model-experience"></a>
## Model Experience

None, as the index stores attachment references and answers browser and Remote reads; media reaches a model only through a user's own attachment action and the existing attachment events.

#### KV Cache effect

None.

## Known Limitations and Deferred Work

- Removal is non-destructive (index-only with `dismissed` suppression); physical garbage collection of unreferenced `attachments/v1` blobs is deferred to Phase 3.
- `product-pipeline`, `script-cut`, `product-compliance`, and `team` shared read-write sources are deferred to Phase 2 and Phase 3 via `registerSource()`.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

`src/index.ts` holds the service and its Remote surface; `src/personal-source.ts` and `src/readonly-dir-source.ts` are the two `MediaLibrarySource` implementations, and `src/source.ts` is the provider contract a new source must satisfy. `src/spec.ts` declares the durable `media_library` storage domain in the per-record JSON layout, so a record field change follows the adjacent-migration rule instead of rewriting a committed generation.

Backfill stays idempotent: `CURRENT_BACKFILL_VERSION` gates one pass per tenant, `syncNow()` re-runs the same code path, and `dismissed` suppression prevents re-adding what a user removed. Thumbnail derivation is bounded by `thumbCacheMaxBytes`, so cache pressure evicts rather than growing past the tenant's allowance.

</details>
