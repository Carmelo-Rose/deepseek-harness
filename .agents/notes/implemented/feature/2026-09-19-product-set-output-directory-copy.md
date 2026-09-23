# Agent Note: Product-set completion carries a copyable output directory

Status: implemented

English | [中文](2026-09-19-product-set-output-directory-copy.zh.md)

## Problem

A finished product set lands in `detailRoot/<relativePath>` — on the operator's network drive (`\\192.168.1.99\picture\型麦-得物-品牌\【详情页】-待审` in the deployed `.env`). The [retry-and-brief-copy decision](../bug-fix/2026-09-15-product-set-images-retry-and-brief-copy.md) stripped every absolute path out of `job_output` so the model would stop reciting `.dsh-images` staging dumps and per-main diagnostics. It removed the noise and the destination with it: after `测试333 套图已完成。` the operator had no path to open and hunted the folder by hand in Explorer.

## Decision

**`job_output` appends the published detail tree as a fenced block, and the model is told to reproduce that block verbatim.**

`renderProductSetJobOutput` renders the completion text as before — one or two short Chinese sentences — then, whenever `ProductPipelineResult.publishedRoot` exists, appends a label line (`成品目录：`) and a fence whose info string is `text` and whose single content line is the directory. The path is printed verbatim: never shortened, joined against the configured root, or re-normalized.

The chat renders every markdown fence through `CodeBlock`, whose banner carries a copy button, so the operator gets the network-drive path in one click instead of dragging a selection out of a sentence. That reuse is the whole reason the directory travels as a fence rather than as prose.

The block is emitted for a clean run and for a partial success alike: any run that published at least one branch has a directory worth opening. A run with no `publishedRoot` — every branch failed, or the job threw before publish — keeps the bare sentence.

`recoveryRoot` stays out. The [09-15 decision](../bug-fix/2026-09-15-product-set-images-retry-and-brief-copy.md) hid it because it is staging (`.dsh-images/<workflowId>`), and staging is still not a deliverable.

The `product_set` description carries the matching instruction: copy the `成品目录` block into the reply verbatim, as the last thing said; never rewrite, shorten, translate, or reformat the path, and never replace the block with prose. Without that instruction the model paraphrases the path or drops the fence, and the copy button never appears.

## Alternatives considered

**Leave the text path-free and let the operator find the folder.** Rejected: the detail root is a network share holding hundreds of product codes, and the run already knew the exact directory — it was discarding it.

**Return the path inline in the sentence.** Rejected: inline markdown text carries no copy affordance. The operator would select-and-drag, and Chinese directory names make a partial selection easy to get wrong.

**Build a product-set result card in the web client with its own copy button.** Rejected for now: `packages/media/ui-product-pipeline` ships only the composer chip, so a card needs a new client renderer plus a Session-event projection for `productPipeline/job-end`. The fence reuses the chat renderer that already exists and reaches the reply the operator actually reads.

**Map the configured root to a drive letter.** Rejected: the deployed `.env` already holds UNC paths, and a `Z:` form would need a second configuration knob plus a guess about which letter the operator's machine mapped.

**Also print `recoveryRoot` when a detail branch fails.** Rejected: it is staging that a later retry replaces, and the 09-15 rationale for hiding it is unchanged.

## Consequences

- The operator opens the published folder by clicking copy in the chat — no Explorer hunting, no transcribing a Chinese path by hand.
- `job_output` grows by a label line and a three-line fence. The model pays those tokens once per completed run and they stay in context until compaction.
- The path is model-relayed, so the copy button is only as reliable as the instruction to reproduce the block. A model that paraphrases loses the button; the text still carries the correct path.
- A partial-success run now shows a directory that may hold only the branches that published. The completion sentence already names the failed branch.

## Testing

`packages/media/tool-product-pipeline/tests/tool.spec.ts` pins the full text — summary plus fence — for a clean run, keeps a UNC root byte-for-byte, asserts the block is absent when nothing published, and still asserts `.dsh-images` and per-main dumps stay out. `snapshots/session/product-template-range/tool-schemas.expected.json` pins the model-visible `product_set` description.
