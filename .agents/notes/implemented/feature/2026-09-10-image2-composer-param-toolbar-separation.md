# Agent Note: Image2 bottom bar — param toolbar vs chat input

Status: implemented

English | [中文](2026-09-10-image2-composer-param-toolbar-separation.zh.md)

## Problem

On the Image2 workbench, Critiquito locked that the page bottom bar must separate typing from generate parameters. Model / aspect / count / style chips sitting in the same composer tool row as the draft made chat input and image-gen read as one muddy control, and the shared 「发消息或做任务…」 placeholder did not match generate mode. The feed-wide 「已选 N」 selection dock also needed clear air above a taller bottom chrome.

## Decision

- **Parameter toolbar on the input dock.** While Image2 holds tool focus, template / model / quality / aspect / count render in `Image2ParamsToolbar` inside `conversation.input.dock` above the composer card (`data-image2-params-toolbar`). Tool-row chrome while focused is owned by [tool-row chip restore](2026-09-10-image2-tool-row-chip-restore.md) (no lone identity+× pill; exit rides the toolbar ModeChip).
- **Mode-owned placeholder.** `ctx.conversation.toolPlaceholder` is a per-session registry parallel to `toolFocus`. Image2 publishes 「描述下一张图…」 while focused; InputBar prefers that string after steer/plan, otherwise keeps 「发消息或做任务…」.
- **Selection dock clearance.** Raise the fixed 「已选 N」 bar (`bottom: 176px`, `220px` when the params toolbar is present) so it does not merge into the bottom chrome. Favorites / compare stay out of scope.

## Alternatives considered

- **Keep params on the focused ModeChip in the tool row:** rejected — Critiquito required them not to read as one control with the placeholder.
- **Hardcode Image2 strings inside InputBar:** rejected — the composer must not import feature plugins; the placeholder registry mirrors `toolFocus`.
- **Session projection for generate mode:** deferred — tool focus already defines generate mode for this surface; a projection would duplicate it.

## Consequences

`ui-image2` and `ui-conversation` both change. Rebuild both packages' `lib/` with `pnpm bundle` before cloud preview. Component specs cover the dock toolbar, compact chip, and placeholder precedence. Extends [results-feed selection and compact actions](2026-09-09-image2-results-feed-selection-and-compact-actions.md) (composer chip separation was out of that cut).
