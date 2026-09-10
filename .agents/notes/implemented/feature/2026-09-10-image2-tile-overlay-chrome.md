# Agent Note: Image2 tile overlay chrome (no under-tile action bar)

Status: implemented

English | [中文](2026-09-10-image2-tile-overlay-chrome.zh.md)

## Problem

After the compact-actions cut, every committed Image2 result still carried a permanent white under-tile bar with 「继续创作」 and 「⋯」, so a settled feed read as a wall of buttons rather than a gallery of images. Critiquito and the product owner locked that idle tiles must show the image first, with actions overlaid only when the reader engages the tile — without regressing lightbox, the global selection dock, or the page bottom bar.

## Decision

In `packages/client/ui-image2` (`ImageGallery` / `GenerateImageRow.module.css`):

- **Idle = image only (plus a corner ⋯ hit target).** Remove the padded under-tile footer. The primary CTA lives in `data-image2-tile-chrome` (hover/focus overlay). 「⋯」 lives in always-on `data-image2-tile-overflow` so idle and touch taps are not swallowed by the chrome's `pointer-events: none` / `opacity: 0` (the shared `Menu` also wraps the anchor in a span inside that ancestor).
- **Desktop (fine pointer).** On tile `:hover` / `:focus-within` (and while the menu or 「图片信息」 is open), overlay 「继续创作」 (job Node) or 「下载」 (toolview) along the **bottom edge of the image** beside the corner 「⋯」.
- **Touch (coarse pointer).** Hide the primary chrome; 「继续创作」 / 「图片信息」 / 「下载」 (and 「查看原图」) live in the always-tappable corner 「⋯」 menu — no hover dependency and no long-press.
- **Selection checkbox.** Hover/focus reveals it; once any feed tile is selected (`data-selecting`), every checkbox stays visible. Coarse pointers keep a faint always-visible checkbox.
- **Dimensions.** Unchanged contract: show on hover/focus or via 「图片信息」 (`data-info`), now overlaid on the image rather than in a caption row.

## Alternatives considered

- **Keep the permanent under-tile white bar:** rejected — Critiquito locked idle chrome as image-first.
- **Hover-only actions with no touch path:** rejected earlier in [compact actions](2026-09-09-image2-results-feed-selection-and-compact-actions.md); this cut keeps the corner 「⋯」 menu for coarse pointers.
- **Long-press for continue on touch:** rejected — product required no long-press; menu entries are enough.
- **Always-visible corner continue + ⋯ on desktop:** rejected — would recreate a button wall at idle.

## Consequences

Partial supersession of the “always-visible primary CTA below each image” presentation in [results-feed selection and compact actions](2026-09-09-image2-results-feed-selection-and-compact-actions.md); verb ownership (continue vs download primary) and the overflow Menu primitive remain. Lightbox, global selection dock, and bottom-bar separation are out of scope. Rebuild `ui-image2` `lib/` with `pnpm bundle` before cloud preview.
