---
kind: upgrade-guide
description: "Video generation uses explicit model selection, canonical ratios, typed materials and a new required Session event."
---

# Multi-model video generation

English | [中文](guide.zh.md)

## Change

Direct video requests select an enabled model and use `input` with explicit reference, frame or video roles instead of top-level `images` and `referenceAudioUrls`. Request ratios use values such as `16:9` and `9:16`; only the GrsAI adapter uses H3's `landscape` and `portrait` spellings. `Config.model` remains the default model, but must identify a supported entry in `enabledModels`.

New direct jobs write required `video/generation-v2` events. Older readers refuse Sessions containing this event; upgrade readers before opening them. Existing `video/generation` records remain readable and are never rewritten. The hat-remake workflow retains its ten-second H3 behavior.

Async video submission now has a separate `submissionTimeoutMs` budget and retries one connection failure known to occur before sending. Direct and tool calls add this budget to `timeoutMs`; the hat-remake workflow retains its whole-call `timeoutMs` budget. Submission no longer follows redirects. Result timeout messages no longer include the vendor task ID.

## Migration

1. Upgrade the Host and Web client together. Keep `apiKeyEnv` and the configured GrsAI endpoints unchanged. Set `enabledModels` to the models allowed in the deployment; the default list is `minimax-h3` and `wan-3.0`.
2. Update direct callers to the generated Remote types. Send a model ID and canonical ratio, and place materials under `input.kind`: `references`, `frames`, or `video-reference`. Video references use a Session-owned file-upload receipt, not a Host path.
3. Update model-tool callers from `portrait`/`landscape` to `9:16`/`16:9`. Wan accepts 3–15 seconds; H3 accepts 1–15 seconds, limited to ten at 1080p. Both default to five seconds.
4. Rebuild the application and generated Remote artifacts. Confirm the model menu lists the enabled models and old results remain downloadable. Inspect a new direct job for its selected model and distinct source/output references. Real provider generation is separately billable; stopping local waiting does not cancel provider work.
5. Review any configured `tool-generate-video.timeoutMs` and set `submissionTimeoutMs` if the default 120 seconds is unsuitable for the deployment. Set `baseUrl` to the final generation endpoint without a redirect. Check `$DSH_HOME/storages/video_generation_diagnostics.jsonl` for the correlated video stages and vendor task ID.
