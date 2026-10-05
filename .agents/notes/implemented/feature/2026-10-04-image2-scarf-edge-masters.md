# Agent Note: Image2 scarf edge-finish master sets

Status: implemented

English | [中文](2026-10-04-image2-scarf-edge-masters.zh.md)

## Problem

All four `tpl-scarf-fold` masters show fringe, and the prompt told the model that master 1 decides the fringe layout. A fringe-free product, such as a blanket-stitched jacquard scarf, therefore came back with fringe on every pose. The model treats master 1 as the shape to keep, so a sentence asking it to drop a detail the master clearly shows does not remove the detail reliably.

## Decision

The card now carries two master sets with identical poses and slot order: the original fringed set, and a fringe-free set with hemmed ends (`scarf-fold-pose-plain*.ts`). The fringe-free set was made by asking Image2 to edit each fringed master: remove the fringe, hem the ends where it began, and keep everything else unchanged. `Image2Template.edgeMasters` lists both sets. `baseImages` stays the fringed set, so other code that reads it keeps working unchanged.

The chip shows a **围巾边缘** menu only for a card with `edgeMasters`. It offers 自动识别 (the default), 有流苏 and 无流苏, and stores the choice as `edgeMode` (persist key `dsh.image2.mode.v7`). Send passes both sets plus the choice to the composer. A fixed choice picks its set directly. In auto mode the composer calls the Host's new `detectEdge` on the first product photo and uses the finish it reports. Any non-answer keeps the fringed set, which is what the template sent before this change: no vision key, a vendor error, an unclear reply, or no product photo. The chosen set then goes through the existing `slotMasterCount` path, so re-rolls and slot retries replay the recorded masters.

`detectEdge` in `image2-mode` is one OpenAI-compatible vision call. It defaults to Ark `doubao-seed-1-6-vision-250815` with `ARK_API_KEY` and is configured through the plugin's new `edgeVision` setting. It always answers `{ edge: 'fringe' | 'plain' | null }` and never returns a vendor failure, so detection can only fall back to the fringed set and can never block a send. The call is a small fetch in `src/edge-detect.ts` rather than an import of `prompt-reverse`, which would add a workspace dependency and need a reinstall.

The prompt is now edge-neutral. Master 1 fixes the hem's end position. The product photo decides the edge construction: if the product has fringe, render fringe of its length and twist there; if not, finish the edge as the product does and add no fringe.

## Alternatives considered

**Prompt-only fix.** The cheapest option, but the fringed master still dominates the model's output.

**A second template card.** The user rejected another card; one card with a choice keeps the workflow in one place.

**Auto-only with no manual override.** A wrong detection would have no recovery except changing the photo.

## Consequences

Auto mode adds one vision round trip, usually a few seconds and capped at 30 s, before the vendor submission. The detection is not shown in the UI; when the output's edge is wrong, the reader switches to 有流苏 or 无流苏 and sends again. The plain masters are visual guidance like the fringed ones: generated hems still need review.
