---
kind: package-reference
---

# `@deepseek-ai/dsh-media-library`

Unified media library Host service (`ctx.mediaLibrary`) providing a personal tenant-scoped metadata index over `attachments/v1`, automatic indexing and startup backfill of chat/image/video/remake media, readonly shared directory sources, HTTP streaming/upload/ZIP routes, and a Typert Remote API.

## Service API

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

## Configuration

| Field | Default | Description |
| --- | --- | --- |
| `sharedRoots` | `[]` | Readonly shared directory sources (`{ id, label, path, defaultRole? }`). |
| `maxUploadBytes` | `536870912` | Maximum upload byte length (512 MiB). |
| `thumbCacheMaxBytes` | `536870912` | Maximum tenant-local thumbnail cache size (512 MiB). |
| `thumbMaxEdge` | `360` | Maximum pixel edge for grid thumbnails. |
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

## Model Experience

This package exposes no model-facing tools, system prompts, or hidden model-visible inputs, and has zero KV Cache impact. Media chosen by the user enters the session through explicit user actions and existing attachment events.

## Known Limitations and Deferred Work

- Removal is non-destructive (index-only with `dismissed` suppression); physical garbage collection of unreferenced `attachments/v1` blobs is deferred to Phase 3.
- `product-pipeline`, `script-cut`, `product-compliance`, and `team` shared read-write sources are deferred to Phase 2 and Phase 3 via `registerSource()`.
