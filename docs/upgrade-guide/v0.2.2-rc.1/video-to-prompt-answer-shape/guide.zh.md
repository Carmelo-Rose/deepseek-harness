---
kind: upgrade-guide
description: "`video_to_prompt` 默认只输出中文，且包入口不再导出 `VIDEO_OMNI_PROMPT`；`bilingual` 恢复英文半区，`instruction` 取代该常量。"
---

# `video_to_prompt` 默认只输出中文，`VIDEO_OMNI_PROMPT` 已移除

[English](guide.md) | 中文

## 变更

两个面会断。

Web 结果卡片的用户看到的是纯中文答复。该工具从前在 `[CN]` 与 `[EN]` 标记下把每一节输出两遍，现在只输出中文各节。答复还追加了四节——`口播文案`、`复刻可行性`、`逐镜头生成提示词`，以及末尾一个 info-string 为 `video-spec` 的代码块——持久化的 `tool/result.meta` 也在既有字段之外新增了 `script`、`feasibility`、`aspect` 与 `groups`。

`@deepseek-ai/dsh-tool-video-to-prompt` 入口的消费方会失去三个签名。`VIDEO_OMNI_PROMPT` 不再导出：被钉住的措辞现在由 `instruction()` 从 `src/prompt.ts` 的内部组成部分组装。`instruction(focus)` 多了第二个 options 参数，`VideoPromptAnalysisService.analyze(videoUrl, focus, signal)` 原本收裸 focus 字符串的位置改收 options 对象。

## 迁移

1. 要拿回英文半区，传新的 `bilingual` 工具参数。模型从对话里读出这个诉求，所以在任务里要求英文提示词就够了；直接调用方则设 `bilingual: true`。
2. 把对 `VIDEO_OMNI_PROMPT` 的 import 换成 `instruction()`，它返回组装后的 system 指令：

   ```ts
   // before
   import { VIDEO_OMNI_PROMPT } from '@deepseek-ai/dsh-tool-video-to-prompt'
   // after
   import { instruction } from '@deepseek-ai/dsh-tool-video-to-prompt'
   const system = instruction(focus, { view, bilingual })
   ```

3. 把 `analyze` 的调用点改成 options 对象：

   ```ts
   // before
   await service.analyze(videoUrl, focus, signal)
   // after
   await service.analyze(videoUrl, { focus, view, bilingual }, signal)
   ```

4. 读取持久化 `tool/result.meta` 的一方无需改动：新增字段在窄化时都是可选的，本次发布之前录制的 session 本来就不带它们。

跑 `pnpm exec vitest run packages/media/tool-video-to-prompt`，再用 `DSH_SNAPSHOT=replay pnpm exec vitest run --config vitest.snapshot.config.ts snapshots/session/headless.snapshot.ts -t "video-to-prompt"` 回放该场景，以此确认迁移成功。指令、解析出的 meta 与录制的 session 三者一致时，两条命令都通过。
