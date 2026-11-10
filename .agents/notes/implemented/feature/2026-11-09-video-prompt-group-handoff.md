# Agent Note: Segmented handoff from the video reverse-prompt card

Status: implemented

English | [中文](2026-11-09-video-prompt-group-handoff.zh.md)

## Problem

The reverse-prompt card's handoff staged text and nothing else. `VideoUsePrompt` called `inputActions.setDraft(prompt)` and `activate()`, so the video composer kept whatever orientation, resolution, and duration it already had — `landscape`, `768p`, five seconds, the store's init values. A thirty-second vertical commerce clip therefore arrived in the composer as a five-second landscape draft, and the producer had to notice and correct both by hand before spending anything.

The prompt it staged made that worse. The card handed over the whole video's reusable prompt: one natural-language paragraph describing a multi-shot edit, staged into a control that submits one generation of at most fifteen seconds. Whatever the composer's duration said, the prompt described something that duration could not produce.

The host had already started deriving generation-sized segments from the shot table's durations, and already reported the source orientation, but neither value crossed into the client: `tool.call.videoPrompt.actions` carried one string.

## Decision

Widen the slot's owner currency and let the composer restore from it.

**The slot carries two optional fields beside the prompt.** `VideoPromptActionsOwnerProps` gains `aspectRatio` and `durationSeconds`, both optional. Optional is the degradation contract: an answer that predates them, or whose spec block drifted, simply omits them, and the composer keeps its own values exactly as before. The owner is the `video_to_prompt` toolview in `ui-tool` and the filler is `ui-generate-video`, two feature plugins that may not import each other's values, so the widening had to happen on the slot's declared owner type, which the filler already consumes type-only through `PropsRuntime`.

**The handoff renders in two places carrying different currency.** The summary module hands over the whole video's reusable prompt plus the orientation, and deliberately no duration. The groups module renders one handoff per segment, each carrying the orientation and that segment's duration. Both render the same slot; only the owner props differ.

**Restoring clears the previous draft.** A segment handoff calls the store's existing `restore` action rather than setting fields one at a time, so it also resets the template, the reference-image toggle, and the audio URLs. Those belong to whatever generation the composer last held, not to this segment, and `restore` already meant exactly that for the video row's "edit again" entry.

**A segment handoff resets resolution to the default.** `restore` requires a resolution, and the segment's duration can be up to fifteen seconds while 1080p caps at ten. Restoring at `DEFAULT_RESOLUTION` keeps the segment's timing, which is the point of segmenting; keeping a user's earlier 1080p choice would have forced clamping the duration and quietly shortening the segment. `DEFAULT_RESOLUTION` is now the single source for both the store's init and this handoff.

**The groups module has no copy action.** `VideoPromptModule`'s copy became optional. A segment's value is the button that stages it, and the assembled prompt is rendered in full beside that button, so a verbatim block to copy would be a fourth way to read the same text.

**The transcript became its own module.** The host now closes the summary block before the appended sections, so the summary module's copy button no longer carries the transcript. A field the producer's main action is "copy it and rewrite it" cannot live where no copy action reaches it, so `口播文案` is a module with its own copy, rendered only when the answer carried it.

**The feasibility verdict stayed a labeled field.** It is read once to decide which shots to spend on, not lifted into another document, so it joins the summary module's labeled fields beside 画面风格 / 音频风格 / 人物与场景 / 可复用提示词.

## Alternatives considered

- **Encode the orientation and duration into the draft text and let `videoDraftOf` recover them.** Rejected. That function exists to recover parameters from a *durable tool-call argument string*, and the composer draft is what the producer reads and edits. Putting a JSON object in it would make the draft unreadable to the person the handoff serves.
- **Set orientation and duration through separate store actions instead of `restore`.** Rejected. `setDuration` does not clamp against the current resolution — only `setResolution` clamps, in the other direction — so a fifteen-second segment staged into a composer already at 1080p would produce a combination the generator rejects at submit time. `restore` sets all three at once and cannot reach that state.
- **Give the whole-video handoff a duration too, clamped to fifteen seconds.** Rejected. That is the failure this note exists to remove, wearing a plausible number. A clamped whole-video prompt still describes a multi-shot edit; the composer would claim a length the prompt cannot fill.
- **Keep the transcript as a labeled field inside the summary module.** Rejected once the host closed the summary block before the appended sections: the module's copy button would no longer reach it, and a transcript the producer cannot copy in one action loses most of its value.
- **Render the segment prompt collapsed behind a disclosure.** Rejected. The producer has to read what a button is about to stage before clicking it, and the module body already scrolls within its own max-height, which is what keeps a five-segment plan from pushing the conversation down.
- **Add a fourth `view`-style selector to the card for choosing which segment to stage.** Rejected. Every segment is already on screen with its own button; a selector would add a step between reading the plan and staging one part of it.

## Consequences

A producer who reverse-engineers a vertical clip and clicks a segment's handoff now lands in the composer with the right orientation and the right length already set, and a prompt that describes exactly what one generation can produce. The whole-video handoff still exists for pasting elsewhere, and still refuses to claim a duration.

The card grew from two pinned modules to as many as four. Each renders only when the answer carried it, so an older session or a drifted answer shows exactly what it showed before, and the module body's own max-height and scroll is still what keeps a long answer from burying the conversation.

The slot's owner type is now the contract between two feature plugins that cannot import each other, so a future field on it needs the same care: optional, JSON-compatible, and with its absence meaning "keep what you have" rather than "assume a default".

`ui-generate-video`'s registration into `tool.call.videoPrompt.actions` now declares the store, which the registration beside it already did. The component still receives everything through its derived props shares and never reaches a context.

## Verification

`video-prompt-row.client.spec.tsx` pins the owner props handed to the slot in render order — the summary's prompt with an orientation and no duration, then one entry per segment with both — and pins the same three calls when the answer reported no orientation, where every entry omits it. It covers the transcript module's copy action, the feasibility field, the absence of all three new modules on an answer that carried none, a segment whose duration exceeds the generator's ceiling, group entries that are not usable rows, and a `groups` field that is not an array.

`composer.client.spec.tsx` drives `VideoUsePrompt` through all three branches: no orientation leaves the store alone, an orientation alone calls `setAspectRatio`, and an orientation with a duration calls `restore` — asserted from a store already at 1080p, so the reset to the default resolution and the twelve-second duration are both observed. Neither path submits.
