---
description: "Web composer and catalog-result cards for preparing 1688 sourcing requests."
kind: "package-reference"
---

# @deepseek-ai/dsh-experimental-ui-dewu-sourcing

English | [中文](README.zh.md)

## Summary

This experimental Web plugin adds an **1688 sourcing** chip to the conversation composer and a category-selection card to `alibaba_catalog` results. The chip recognizes 1688 shop, catalog, and direct-product URLs without exposing empty product totals or a pre-selection limit. The ordinary conversation path sends the request; `@deepseek-ai/dsh-experimental-tool-dewu-sourcing` owns category discovery, background Jobs, and reports.

No runtime invariant companion is published; the package owns two disposable browser slot registrations and no Host event or mutable data relation. Deployments should compose it only where the Dewu sourcing tool and its LAN bridge dependencies are available.

## Table of Contents

- [Use this package](#use-this-package)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

<a id="use-this-package"></a>
## Use this package

Mount the package in a Web client beside `@deepseek-ai/dsh-experimental-tool-dewu-sourcing`. The example composition at [`examples/web-cordis/product-pipeline.cordis.yml`](../../../examples/web-cordis/product-pipeline.cordis.yml) includes both.

The focused chip accepts any number of editable lines. URLs whose host is `1688.com` or a subdomain are shop or catalog sources unless their path ends in `/offer/<numeric-id>.html`; those detail URLs are canonicalized and deduplicated by offer id. Other HTTP URLs remain visible in the draft and appear as unsupported in the source menu. Validation uses the mode captured at Send and the submitted text: entering sourcing later does not validate an earlier chat or reverse-prompt request, and leaving it does not skip validation of an already submitted sourcing request.

After the Agent calls `alibaba_catalog` without a category, its durable category metadata renders a card that offers the returned categories. Choosing one reveals 3, 5, 10, and 20 product choices; **Start sourcing** writes and sends one ordinary follow-up message. The card never invokes a Host tool from the browser. Direct-product URLs stay on the normal sourcing path and do not need a category choice.

<a id="model-experience"></a>
## Model Experience

Indirectly, through an ordinary composer draft; the Agent selects `dewu_sourcing_run` and owns execution.

#### KV Cache effect

None until the user sends the draft. The instruction and URLs then enter request history as an ordinary user message.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- The chip validates and summarizes URLs but does not resolve categories in the browser. The Agent uses `alibaba_catalog`; malformed or non-category result metadata falls back to its raw tool-result text.
- The card deliberately does not invent percentage progress or a result summary. The background Job and the Agent's completion response remain the source of task state and reports.
- Direct-product execution requires an `ali-bridge` version that implements the batch detail-URL command consumed by the Host tool.
- `DewuResultCard` shadows `client-ui-tool`'s `DetailsRow` on the shared `job_output` key by registering at priority `-1`. A keyed cell holds one entry per priority, so registering at the default `0` throws during `apply()` and the entry never activates. Every background-job row lands here as a result: Dewu runs get the structured panel, other jobs get the plain-text fallback rather than `DetailsRow`'s compact row. While a non-Dewu job is still running, the card cannot yet read its settled text, so it checks the polled `job_id` prefix (`jobs.start({ kind: 'dewu-sourcing', ... })` mints every Dewu job id) and shows a neutral "Running…" line instead of claiming to read a Dewu result.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

The `alibaba_catalog` Host tool writes the `dewuSourcing` envelope (`kind`, `url`, `categories`) to `tool/result.meta`; `catalog-card-model.ts` narrows that record before the card offers a follow-up. Keep the envelope and the narrowing in sync, and keep card actions on the ordinary conversation path rather than a Host tool call from the browser.

</details>
