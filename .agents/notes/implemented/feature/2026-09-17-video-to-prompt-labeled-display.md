# Agent Note: Video reverse-prompt card labeled display

Status: implemented

English | [中文](2026-09-17-video-to-prompt-labeled-display.zh.md)

## Problem

The `video_to_prompt` Web card kept the two-module layout (音画总结 above 逐镜分析) but painted the summary as one raw Markdown wall — `##` headings, bold labels, and the reusable prompt mashed together — while the shot table used long column titles (`画面内容`, `音频`, `时长(秒)`). Expanding the ToolRow also re-exposed the full bilingual vendor answer, so the same product appeared twice and the English half showed up in the chat stream.

Users asked to keep the two-module structure and the existing copy payloads, make the on-screen labels easier to scan, and stop showing anything else.

## Decision

Keep the pinned two-module card and the verbatim copy texts (`summary` / `storyboard` blocks from `presentationMeta`).

- The summary module paints labeled fields when the Chinese summary parses: 画面风格, 音频风格, 人物与场景, and 可复用提示词 (the last from `reusablePrompt`, with a heading fallback), plus 复刻可行性 from its own meta field. Unparseable summaries still fall back to the prose block.
- Shot-table column locale strings shorten to 画面 / 声音 / 时长(s) (and the English equivalents Visual / Sound / Duration(s)).
- When either product module is present, `ToolRow` receives `output={null}` so the expanded bilingual dump does not appear beside the modules.
- Clipboard actions stay on the same payloads as before. The video handoff slot's payload is [widened since](2026-11-09-video-prompt-group-handoff.md).

Client-only display projection lives in `video-prompt-card-model.ts` (`summaryDisplay`). The host's pinned instruction wording is unchanged here; its [later reshaping](2026-11-09-video-to-prompt-production-template.md) added the meta fields this projection now also narrows.

## Alternatives considered

- **Replace the two modules with tabs or a prompt-first hero.** Rejected after review: the existing up/down pair is the preferred product shape; only labels and extra dumps needed to change.
- **Change copy payloads to match the labeled view (e.g. copy only the reusable prompt).** Rejected: copy must stay the full summary / storyboard blocks already persisted and used downstream.
- **Push structured summary fields into `presentationMeta` on the host.** Deferred: the display projection can derive from the existing summary text plus `reusablePrompt` without a session-format bump; host enrichment stays available if a later consumer needs the fields on the wire.
- **Leave the ToolRow bilingual dump when modules are present.** Rejected: it duplicates the Chinese product and surfaces `[EN]` in the conversation for no user action.

## Consequences

`@deepseek-ai/dsh-client-ui-tool` gains `VideoSummaryBody` and summary-field parsing on the card model. `@deepseek-ai/dsh-client-ui-conversation` gains `videoPrompt.field.*` locale keys and shortened `videoPrompt.col.*` / copy-storyboard labels. Model-visible tool results and copy clipboard contents are unchanged. Expand-to-inspect of the raw bilingual answer is unavailable whenever the modules rendered; the inspect affordance on the row remains for args.

## Required verification

- `packages/client/ui-tool/tests/video-prompt-row.client.spec.tsx` covers labeled painting, shortened headers, unchanged copy payloads, and absence of the bilingual dump when modules are present.
- Rebuild the `ui-tool` and `ui-conversation` client bundles (or the web dist that serves them) before a live `dsh --profile web` review.

## Related

Visible copy labels, the 1500ms success echo, and the accent reusable-prompt panel are in [the template A chrome note](2026-09-18-video-to-prompt-result-ui-chrome.md).
