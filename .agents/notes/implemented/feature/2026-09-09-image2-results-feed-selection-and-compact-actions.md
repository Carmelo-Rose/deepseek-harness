# Agent Note: Image2 results-feed selection and compact actions

Status: implemented

English | [中文](2026-09-09-image2-results-feed-selection-and-compact-actions.zh.md)

## Problem

The Image2 results feed repeated three equal tile actions (open / continue / download) under every committed image, titled each job card with a generic 「组图」 label that read like a nested album subpage, and offered no multi-select path for download or continue-create. Critiquito and the product owner locked those UX fixes for the desktop workbench results feed (not product-pipeline). Live review then required clearer copy feedback, click-to-open originals, one feed-wide selection dock, and quieter per-tile meta.

## Decision

In `packages/client/ui-image2`:

- **One primary tile CTA (verb ownership).** When continue-create is available (job Node), that verb is the loud action; open, download, and 「图片信息」 live in an ellipsis `Menu`. The toolview has no iterate path, so download is the loud action. Presentation of that CTA is no longer a permanent under-tile bar — see [tile overlay chrome](2026-09-10-image2-tile-overlay-chrome.md). Overflow uses the shared `Menu` primitive so coarse pointers still reach every action via a corner 「⋯」.
- **Click image opens the same lightbox.** A direct click on the tile image (including long-form scroll frames) opens the gallery-owned `ImageLightbox`. 「查看原图」 in the overflow menu remains and shares that lightbox, including prev/next and arrow keys.
- **Batch title from the prompt.** `Image2JobNode` and `GenerateImageRow` put the prompt's first line in the card title (truncated) and keep status on the right. Expand/collapse reveals the full prompt; successful copy switches the copy control to a checkmark for about 1.5s (`data-copied`). There is no per-batch album back link; history/album entry remains the global composer history control.
- **One global selection dock.** Committed tiles expose a checkbox. Selection is registered in a `globalThis`-backed map keyed by job/`selectionScope`, so cross-batch picks and duplicate module evaluations share one portal host (`#image2-selection-dock-host`) with total 「已选 N 张」, opaque background, 「下载已选」, and on the job Node 「用已选继续创作」. Exactly one gallery host claims the portal.
- **Quiet meta.** Per-image 「作品 N」 numbering is removed. Size overlays the image and is `visibility`/`opacity`-hidden until tile hover, `:focus-within`, or 「图片信息」 toggles `data-info` (touch/no-hover fallback).
- **Copy feedback on the control.** Successful copy (clipboard API or textarea fallback) switches the batch copy control to a checkmark for about 1.5s (`data-copied` / `data-image2-copy="done"`).
- **Click thumbnail opens the lightbox.** The image preview is a `data-image2-open="thumbnail"` button that calls the same `openLightbox` path as 「查看原图」.

## Alternatives considered

- **Keep three persistent labeled buttons (the prior gallery note):** rejected — the product lock preferred one primary CTA and overflow for the rest; touch still works through the click Menu.
- **Hover-only secondary actions with no touch path:** rejected — coarse pointers need a reachable Menu; the later [overlay chrome](2026-09-10-image2-tile-overlay-chrome.md) cut keeps a corner 「⋯」 while removing the permanent under-tile bar.
- **Download as the only loud primary on the job Node:** rejected — Image2 copy already treats continue-create (`gallery.continue` / `gallery.useAsReference*`) as the iterate path; download stays available in overflow and in the selection dock.
- **Per-batch 「← 相册」 or keeping 「组图」 as the title:** rejected — album/history stays global; the batch title is the prompt summary.
- **Menu-only open original (no image click):** rejected after live review — readers expect the thumbnail itself to open the same lightbox.
- **One selection bar per batch card:** rejected — cross-batch selection looked duplicated and translucent bars covered bottom chrome; one opaque feed-wide dock owns the total count.
- **Always-visible size / 「作品 N」 labels:** rejected — cluttered the tile; hover/focus plus 「图片信息」 keep size reachable without permanent numbering.

## Consequences

`useAsReference` takes `readonly ImageAttachmentRef[]` so one gesture can stage several references. `gallery-selection.ts` owns ephemeral cross-card selection for the feed. Component specs cover collapsed actions, prompt batch title, copy checkmark, click-to-open lightbox, global dock, and quiet meta. Favorites and A/B compare stay out of this change. Composer chip / placeholder ownership lands in [Image2 bottom bar placeholder and clearance](2026-09-10-image2-composer-param-toolbar-separation.md); the unified tool-row ModeChip is restored in [unified ModeChip restore](2026-09-10-image2-unified-modechip-restore.md). Under-tile permanent action bars are removed in [tile overlay chrome](2026-09-10-image2-tile-overlay-chrome.md).
