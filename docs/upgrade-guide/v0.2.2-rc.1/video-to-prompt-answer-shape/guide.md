---
kind: upgrade-guide
description: "`video_to_prompt` answers in Chinese only by default and its package entry point drops `VIDEO_OMNI_PROMPT`; `bilingual` restores the English half and `instruction` replaces the constant."
---

# `video_to_prompt` answers in Chinese only; `VIDEO_OMNI_PROMPT` is gone

English | [中文](guide.zh.md)

## Change

Two surfaces break.

A user of the Web result card sees a Chinese-only answer. The tool used to emit every section twice, under `[CN]` and `[EN]` markers; it now emits the Chinese sections alone. The answer also gains four appended sections — `口播文案`, `复刻可行性`, `逐镜头生成提示词`, and a trailing fenced block whose info-string is `video-spec` — and the persisted `tool/result.meta` gains the `script`, `feasibility`, `aspect`, and `groups` fields alongside the existing ones.

A consumer of the `@deepseek-ai/dsh-tool-video-to-prompt` entry point loses three signatures. `VIDEO_OMNI_PROMPT` is no longer exported: the pinned wording is now assembled by `instruction()` from parts that are internal to `src/prompt.ts`. `instruction(focus)` takes a second options argument, and `VideoPromptAnalysisService.analyze(videoUrl, focus, signal)` takes an options object where the bare focus string used to be.

## Migration

1. To get the English half back, pass the new `bilingual` tool argument. The model reads the request from the conversation, so asking for an English prompt in the task is enough; a direct caller sets `bilingual: true`.
2. Replace an import of `VIDEO_OMNI_PROMPT` with `instruction()`, which returns the assembled system instruction:

   ```ts
   // before
   import { VIDEO_OMNI_PROMPT } from '@deepseek-ai/dsh-tool-video-to-prompt'
   // after
   import { instruction } from '@deepseek-ai/dsh-tool-video-to-prompt'
   const system = instruction(focus, { view, bilingual })
   ```

3. Update an `analyze` call site to the options object:

   ```ts
   // before
   await service.analyze(videoUrl, focus, signal)
   // after
   await service.analyze(videoUrl, { focus, view, bilingual }, signal)
   ```

4. A reader of persisted `tool/result.meta` needs no change: the added fields are optional to narrow, and a session recorded before this release simply lacks them.

Confirm the migration by running `pnpm exec vitest run packages/media/tool-video-to-prompt`, then replaying the scenario with `DSH_SNAPSHOT=replay pnpm exec vitest run --config vitest.snapshot.config.ts snapshots/session/headless.snapshot.ts -t "video-to-prompt"`. Both pass when the instruction, the parsed meta, and the recorded session agree.
