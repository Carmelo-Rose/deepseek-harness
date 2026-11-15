---
description: "Model-facing recruitment_job, recruitment_match, and recruitment_report tools for structured job rubrics, batch resume matching, and Excel exports."
kind: "package-reference"
---

# @deepseek-ai/dsh-tool-recruitment

English | [中文](README.zh.md)

## Summary

Register three orthogonal model tools over [`ctx.recruitment`](../recruitment/README.md) for HR screening workflows. `recruitment_job` creates, updates, lists, reads, and archives versioned job rubrics; `recruitment_match` evaluates uploaded Session resumes, workspace folders, or saved batches against a job rubric inline or through `ctx.jobs`; `recruitment_report` queries bounded candidate rankings, verbatim evidence quotes, and suggested phone-screen questions, or writes a two-sheet `.xlsx` workbook for `present` delivery.

## Table of Contents

- [Use this package](#use-this-package)
- [Further Exploration](#further-exploration)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

-----

<a id="use-this-package"></a>
## Use this package

Enable [`@deepseek-ai/dsh-recruitment-bundle`](../recruitment-bundle/README.md) or mount `@deepseek-ai/dsh-tool-recruitment` beside `@deepseek-ai/dsh-recruitment` and `@deepseek-ai/dsh-tools`. Both native tool execution and PTC `tools.recruitment_*` bindings share the same typed schemas.

| Field | Default | Meaning |
|---|---|---|
| `maxReportBytes` | `32768` | Maximum UTF-8 bytes emitted in any tool result text, including truncation notices. |

-----

<a id="further-exploration"></a>
## Further Exploration

[Recruitment bundle](../recruitment-bundle/README.md) · [Recruitment service](../recruitment/README.md) · [Recruitment UI](../ui-recruitment/README.md) · [Present tool](../../deliverables/tool-present/README.md)

-----

<a id="model-experience"></a>
## Model Experience

### Tool schema

#### What the model sees

The model receives the generated [`recruitment_job`, `recruitment_match`, and `recruitment_report` schemas](../../../docs/tool-catalog.md#deepseek-aidsh-tool-recruitment).

#### Token effect

Fixed schema tokens per request while this plugin is active and unscoped.

#### KV Cache effect

Prefix-stable while the three schemas remain unchanged; enabling, disabling, or reloading the plugin changes the tool-declaration prefix from the next step.

### Tool result

#### What the model sees

`recruitment_job` returns structured job metadata and formatted Chinese rubric text. `recruitment_match` returns either a ranked candidate summary with `mode: "completed"` or a background receipt (`mode: "background"`, `batchId`, `backgroundJobId`) instructing the model to wait for the completion notice instead of polling `job_output`. `recruitment_report` returns recent batch summaries when `batchId` is omitted, or bounded candidate rankings, verbatim evidence quotes, phone-screen questions, and optional `.xlsx` workspace paths when `batchId` is given. Every text output is capped at `maxReportBytes` on Unicode code-point boundaries with explicit omission counts. Invalid arguments throw `ToolArgsError` (`INVALID_ARGS`), domain failures throw `RecruitmentError` (`RECRUITMENT_*`), and caller cancellation propagates `AbortError` unchanged. `tool/result.meta` carries replayable `recruitment` summaries for Web leaderboard cards.

#### Token effect

Bounded by `maxReportBytes` per call; retained in conversation history until compaction.

#### KV Cache effect

Append-only; tool results follow the existing request prefix without invalidating prior cached prefixes.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- **Delivering `.xlsx` files to Web cards uses `present`** — `recruitment_report` with `exportXlsx: true` writes the workbook into the Session workspace and returns its path; call `present` in the same turn when the user wants a clickable download card.
- **Large batches truncate model prose** — candidate lists exceeding `maxReportBytes` omit trailing entries in model text and instruct the model to narrow by `tier`, `minScore`, or `candidateId`.

-----

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

Scaffolded from `.agents/templates/dsh-tool-plugin`; all persistence, parsing, and scoring rules live in `@deepseek-ai/dsh-recruitment`.

</details>
