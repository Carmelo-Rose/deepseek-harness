# Agent Note: Prompt-selected tool features

Status: implemented

English | [中文](2026-10-12-prompt-selected-tool-features.zh.md)

## Problem

A shared media service can support a composer workflow while its model tool is inappropriate for ordinary chat or sourcing. A global registration gives every Agent access; browser focus alone cannot determine which queued request owns that access. Changing focus during asynchronous input encoding can also redirect an earlier request into a paid generation workflow.

## Decision

The [tool registry](../../../../packages/core/tools/README.md) retains feature-tagged Host definitions outside the ordinary catalog. A user message records its `toolFeature`; synchronous inbox claiming selects that feature before prompt assembly. The last claimed user message determines the selection. Continuations retain it, ordinary user input clears it, and the owning turn's end or Agent disposal releases it. Selection belongs to the exact Agent and does not pass to children. Host definitions remain subject to inherited restrictions, and inactive definitions cannot execute through Native or PTC calls.

The composer captures focus identity, direct submission, and the prompt feature before asynchronous encoding. Direct-mode interceptors accept only their captured mode and reject an exited or unavailable mode. Feature metadata travels with the admitted message, including queue edits and steering. An unavailable selected feature fails admission; removing its last permitted definition after admission makes assembly fail instead of silently substituting ordinary tools.

Shared Image2, video-generation, and video-analysis providers remain independent of model visibility. Reverse prompting continues through the Agent loop so existing tool events, cancellation, results, and cards retain their owners. [Declarative presets](../../archived/architecture/2026-09-18-declarative-agent-presets.md) still own plugin revisions; [Host-plane ownership](2026-08-10-host-plane-ownership-after-presets.md) still owns shared providers and projections.

## Alternatives considered

**Keep global media tools and ask the model to avoid them.** Instructions do not remove schemas or prevent executor access. Unrelated requests would retain both the schema cost and the paid capability.

**Read current browser focus when a queued request executes.** Focus changes independently of admitted input and does not survive recovery as the request's choice. Capturing the submitted choice preserves ownership across asynchronous encoding and queue boundaries.

**Switch the whole Agent preset for each composer mode.** Preset selection locks after a session starts and governs a complete plugin revision. A single analysis request requires a smaller lifetime than the session's composition.

**Give reverse prompting a separate direct-job pipeline.** That requires new durable job events, cancellation and recovery ownership, and card assembly. Existing tool events describe model calls, so direct jobs cannot fabricate them to reuse the cards. Keeping the loop preserves those mechanisms without changing the analysis algorithm.

## Consequences

Feature registration is Host-only; private preset feature catalogs need a separate consumer requirement before expansion. Ordinary profiles and explicit untagged tool registrations retain their existing behavior. Deployments must preserve feature fields when replacing media configs. Prompt feature selection refines available capabilities and does not replace role composition or inherited restrictions.

## Testing

Registry tests cover visibility, executor refusal, inherited filters, child exclusion, turn cleanup, disposal, and PTC. Composer tests place focus changes and interceptor removal behind deterministic encoding barriers. Real Loader tests cover default, media-only, product-only, and combined Web compositions. The recorded [media feature scenario](../../../../snapshots/web/media-tool-isolation/snapshot.yml) exercises ordinary, image, ordinary, video, and ordinary requests through public admission and the real loop, with isolated local inference endpoints.
