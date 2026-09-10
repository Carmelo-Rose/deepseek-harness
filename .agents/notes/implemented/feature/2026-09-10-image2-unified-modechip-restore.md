# Agent Note: Image2 — restore unified ModeChip in the tool row

Status: implemented

English | [中文](2026-09-10-image2-unified-modechip-restore.zh.md)

## Problem

「还原 chip」 meant the original focused Image2 ModeChip: one long blue pill in the composer tool row (`conversation.input.left`) with 生成图片 · model · 标准 · ratio · 张数 · ×. A later misread kept Cut 4's independent `data-image2-params-toolbar` above the textarea and only removed a lone identity+× pill from the tool row — leaving an empty tool row and a split params strip that is not the target.

## Decision

Restore the pre–Cut-4 unified ModeChip and stop mounting the separate params toolbar:

- **Focused chip:** `Image2Chip` again renders template / model / quality / aspect / count / `ModeChip.Exit` on one focused ModeChip in `conversation.input.left`, beside 「工作区内修改」.
- **No params toolbar:** delete `Image2ParamsToolbar`; `Image2Dock` returns to template track + history + subject panel only, and collapses with `data-collapsed` when the track is gone.
- **Keep:** mode-aware `toolPlaceholder` (「描述下一张图…」), raised selection-dock clearance (`bottom: 176px`), and Cut 5 tile overlay chrome.
- **Consolidates** the mistaken tool-row chip restore note (deleted in this change): that note kept the toolbar and emptied the tool row; this restore is the correct reading of 「还原 chip」.

## Alternatives considered

- **Keep Cut 4 toolbar and only drop the identity+× pill:** rejected — that is the misread; the target screenshot is the unified tool-row pill, not a strip above the input.
- **Keep toolbar and also put full params on the tool-row chip:** rejected — duplicates chrome; the product wants one ModeChip.
- **Drop mode-aware placeholder while restoring the chip:** unnecessary — placeholder is harmless and still matches generate mode.

## Consequences

Partially supersedes [composer param toolbar separation](2026-09-10-image2-composer-param-toolbar-separation.md): the independent params toolbar is gone; `toolPlaceholder` and selection-dock clearance remain. Rebuild `ui-image2` with `pnpm bundle` before cloud preview. Component specs assert the focused tool-row ModeChip owns all params + exit and that no `生成参数` toolbar exists.
