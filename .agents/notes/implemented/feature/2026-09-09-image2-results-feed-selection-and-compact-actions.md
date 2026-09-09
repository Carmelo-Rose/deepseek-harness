# Agent Note: Image2 results-feed selection and compact actions

Status: implemented

English | [中文](2026-09-09-image2-results-feed-selection-and-compact-actions.zh.md)

## Problem

The Image2 results feed repeated three equal tile actions (open / continue / download) under every committed image, titled each job card with a generic 「组图」 label that read like a nested album subpage, and offered no multi-select path for download or continue-create. Critiquito and the product owner locked those three UX fixes for the desktop workbench results feed (not product-pipeline).

## Decision

In `packages/client/ui-image2`:

- **One primary tile CTA.** When continue-create is available (job Node), that verb is the only loud action; open and download move into an ellipsis `Menu`. The toolview has no iterate path, so download stays primary and open stays in the menu (non-long-form tiles still open from the image click). Overflow uses the shared `Menu` primitive rather than hover-only chrome, so touch still reaches every action.
- **Batch title from the prompt.** `Image2JobNode` and `GenerateImageRow` put the prompt's first line in the card title (truncated) and keep status on the right. There is no per-batch album back link; history/album entry remains the global composer history control. Multiline prompts keep a disclosure for the full text.
- **Selectable tiles and selection bar.** Committed tiles expose a checkbox. A non-empty selection shows 「下载已选」 and, on the job Node, 「用已选继续创作」, both wired through the existing download helper and `attachImages` / `useAsReference(images[])` inject face.

## Alternatives considered

- **Keep three persistent labeled buttons (the prior gallery note):** rejected — the product lock preferred one primary CTA and overflow for the rest; touch still works through the click Menu.
- **Hover-only secondary actions:** rejected — fails coarse pointers; the ellipsis Menu is the equivalent that stays reachable.
- **Download as the only loud primary on the job Node:** rejected — Image2 copy already treats continue-create (`gallery.continue` / `gallery.useAsReference*`) as the iterate path; download stays available in overflow and in the selection bar.
- **Per-batch 「← 相册」 or keeping 「组图」 as the title:** rejected — album/history stays global; the batch title is the prompt summary.

## Consequences

`useAsReference` now takes `readonly ImageAttachmentRef[]` so one gesture can stage several references. Component specs cover the collapsed actions, prompt batch title, and selection bar. Favorites, A/B compare, composer chip separation, and broader prompt redesign stay out of this change.
