---
description: "Browser media library surface: the full-page library manager behind a left-sidebar entry, the modal asset picker, the app-wide upload and favorite toast, the `@` library mention source, and the optional `ctx.mediaLibrary` client service other client packages read for asset lists, insertion, and drag payloads."
kind: package-reference
---
# @deepseek-ai/dsh-client-ui-media-library

English | [中文](README.zh.md)

## Summary

Browser media library: the full-page manager opened from the left-sidebar entry, the modal asset picker in `shell.overlay`, the upload / deduplication / favorite / removal toast, and the `@` library mention source. It also provides the optional `ctx.mediaLibrary` service that consumer plugins such as `video-remake` read for asset and subject snapshots, file retrieval, insertion, and drag payloads. The cache mirrors the newest personal assets at apply and on every `media-library/changed` remote event; nothing here persists an asset.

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

Choose the media library entry in the left sidebar to open the full-page manager, where the reader browses the personal library, filters by kind, role, collection, or favorite, uploads files, edits tags and notes, and downloads or removes assets.

A consumer plugin calls `ctx.mediaLibrary.openPicker(options)` to open the modal picker over the same asset list, or reads `ctx.mediaLibrary.assets` and `ctx.mediaLibrary.subjects` to render its own shelf. `registerPanelPickerHandler` keeps a panel-hosted Library control inside that panel instead of navigating to the full page, and `registerIntakeHandler` routes chosen assets into a mode-owned draft rather than the ordinary composer.

Type `@` in the composer while the library is available to search library images and videos as mention candidates; the frequent and recent groups come from this package's mention source.

Mount the plugin in the Web composition. Every surface is optional from the consumer's side: `ctx.mediaLibrary` is declared optional, so a composition that omits this package keeps its own fallbacks.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

| Registration | Kind | Role |
|---|---|---|
| `main` (key `media-library`) | keyed | The full-page manager (`MediaLibraryPage`) the sidebar entry opens. |
| `sidebar.panellist` (`id: 'media-library'`, `order: -10`) | list | The left-sidebar entry and its icon. |
| `shell.overlay` (`id: 'media-library.picker'`) | list | The modal asset picker, opened through `ctx.mediaLibrary.openPicker(...)` and reading the same asset snapshot. |
| `shell.overlay` (`id: 'media-library.toast'`) | list | Transient feedback for uploads, deduplication hits, favorites, and removals. |
| `inputTriggers` source | provider | The `@` mention source over library images and videos, grouped by frequent and recent. |
| `ctx.mediaLibrary` | service | The optional client service: `assets`, `subjects`, `openPicker`, `openPanel`, `openSidebarTab`, `saveAttachment`, `saveFiles`, `fetchFile`, `toggleFavoriteByKey`, `registerPanelPickerHandler`, `registerIntakeHandler`, `insertIntoSession`, `readDragAsset`, `setSessionSlotMode`. |

`refreshLibraryCache()` runs at apply and again after each `media-library/changed` remote event, and `openPicker` refreshes before it renders. It reads `remote.mediaLibrary.list` for the newest 200 personal assets in one call, keeps the whole list in a snapshot store, and derives the subject list by filtering images that are favorite, pinned, or carry a subject role. A remote failure during that refresh leaves the previous snapshot in place: the picker stays usable with what was last read, and a caller that needs current data reads `assets` after opening.

The service reads through the same Remote the full page uses, so this package stores no metadata of its own; upload bytes go to `remote.mediaLibrary` routes owned by the Host. Drag payloads carry the asset record, which `readDragAsset` returns to the dropping surface. On supported hover pointers, video cards pause and reset playback when the pointer leaves; unmounting an idle card does not seek its video.

-----

The gallery keeps layout placeholders for offscreen cards, mounts nearby media using one viewport observer, and retains focused controls during keyboard navigation. When an index or filter change invalidates a cursor, use the refresh action to start a new page sequence.

<a id="further-exploration"></a>
## Further Exploration

- [Media library Host service](../../media/media-library/README.md) — the durable index, sources, backfill, and HTTP routes behind this surface
- [Locale-owned client UI copy](../../../.agents/notes/implemented/architecture/2026-08-23-locale-owned-client-ui-copy.md) — how this surface's copy reaches the `t` seat

-----

<a id="model-experience"></a>
## Model Experience

None, as this package renders the Host media library in the browser and registers no tool, prompt, or Session event; chosen media reaches a model only through the consumer's own attachment action.

#### KV Cache effect

None.

## Known Limitations and Deferred Work

- **One cached page of assets**: the snapshot holds the newest 200 personal assets, so a picker opened before a large backfill finished can omit older assets until the next refresh.
- **The subject list is derived, not stored**: `subjects` is filtered from the same cached page, so an image that is neither favorite, pinned, nor subject-roled is absent there even though the full page lists it.
- **Dragging workspace files from `ui-sidebar-files` is deferred to Phase 2.**

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

`src/client/index.ts` owns every registration and the snapshot stores; components under `src/client/` stay presentational and receive operations through injected props or the service. Locale keys resolve from the `media-library` namespace; keep the `zh` dictionary as the key-set source of truth and every other shipped dictionary a complete mirror, because `scripts/locale-dictionary-parity.spec.ts` fails an asymmetric dictionary rather than waiting for a bare key to reach the UI.

Consumers treat `ctx.mediaLibrary` as optional and dispose their own registrations through the returned disposers, so plugin load order does not matter; `registerPanelPickerHandler` and `registerIntakeHandler` return the disposer their owning effect registers.

</details>
