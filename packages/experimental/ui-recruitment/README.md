---
description: "Web composer mode chip and interactive candidate leaderboard cards with verbatim resume evidence."
kind: "package-reference"
---

# @deepseek-ai/dsh-ui-recruitment

English | [中文](README.zh.md)

## Summary

Add a **Recruitment** mode chip to the conversation composer and interactive leaderboard cards to `recruitment_match`, `recruitment_report`, and `recruitment_job` results. Operators pick a guided template (screen resumes, save a job rubric, or export an Excel sheet), paste a JD or drop resume files, and inspect tiered candidate rankings with expandable verbatim resume quotes and suggested phone-screen questions.

## Table of Contents

- [Use this package](#use-this-package)
- [Further Exploration](#further-exploration)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

-----

<a id="use-this-package"></a>
## Use this package

Enable [`@deepseek-ai/dsh-recruitment-bundle`](../recruitment-bundle/README.md) in the Web or Desktop Plugins page; this browser plugin has no configuration fields. Focusing **Recruitment** in the composer tool bar sets a guided placeholder, offers quick prompt templates for rubric setup, resume screening, and `.xlsx` export, and blocks empty sends that carry neither text nor attachments. Completed tool rows read replayable `recruitment` metadata from `tool/result.meta` to filter candidates by tier (`strong_match`, `potential`, `unchecked`, `mismatch`) and expand per-criterion quotes and follow-up questions; malformed or older logs fall back to plain result text.

-----

<a id="further-exploration"></a>
## Further Exploration

[Recruitment bundle](../recruitment-bundle/README.md) · [Recruitment service](../recruitment/README.md) · [Recruitment tools](../tool-recruitment/README.md)

-----

<a id="model-experience"></a>
## Model Experience

Indirectly, through a reviewable composer draft; conversation input and `@deepseek-ai/dsh-tool-recruitment` own the model-visible message and tool schemas.

#### KV Cache effect

None until the user sends the composer draft; filtering or expanding rows on a rendered leaderboard card starts no model request and leaves conversation history unchanged.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- **Card row cap** — `tool/result.meta` carries at most 50 ranked candidate rows per tool call so Session payloads stay bounded; larger batches expose full rows through narrowed `recruitment_report` filters or `.xlsx` export.
- **Draft-driven actions** — template selection writes editable Chinese or localized prompt prefixes into the composer rather than calling Host services directly from the browser.

-----

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>
