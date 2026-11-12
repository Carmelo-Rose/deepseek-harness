# Agent Note: Image2 scarf edge-finish master sets

Status: implemented

English | [中文](2026-10-04-image2-scarf-edge-masters.zh.md)

## Problem

All four `tpl-scarf-fold` masters show fringe, and the prompt told the model that master 1 decides the fringe layout. A fringe-free product, such as a blanket-stitched jacquard scarf, therefore came back with fringe on every pose. The model treats master 1 as the shape to keep, so a sentence asking it to drop a detail the master clearly shows does not remove the detail reliably.

## Decision

The card now carries two master sets with identical poses and slot order: the original fringed set, and a fringe-free set with hemmed ends (`scarf-fold-pose-plain*.ts`). The fringe-free set was made by asking Image2 to edit each fringed master: remove the fringe, hem the ends where it began, and keep everything else unchanged. `Image2Template.edgeMasters` lists both sets. `baseImages` stays the fringed set, so other code that reads it keeps working unchanged.

The chip shows a **围巾边缘** menu only for a card with `edgeMasters`. It offers 有流苏 (the default) and 无流苏, and stores the choice as `edgeMode` (persist key `dsh.image2.mode.v8`). Send passes both sets plus the choice to the composer, which sends the chosen set. That set then goes through the existing `slotMasterCount` path, so re-rolls and slot retries replay the recorded masters. The Host is unchanged: picking the set is purely a composer decision.

The prompt is now edge-neutral. Master 1 fixes the hem's end position. The product photo decides the edge construction: if the product has fringe, render fringe of its length and twist there; if not, finish the edge as the product does and add no fringe.

## Alternatives considered

**Prompt-only fix.** The cheapest option, but the fringed master still dominates the model's output.

**A second template card.** The user rejected another card; one card with a choice keeps the workflow in one place.

**Auto detection from the product photo.** This shipped first as a default 自动识别 mode: a Host `detectEdge` Remote asked an Ark vision model about the first product photo and fell back to the fringed set on any non-answer. The fallback was silent, so a broken detection looked exactly like a fringed product. On the product-pipeline deployment the Ark key only works on the agent-plan endpoint, so every call returned HTTP 401 and fringe-free products still came back fringed. Pointing it at the plan endpoint would have fixed that deployment, but the user preferred an explicit choice over a hidden extra vendor call, so the mode and the Remote were removed.

**Auto-only with no manual override.** A wrong detection would have no recovery except changing the photo.

## Consequences

The reader must pick the finish for each product; the default fringed set reproduces the template's output from before this change. Sending adds no vision round trip. The plain masters are visual guidance like the fringed ones: generated hems still need review.
