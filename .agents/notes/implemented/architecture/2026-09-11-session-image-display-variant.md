# Agent Note: Session images are read as a display version or the stored one

Status: implemented

English | [中文](2026-09-11-session-image-display-variant.zh.md)

## Problem

Every place a Session image appeared in the Client read the stored image at full resolution, whatever size it was about to be drawn at. A message thumbnail is a 64px square, a gallery tile fits a 200×240 box, and a queue thumbnail is smaller still; a generated 2048×4096 picture behind any of them is tens of megabytes.

Three multipliers stacked on that:

- **No viewport gate.** `GalleryImage` and `MessageImage` started their read in a mount effect. A transcript holds every message it has loaded, so opening a session full of pictures asked for all of them at once, including the ones far below the fold.
- **Base64 on the wire, decoded one character at a time.** `session.attachment` answers with base64, a third larger than the bytes, and the Client turned it back into bytes with `Uint8Array.from(binary, char => char.charCodeAt(0))` — one callback per byte, on the main thread, twenty million of them for a 20 MB image. It then copied the result again before handing it to `Blob`.
- **No eviction.** Resolved blob URLs lived until the Session binding was released, so the decoded surfaces behind them stayed for the whole session.

The Host already derives and caches small versions of stored images for model requests: `readImageRequest` projects one attachment under a pixel-and-byte policy, names the result by a digest over the attachment id, the policy, and the encoder settings, and keeps it under the attachment root. Nothing displayed used it.

## Decision

One durable image has two versions a reader can ask for, named by `ImageDisplayVariant`: `original` is the stored normalized bytes, and `display` is the small derived version a browser puts in a tile. `session.attachment` carries a required `variant` and answers with the returned bytes' own media type, which a derived version does not share with its reference.

The `display` version is produced by the existing derivation path, not a second one. `displayImagePolicy` turns one attachment's intrinsic dimensions into the `ImageRequestPolicy` that names its display version, and `readImageRequest` derives, verifies, and caches it exactly as it does a model-request version — content-addressed, lazy, and persistent, so the first read of one picture pays the encode and old sessions benefit without a backfill.

### The budget is set on the short edge

`displayImagePolicy` scales the source so its **shorter** edge reaches `shortEdge`, never enlarging, then caps the result at `maxPixels`. A total-pixel budget would have been simpler, and it is what the model-request path uses, but it makes an image narrower the longer it is — and a long strip is exactly the case where that is wrong. `ImageGallery` scrolls a tile's full length when its height reaches 1.9× its width, because those are detail pages whose whole point is the text in them. `maxPixels` then bounds what the short edge cannot: a panorama whose short edge is already below the target.

The deployment owns all three numbers through the Session Controller's `displayImageShortEdge`, `displayImageMaxPixels`, and `displayImageMaxBytes` config fields; `DEFAULT_DISPLAY_IMAGE_POLICY` is what they default to.

### Which version each caller asks for

Tiles, thumbnails, subject chips, and queue previews ask for `display`. Opening a picture, downloading one, and re-attaching one as a generation reference ask for `original` — a reference image feeds a new generation, so handing the model a thumbnail would be a quality regression, and a download must produce the file the user believes they are saving.

Those three are not separate code paths in the Client, which is why this had to be stated: the gallery's download button and its lightbox both reused the tile's own resolved URL. Both now resolve `original` themselves. A lightbox opens on the version the tile already holds and replaces it when the stored read lands, so opening is immediate and what ends up on screen is the picture rather than its thumbnail.

### What the cache now owns

`HistoricalImageCache` keys on session, version, and attachment. It runs at most `maxConcurrentImageReads` durable reads at once and queues the rest, handing a freed slot directly to the next waiter. Retained `original` bytes past `originalImageBudgetBytes` are released in least-recently-used order, never including the version just read; `display` versions are never evicted, being small and the ones on screen. Both budgets are `ui-conversation` config fields.

`useNearViewport` (`ui-primitives`) defers a tile's read until it comes within one screen of the viewport, and only ever answers yes once, so scrolling back is instant and nothing flickers. A runtime without `IntersectionObserver` answers yes from the first render, which restores eager loading rather than leaving tiles empty.

`base64ToBytes` (`dsh-util-crypto`) decodes into a preallocated buffer in one loop, and the cache hands that buffer to `Blob` directly instead of copying it again.

## Alternatives considered

- **Serve attachment bytes over an HTTP route** instead of the RPC, for native lazy loading, ETags, and streaming decode. Rejected for now: `dsh-host-webserver` states that Electron uses `file://` plus IPC and never mounts it, so this is a second delivery path and a second trust fence to maintain, for a remainder that is small once a tile costs a couple hundred kilobytes.
- **Derive the display version when an image is committed.** Rejected: `readImageRequest` is already a read-through cache, so deriving lazily costs nothing extra on the second read, adds no latency to generation, and needs no migration for images already stored.
- **Give the display version its own total-pixel budget**, matching the model-request path. Rejected for the long-strip reason above.
- **Refcount cache entries** so an evicted `original` could never be revoked while something displayed it. Rejected as more machinery than the exposure justifies: the lightbox holds only the frame it is showing and re-resolves on every move, and eviction never touches the most recently read version.

## Consequences

What crosses the wire and what the browser decodes for a transcript full of pictures drops by roughly two orders of magnitude per tile, and off-screen tiles cost nothing at all until they are approached.

The Host's work per display read is unchanged. `readRequestImageFile` reads the stored bytes and probes them even when the derived version is already on disk, because deciding whether the cached file is still valid needs the source's alpha channel and `ImageAttachmentRef` does not carry it. A display read is therefore cheaper for the browser and the network but not for the Host; making it cheaper there too means recording the derived version's own metadata beside it, which this change does not do.

A viewer that scrolls through more than `originalImageBudgetBytes` of full-resolution images inside one lightbox session can send an earlier frame's URL to a released blob. It re-resolves on the next move, so the cost is one broken frame, not a stuck one.

`session.attachment` now requires `variant` and answers with an extra `mediaType`; every caller in this repository moved with it, and there is no defaulted spelling.
