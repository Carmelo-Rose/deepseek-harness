# Agent Note: Product preview renditions stay on the Host

Status: implemented

English | [中文](2026-12-04-product-preview-renditions.zh.md)

## Problem

Opening a product directory, the detail templates, or the complete set repeats the same preview work. The product list and the shared template grid mount every row and card. Thumbnails and template previews are encoded from the original file on every request, and the responses forbid the browser to keep them. The lightbox then asks for the original pixels and starts every strip thumbnail at once.

## Decision

The product list and the template grid still mount every row and card. Template card images use the same scroll-root observation as product thumbnails: a card requests its preview only when it is near the template pane and serves the current range. A folded shelf and a closed Beta section mount no cards. `loading="lazy"` is set on those images as well.

Encoded 240-pixel thumbnails and 1600-pixel display renditions are stored on the `ProductPipeline` instance, in memory and under the operating-system temporary directory. Original listings include `versions`, each `mtimeMs-size`. A response whose `v` matches that version uses `private, max-age=31536000, immutable`. Listings and unversioned original responses stay `private, no-store`. Template preview URLs already carry the file digest, so a successful template response uses the same private cache policy.

The lightbox main image asks for `w=1600`. A file at most 128KiB whose sides already fit that edge is returned unchanged. The strip keeps every button mounted and sets an image URL only when that frame nears the strip.

## Alternatives considered

**Virtualize the product list and the template grid.** A React 18 mount of 2000 product rows took 29.2ms, and 240 template cards took 4.5ms, inside a panel with the same backdrop filter as the product dialog. A plain-DOM window that rebuilt its rows on each scroll step took 18.6ms for 800 rows, while leaving all 800 mounted scrolled in 0.2ms. The measured stall was not the mount. Windowing stays out.

**Lazy-load template images and leave every request uncached.** That stops the template fan-out before the operator scrolls. Scrolling a thumbnail away and back still encoded it again: 10 viewport thumbnails took 35.5ms, then 39.5ms, and 50 template thumbnails took 197.8ms, then 190.4ms.

**Allow the browser to cache versioned URLs and do not store renditions on the Host.** A later miss, or another operator, encodes the file again. A memory hit for those 10 thumbnails was 0.4ms and a disk hit was 1.1ms in the prototype, which skipped the handler's file read. Both stores shipped.

**Serve a 2560-pixel display tier.** For `miniso-outdoor-knit-hat-v1/preview.jpg` the 1600 tier took 187.1ms and 213,166 bytes; the 2560 tier took 370.9ms and 372,954 bytes. The lightbox image CSS stops at 1600 pixels.

**Add an image service, infinite loading, or a blur placeholder.** The cache hit is the wait that remains after the first encode. Those additions stay out until a larger catalog or the remaining wait says otherwise. `content-visibility: auto` left every node mounted, so it is not a substitute for skipping the image request.

## Consequences

The first view of a large original still encodes once. A scroll back and a later request reuse that rendition when the version matches. Lists still mount every row, so a catalog far beyond the measured 2000 rows can still spend a frame on the mount. Two Hosts do not share the cache. A replacement that keeps the same size and mtime can reuse the previous rendition until the file's mtime or size changes.

On this machine, Node 24.19.0, the shipped handler encoded 10 copied fixture thumbnails in 33.4ms and returned the stored renditions in 2.3ms. The p90 scarf original's 1600-pixel rendition took 173.6ms, then 2.3ms. Fifty template thumbnails took 158.3ms, then 13.6ms. That second template pass still reads and hashes each source before using the stored rendition. These files are repository fixtures copied into a synthetic directory, not a production catalog.
