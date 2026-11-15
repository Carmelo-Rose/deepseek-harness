---
description: "Persist structured job rubrics, parse multi-format resumes, verify verbatim quotes, compute deterministic candidate scores, and export Excel workbooks."
kind: "package-reference"
---

# @deepseek-ai/dsh-recruitment

English | [中文](README.zh.md)

## Summary

Provide `ctx.recruitment` on the Host for structured recruitment screening. Job descriptions compile into versioned rubrics with hard knockouts, weighted 0–3 anchored criteria, bonus criteria, and risk signals stored in `ctx.storageDomain`. Resumes in TXT, Markdown, Word, ODT, PDF, image, and ZIP formats are parsed, deduplicated by SHA-256, and evaluated one candidate per isolated `temperature: 0` request. Verbatim quote checks downgrade unsupported high-level claims, omitted facts become phone-screen questions rather than knockouts, unreadable files remain `unchecked`, and deterministic code computes 0–100 scores, recommendation tiers, and two-sheet `.xlsx` exports.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Further Exploration](#further-exploration)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

-----

<a id="use-this-package"></a>
## Use this package

Enable [`@deepseek-ai/dsh-recruitment-bundle`](../recruitment-bundle/README.md) in the Plugins page, or mount `@deepseek-ai/dsh-recruitment` beside `storage-domain`, `llm`, `jobs`, `fs`, and optional `office-kit` and `attachments`. Tune deployment fields through [`apps/cli/config/examples/recruitment.cordis.yml`](../../../apps/cli/config/examples/recruitment.cordis.yml); see the generated [configuration catalog](../../../docs/config-catalog.md#deepseek-aidsh-recruitment) for every field.

| Field | Default | Meaning |
|---|---|---|
| `candidateConcurrency` | `3` | Concurrent single-candidate evaluations within one batch (`1`–`16`). |
| `syncBatchThreshold` | `3` | Maximum resume count evaluated inline before `ctx.jobs` runs the batch in the background. |
| `maxCandidatesPerBatch` | `200` | Maximum deduplicated candidate entries admitted in one batch. |
| `maxResumeBytes` | `10485760` | Maximum byte size of one raw resume file before marking it `unchecked`. |
| `pdfMinCharsPerPageForTextLayer` | `60` | Minimum average characters per PDF page before treating the PDF as scanned and attempting vision fallback. |
| `maxVisionPagesPerResume` | `6` | Maximum rendered PDF pages sent to vision transcription when a scanned PDF is detected. |
| `strongMatchThreshold` | `75` | Minimum deterministic score (`0`–`100`) for `strong_match`. |
| `potentialMatchThreshold` | `50` | Minimum deterministic score (`0`–`100`) for `potential`; must be lower than `strongMatchThreshold`. |
| `scoringProvider` | unset | Optional explicit provider id for auxiliary rubric and candidate requests. |
| `scoringModel` | unset | Optional explicit model id for auxiliary rubric and candidate requests. |
| `maxReportBytes` | `32768` | Default UTF-8 byte ceiling shared with report consumers. |

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Maintainer details — click to expand</summary>

`recruitmentDomainSpec` opens a `per-record` `ctx.storageDomain` unit with `jobs` and `batches` tables validated by Zod. `upsertJob` increments `rubricVersion` on updates; `matchBatch` snapshots `rubricVersion` and `rubricSnapshot` onto the batch and retains each candidate's parsed resume text so HR can re-score an existing `batchId` after adjusting weights without re-uploading files. `verifyQuoteInResume` normalizes whitespace and punctuation before checking substring inclusion: a criterion level `>= 2` without a verified quote drops to `1` (or `0` when empty) with `status: 'unknown'`, and a `violated` knockout without a verified contradicting quote becomes `status: 'unknown'` with a phone-screen question. Primary criteria normalize to 85 points and bonus criteria to 15 points.

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

[Recruitment bundle](../recruitment-bundle/README.md) · [Recruitment tools](../tool-recruitment/README.md) · [Recruitment UI](../ui-recruitment/README.md) · [Storage domain](../../storage/storage-domain/README.md)

-----

<a id="model-experience"></a>
## Model Experience

### Auxiliary rubric and candidate evaluation

#### What the model sees

Conversation history receives nothing directly from this service; model-facing schemas and summaries belong to [`@deepseek-ai/dsh-tool-recruitment`](../tool-recruitment/README.md). Auxiliary `ctx.llm` calls with `purpose: 'recruitment-scoring'` and `temperature: 0` receive either raw job-description text for rubric compilation, rendered scanned-resume page images for transcription, or one job rubric JSON paired with one candidate's extracted resume text. Active Sessions record ignorable `plugin:recruitment/scoring-audit` entries without adding conversation messages.

#### Token effect

Zero conversation-history tokens from the service itself. Each uncached JD rubric compilation sends one auxiliary request, and each readable candidate resume sends one isolated auxiliary scoring request (plus one vision transcription request when a scanned PDF or image resume uses multimodal fallback).

#### KV Cache effect

Independent of the main conversation prefix because auxiliary `ctx.llm` calls do not mutate `Session` message history. Within one batch, every candidate request shares the static evaluation system prompt and identical job-rubric JSON prefix ahead of the candidate-specific resume text.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- **Word and scanned-PDF extraction depend on Host capabilities** — `.doc`, `.docx`, and `.odt` require `ctx.officeKit`, and scanned PDFs or image resumes additionally require `ctx.attachments` and an image-capable model route; when unavailable, affected candidates remain `unchecked` for human review rather than failing the batch.
- **Workspace-confined Excel export** — `exportBatchXlsx` writes `.xlsx` files only inside a Host-accessible Session working directory; remote non-Host filesystems reject `.xlsx` export while keeping conversational report queries available.

-----

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>
