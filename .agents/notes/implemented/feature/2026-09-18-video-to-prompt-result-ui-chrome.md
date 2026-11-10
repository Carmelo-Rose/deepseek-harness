# Agent Note: Video reverse-prompt result chrome (template A)

Status: implemented

English | [中文](2026-09-18-video-to-prompt-result-ui-chrome.zh.md)

## Problem

The two-module `video_to_prompt` card already paints labeled summary fields and a hard six-column shot table, but its chrome still missed the locked 「原 A · 硬表格」 mock: copy controls were icon-only, success feedback vanished at 1000ms, and 可复用提示词 sat in a muted bordered box.

## Decision

Keep the two modules (音画总结 / 逐镜分析), the hard six-column `VideoShotTable` with overflow-x scroll, and the existing clipboard payloads from `presentationMeta`.

- Each module copy control is the shared `Button` `outline`/`sm` with the copy glyph plus the locale label (`videoPrompt.copy.summary` / `videoPrompt.copy.storyboard`; the parser-fallback control uses `copy`). A successful write replaces that label with `copied` for 1500ms.
- The reusable-prompt field is one accent-tinted panel: `color-mix` of `--dsw-alias-state-business-primary` for fill and hairline, an accent-colored label, and the existing `IconSparkle16` as a decorative leading glyph. Ordinary summary fields stay the labeled grid.
- Module header icons are omitted: the shared glyph set has no film-strip or table marks that would read as those two sections without new artwork.

No third module, no English section titles in the zh dictionary, and no host / `presentationMeta` change. Labeled fields, shortened table headers, and hiding the bilingual ToolRow dump remain as in [the labeled-display note](2026-09-17-video-to-prompt-labeled-display.md).

## Alternatives considered

- **Keep icon-only copy with a tooltip.** Rejected: the locked mock shows the locale verbs 「复制总结」/「复制逐镜」 as visible chrome, and those keys already existed.
- **Leave the 1000ms copy-echo used by `useCopyFeedback`.** Rejected: this card's success hold is 1500ms; the shared primitive keeps 1000ms for other surfaces.
- **Leave the reusable prompt in the muted `bg-layer-1` box.** Rejected: the mock's product emphasis is the tinted panel plus accent label; a third module or prompt-first hero was already rejected in the labeled-display note.
- **Add film-strip and table glyphs to ui-primitives for the two headers.** Deferred: optional in the mock, and a one-card pair does not justify new shared artwork when no existing glyph matches.

## Consequences

`@deepseek-ai/dsh-client-ui-tool` changes only the `video_to_prompt` row chrome. Clipboard text, table columns, and the locale keys this note adds are unchanged by it; the row has since grown past two modules and gained more keys under [the segmented handoff](2026-11-09-video-prompt-group-handoff.md). Other copy controls keep the 1000ms primitive. A live `dsh --profile web` review still needs a rebuilt `ui-tool` client bundle.

## Testing

`packages/client/ui-tool/tests/video-prompt-row.client.spec.tsx` covers visible copy labels, the 1500ms echo, and the sparkle on the reusable-prompt label.
