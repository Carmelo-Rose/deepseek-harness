---
kind: upgrade-guide
description: "Reverse-prompt tools finish successful turns directly, and model recovery has a finite elapsed budget."
---

# Reverse-prompt completion and retry duration

English | [中文](guide.zh.md)

## Change

Successful `image_to_prompt` and `video_to_prompt` calls conclude the current turn after recording the tool result. They no longer request an assistant message to repeat or summarize that result. The Web client shows the result directly with copy controls, including unstructured video answers.

Provider `retryPolicy` settings default to a 120000 ms recovery budget, beginning with the first scheduled retry. The budget includes backoff and active retry requests. The original request remains subject to the adapter's configured timeout. Exhausting the recovery budget ends the turn with the triggering failure; user cancellation remains distinct.

## Migration

1. Update SDK consumers that wait for a final `assistant/message` after these tools to read the successful `tool/result` and the completed `turn/end` instead. Existing persisted results remain readable.
2. Set `retryPolicy.maxElapsedMs` on a provider configuration if its recovery window must differ from 120000 ms. For `llm-pi-ai`, set it inside the relevant `config.providers.<provider>.retryPolicy` mapping.
3. Verify that each successful reverse-prompt call displays its complete result and ends without another model request, and that rate-limited recovery stops within its configured budget.
