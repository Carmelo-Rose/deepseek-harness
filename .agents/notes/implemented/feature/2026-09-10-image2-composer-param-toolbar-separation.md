# Agent Note: Image2 bottom bar — mode placeholder and selection clearance

Status: implemented

English | [中文](2026-09-10-image2-composer-param-toolbar-separation.zh.md)

## Problem

On the Image2 workbench, typing and generate mode needed a clearer draft placeholder than the shared 「发消息或做任务…」 copy, and the feed-wide 「已选 N」 selection dock needed clear air above a taller bottom chrome. An earlier cut also tried an independent params toolbar above the composer; that toolbar chrome is reversed in [unified ModeChip restore](2026-09-10-image2-unified-modechip-restore.md).

## Decision

- **Mode-owned placeholder.** `ctx.conversation.toolPlaceholder` is a per-session registry parallel to `toolFocus`. Image2 publishes 「描述下一张图…」 while focused; InputBar prefers that string after steer/plan, otherwise keeps 「发消息或做任务…」.
- **Selection dock clearance.** Raise the fixed 「已选 N」 bar (`bottom: 176px`) so it does not merge into the bottom chrome. Favorites / compare stay out of scope.
- **Generate parameters** live on the focused tool-row ModeChip again — see [unified ModeChip restore](2026-09-10-image2-unified-modechip-restore.md). The independent `Image2ParamsToolbar` / `data-image2-params-toolbar` strip is removed.

## Alternatives considered

- **Hardcode Image2 strings inside InputBar:** rejected — the composer must not import feature plugins; the placeholder registry mirrors `toolFocus`.
- **Session projection for generate mode:** deferred — tool focus already defines generate mode for this surface; a projection would duplicate it.
- **Keep params on a dock toolbar above the input:** superseded — product asked to restore the unified tool-row ModeChip; see [unified ModeChip restore](2026-09-10-image2-unified-modechip-restore.md).

## Consequences

`ui-conversation` still owns `toolPlaceholder`. Selection-dock clearance stays in `ui-image2`. Param chrome ownership moved back to `Image2Chip` per the restore note. Extends [results-feed selection and compact actions](2026-09-09-image2-results-feed-selection-and-compact-actions.md).
