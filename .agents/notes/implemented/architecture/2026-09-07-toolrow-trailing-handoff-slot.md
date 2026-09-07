# Agent Note: Tool row trailing-handoff slot

Status: implemented

English | [中文](2026-09-07-toolrow-trailing-handoff-slot.zh.md)

## Problem

The reverse-prompt tool row's product is a reusable prompt whose next step is the handoff ("用它生图" / "用它生视频"), and that step must stay reachable while the turn reads as `N 次工具调用` and the row body stays collapsed. The first form pinned a separate action strip below the row, which read as an optically floating sub-bar with weak attribution to the header.

## Decision

`ToolRow` exposes an optional `trailing` slot: tool-owned actions rendered on the row's header line, right-aligned on the title/summary axis and always reachable without expanding the row. The trailing wrapper stops clicks and Enter/Space keydown from bubbling to the disclosure, so an in-row control never toggles the fold; a row that carries trailing content grows to its controls (`data-has-trailing` → `height: auto; min-height: 24px`) instead of clipping them inside the shared fixed-height line. The `image_to_prompt` view places the reverse-prompt handoff (`tool.call.imagePrompt.actions`) there on success and keeps no copy button of its own — copying the prompt is the answer code block's job.

## Alternatives considered

- **Keep a pinned below-row action strip** — the originally shipped form; its left-indented strip under the row lacked visual attribution to the header, so the handoff moved into the header's trailing edge.
- **Carry a row-side copy button alongside the handoff** — redundant with the answer code block's own copy; a single copy affordance (the code block) won.

## Consequences

- The reverse-prompt CTA is reachable from the row header whether the turn is folded or the row body collapsed.
- Tool views that own an in-header action now use one `trailing` prop instead of a bespoke under-row strip.
- Copying the reverse prompt requires the answer code block; if a model answer omits it, the row itself offers no copy.