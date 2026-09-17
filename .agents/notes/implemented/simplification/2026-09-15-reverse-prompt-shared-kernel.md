# Agent Note: Extract a shared reverse-prompt kernel

Status: implemented

English | [中文](2026-09-15-reverse-prompt-shared-kernel.zh.md)

## Problem

The `image_to_prompt` and `video_to_prompt` tools each carried their own OpenAI-compatible `chat/completions` call: the same response-envelope decoding, the same literal-then-environment credential resolution, the same `AbortError` passthrough, and the same non-2xx / unprocessable / empty-completion classification. Only the endpoint base, model, tool-name error prefix, vendor label, media content part, and optional focus text differ. Two verbatim copies of that handling drift apart on their own, and neither has an owning test at the kernel level.

## Decision

[`@deepseek-ai/dsh-prompt-reverse`](../../../../packages/media/prompt-reverse/README.md) owns the shared call. [`requestReversePrompt`](../../../../packages/media/prompt-reverse/src/index.ts) posts one chat-completions request, decodes the envelope, classifies failures, and rethrows `AbortError` unchanged; `resolveReversePromptApiKey` resolves literal-then-environment credentials before any request; `instructionWithFocus` appends the focus suffix. Each tool passes its own instruction constant, `toolName` error prefix, `vendorLabel`, and a `userContent` factory — the image tool appends a focus text part while the video tool sends only its `video_url` part. Each tool keeps its own `cordis.yml`, `Config`, and tool schema through [`image_to_prompt`](../feature/2026-08-21-image-to-prompt-vision-call.md); only the request and decode path moved into the kernel.

## Alternatives considered

- **Keep the duplication.** Rejected: two copies of the envelope decode and error classification drift independently and stay uncovered at the kernel level.
- **Full capability seam (Service Definition / Service Provider / Consumer under `ctx`).** Rejected: there is one stateless call and two same-tier callers, so a service, registry, and lifecycle would exist for behavior with no diverging observations.
- **Host the kernel in one tool package and import it across.** Rejected: `video_to_prompt` would depend on `image_to_prompt` for shared logic, an inverted edge between sibling tools.

## Consequences

[`prompt-reverse`'s unit tests](../../../../packages/media/prompt-reverse/tests/prompt-reverse.spec.ts) own the decode and failure classification, and the two tools' behavior, loader, and [`tool-image-to-prompt`](../../../../packages/media/tool-image-to-prompt/tests/tool-image-to-prompt.spec.ts) snapshot assertions stay green against the kernel because `toolName` and `vendorLabel` reproduce each tool's historical error wording verbatim. The kernel is a new workspace member in the host tsconfig aggregate and in both tools' project references and peerDependencies. No model-visible text, Session format, or configuration format changes.
