---
description: "Start product inspection batches and answer follow-up questions from retained evidence without submitting another inspection."
kind: "package-reference"
---

# @deepseek-ai/dsh-tool-product-compliance

English | [中文](README.zh.md)

## Summary

Ask the conversation agent to inspect product links, selected source folders, pasted copy or its own Session attachments. The check tool returns a background task and report identity. Follow-up questions read the retained report; they do not repeat detection. Findings distinguish visible issues from uncertainty, missing evidence and unchecked material.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Further Exploration](#further-exploration)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

<a id="use-this-package"></a>
## Use this package

Mount `@deepseek-ai/dsh-tool-product-compliance` beside the [inspection service](../product-compliance/README.md), tools and jobs in the [optional Web overlay](../../../apps/cli/config/examples/product-compliance.cordis.yml). `product_compliance_check` accepts one source: `urls`, a configured `rootId` plus `relativePath`, or `text` and owned `attachmentIds`. `product_compliance_report` reads an exact `reportId`, optionally narrowed by `productId` or `ruleId`.

| Field | Default | Meaning |
|---|---|---|
| `maxReportBytes` | `32768` | Complete UTF-8 report projection budget, including omission metadata. |

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

The executor requires an owning Agent and delegates to the same service used by the Web UI. It never accepts an absolute Host path or an attachment belonging to another Session. Report reads omit internal finding identities and explicitly mark truncation; the full evidence remains in the Web report and Excel export.

</details>

<a id="further-exploration"></a>
## Further Exploration

- [Inspection service](../product-compliance/README.md) — intake, rules and persistence.
- [Inspection UI](../ui-product-compliance/README.md) — evidence and manual login.
- [Jobs tools](../../jobs/tool-jobs/README.md) — completion notices and output collection.

<a id="model-experience"></a>
## Model Experience

### Tool schema

#### What the model sees

The generated [inspection tool schemas](../../../docs/tool-catalog.md#deepseek-aidsh-tool-product-compliance) describe submission, Session attachment ownership and read-only follow-up queries. Missing business records and unchecked material must not be described as a pass.

#### Token effect

Both schemas add fixed request tokens while this optional plugin is mounted.

#### KV Cache effect

Schemas remain stable until the plugin or their definitions change.

### Tool result

#### What the model sees

`product_compliance_check` returns report and job ids, tells the agent that progress and results appear as a report card in the conversation, and asks it to say in one sentence that checking started, without promising to repeat the report, before waiting for completion. When a batch pauses for Taobao sign-in, the result asks the agent to mention the scan step in one sentence and not resubmit the batch. A completed result includes each product's issue and confirmation counts and its three most frequent rule names with counts, excluding empty internal-record placeholders. The agent summarizes the priority products and main problem categories in one or two sentences, without bullet points and without calling `product_compliance_report`; detailed findings remain in the chat card and results pane. `product_compliance_report` returns bounded JSON containing product coverage and findings; truncation includes the next query action. Neither tool exposes browser-control methods or login input.

#### Token effect

Acknowledgements, per-product completion summaries and bounded report reads enter tool history; the UI retains evidence that the model has not requested.

#### KV Cache effect

Tool results append after the existing request history without changing earlier instructions.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- The tool cannot complete a human login challenge; the operator continues it in the Web report.
- A large report can require narrowed queries. Source limitations and uncertain claims remain visible in the full report.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

The package follows the repository tool-plugin scaffold; business behavior belongs to the inspection service.

</details>
