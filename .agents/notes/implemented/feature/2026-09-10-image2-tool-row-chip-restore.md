# Agent Note: Image2 tool-row chip — drop identity+× pill

Status: implemented

English | [中文](2026-09-10-image2-tool-row-chip-restore.zh.md)

## Problem

Cut 4 moved template / model / quality / aspect / count onto `data-image2-params-toolbar` and left `conversation.input.left` as a focused ModeChip with only mode identity 「生成图片」 and × exit. That lone blue sparkle+text+× pill was rejected: nobody asked to change the mode chip that way, and it did not match the pre-Cut-4 focused ModeChip (template target + params + exit).

## Decision

Keep Cut 4 param separation and the generate placeholder. Change only the tool-row chrome:

- **Idle:** outline 「生成图片」 ModeChip on `conversation.input.left` (unchanged entry).
- **Focused:** the left entry returns null. The dock parameter toolbar's ModeChip is the focused chip — template / model / quality / aspect / count **and** `ModeChip.Exit` — so exit sits on the same strip as pre-Cut-4 without a second blue identity pill on the composer tool row.
- **Out of scope:** Cut 5 tile overlay, lightbox, global selection dock, placeholder copy, and moving params back onto the tool row.

## Alternatives considered

- **Roll back Cut 4 and put params on the tool-row chip again:** rejected — Critiquito + Rose locked keeping the independent params toolbar.
- **Keep identity+× on the tool row and also show the toolbar:** rejected — that is the pill users refused.
- **Outline toggle chip on the tool row while focused:** rejected — would invent a new chip style; the focused ModeChip already lives on the toolbar.

## Consequences

Partial supersession of the “left chip stays mode identity + exit only” bullet in [composer param toolbar separation](2026-09-10-image2-composer-param-toolbar-separation.md); toolbar ownership of generate parameters and `toolPlaceholder` remain. Rebuild `ui-image2` with `pnpm bundle` before cloud preview.
