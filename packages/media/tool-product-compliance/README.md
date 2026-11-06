---
description: "Start product inspection batches and answer follow-up questions from retained evidence without submitting another inspection."
kind: "package-reference"
---

# @deepseek-ai/dsh-tool-product-compliance

English | [中文](README.zh.md)

## Summary

Ask the conversation agent to inspect product links, selected source folders, pasted copy or its own Session attachments, or to recheck a saved batch from its retained originals. The check tool returns a background task and a new report identity. Follow-up questions read retained reports without repeating detection. Findings distinguish visible issues from uncertainty, missing evidence and unchecked material. Forwarding a report through WeCom or inside dsh is a person action on the saved report, not a model tool.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Further Exploration](#further-exploration)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

<a id="use-this-package"></a>
## Use this package

Mount `@deepseek-ai/dsh-tool-product-compliance` beside the [inspection service](../product-compliance/README.md), tools and jobs in the [optional Web overlay](../../../apps/cli/config/examples/product-compliance.cordis.yml). `product_compliance_check` accepts one source: a saved `reportId`, `urls`, a configured `rootId` plus `relativePath`, or `text` and owned `attachmentIds`. `urls` are exact Taobao or Tmall product links, or one Pinduoduo merchant goods_detail link on `mms.pinduoduo.com`. A recheck preserves the saved originals, names and grouping; links are collected again. It cannot override `name` or `grouping`. For new Session material, use the complete attachment identifier with its provider prefix, never a shortened image placeholder. `product_compliance_report({})` lists this Session's saved reports newest first. Supplying `reportId` reads one report, optionally narrowed by `productId` or `ruleId`; those filters require `reportId`.

| Field | Default | Meaning |
|---|---|---|
| `maxReportBytes` | `32768` | Complete UTF-8 report or discovery projection budget, including omission metadata. |

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

The executor requires an owning Agent and delegates to the same service used by the Web UI. It never accepts an absolute Host path or an attachment belonging to another Session. Report reads preserve report and product failure reasons and retry eligibility, omit recognition caches and internal finding identities, and explicitly mark truncation; the full evidence remains in the Web report and Excel export. Findings use the service's readable descriptions for known historical wording and exclude retired rules. The returned evidence and judgments remain unchanged, and reading a report never rewrites its saved findings.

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

The generated [inspection tool schemas](../../../docs/tool-catalog.md#deepseek-aidsh-tool-product-compliance) describe new submissions, saved-batch rechecks, complete Session attachment identifiers and read-only queries. When a user requests another check without naming a report, the agent first discovers its `reportId` through `product_compliance_report({})`, then calls `product_compliance_check({ reportId })`. Missing business records and unchecked material must not be described as a pass.

#### Token effect

Both schemas add fixed request tokens while this optional plugin is mounted.

#### KV Cache effect

Schemas remain stable until the plugin or their definitions change.

### Tool result

#### What the model sees

`product_compliance_check` returns report and job ids, tells the agent that progress and results appear as a report card in the conversation, and asks it to say in one sentence that checking started without promising to repeat the report or waiting for a completion notice. Completion updates the report card without waking the conversation model. When a batch pauses for Taobao sign-in, the operator continues in the report. A Pinduoduo merchant link uses the same tool; its evidence is the phone-preview images above 产品参数, and a login wall that refresh does not clear fails the product instead of opening the Taobao sign-in window. Without `reportId`, `product_compliance_report` returns bounded JSON containing report identities, states and available product, issue, confirmation and unchecked counts; names, highlights and evidence stay in the saved reports. With `reportId`, it returns product coverage and findings. Both query modes mark truncation and identify the next action. Neither tool exposes browser-control methods or login input.

#### Token effect

Acknowledgements and user-requested bounded report reads enter tool history; completion adds no model notice, and the UI retains evidence that the model has not requested.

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
