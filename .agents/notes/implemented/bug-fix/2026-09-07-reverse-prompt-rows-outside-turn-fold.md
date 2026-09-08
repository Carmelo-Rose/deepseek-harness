# Agent Note: Reverse-prompt tool rows stay outside the Turn fold

Status: implemented

English | [中文](2026-09-07-reverse-prompt-rows-outside-turn-fold.zh.md)

## Problem

`cad7b48881` ([reusable image-to-prompt output](../feature/2026-09-06-image-to-prompt-reusable-output.md)) pins the `image_to_prompt` result action bar — the prompt copy button and the `用它生图` Image2 handoff — under the tool row, "shown whenever the call succeeded — no expand needed." But that row is a `tool-call` Chat Node seat, and Turn Process Folding ([folding decision](../../archived/feature/2026-08-14-web-turn-process-folding.md)) collapses every process-member seat (`content-visibility: hidden`, height 0) whenever the "N 次工具调用" disclosure is closed — the default for a settled Turn. So the pinned bar was reachable only by expanding the disclosure, and the folded seat's zero height let the bar overlap the following answer's sticky code-block copy banner. `video_to_prompt` carries the same pinned bar and the same bug.

## Decision

`image_to_prompt` and `video_to_prompt` `tool-call` rows are process-independent, like the System prompt and turn-tail rows. A new `isTurnProcessIndependent(node)` in `contract/turn-process.ts` returns true for the always-independent kinds (`TURN_PROCESS_INDEPENDENT_KINDS`) and for a `tool-call` whose wire name is in `PROCESS_INDEPENDENT_TOOL_NAMES` (`image_to_prompt`, `video_to_prompt`). It replaces the bare `TURN_PROCESS_INDEPENDENT_KINDS.has(node.kind)` check at all four Chat-Node call sites — `ChatNodeSeat` membership, `turn-process-presentation` external-process detection, and the two `chat-snapshot-builder` ordering sites — so the row never becomes a fold member, never sets `hasExternalProcess`, and orders by its own anchor. `updateProcessState` also skips these names when incrementing `toolCallCount`, so the disclosure summary does not count a row it never hides. The row and its pinned bar render in the flow whether the disclosure is open, closed, or absent; the row's real height keeps the following answer from overlapping it.

## Alternatives considered

- **Promote the action bar to a message-level footer under the answer bubble.** Rejected for now as more wiring — a new `ui-chat` message-footer slot plus cross-package `ui-image2` wiring — for the result the seat exemption already delivers, and it drops the tool result as the canonical prompt anchor that [image-to-prompt output copy](../feature/2026-08-21-image-to-prompt-output-copy.md) settled on. Kept as the fallback if the actions ever need to sit on the answer rather than above it.
- **Bubble hidden members' pinned actions up beside the disclosure summary.** Rejected as the most invasive: it adds a "surviving actions of folded members" channel to the fold mechanism and would need `docs/architecture.md`. Overkill for two known tools.
- **Patch only `ChatNodeSeat` membership, leave the other three sites.** Rejected: the row would be independent for folding but still counted and still able to pull the disclosure control's anchor — the asymmetry the single `TURN_PROCESS_INDEPENDENT_KINDS` set exists to avoid.
- **Give the pinned bar `position: relative; z-index: 7` so it paints over the code banner.** Rejected: it fixes paint order but not the zero-height overlap, and leaves the button inside a folded, find-in-page-hidden seat — still invisible until expand.

## Consequences

A settled `image_to_prompt` / `video_to_prompt` Turn shows its result row and pinned actions with no expand. A lone reverse-prompt call renders no disclosure at all (`hasExternalProcess` stays false and the empty control seat collapses via `.flowItem:empty`); a Turn that also folds Context injection or other steps still shows the disclosure but no longer counts the reverse-prompt call in its summary, so a Context-only fold reads `Thought for a while`. The `TURN_PROCESS_INDEPENDENT_KINDS` set stays kind-only; `isTurnProcessIndependent` is the single place a tool name widens it, mirroring `isSubagentDelegationTool`. `chat-view.client.spec.tsx` covers a folded Turn with an `image_to_prompt` call: its seat is not a `data-turn-process-member`, stays visible while the disclosure is closed, and adds no tool-call count.
