# Agent Note: Product-set images retry three times and brief completion copy

Status: implemented

English | [中文](2026-09-15-product-set-images-retry-and-brief-copy.zh.md)

## Problem

A `range=images` product-set that cannot finish every detail page still settles the background job. `job_output` then dumps `recoveryRoot` (the operator-visible `<product>/.dsh-images/<workflowId>` staging tree), slot ids, hashes, and per-main diagnostics. The model relays that wall of text instead of keeping the job running until `images/` can be replaced, so the chat reads as a failure explanation rather than a product-set.

The [agent-tool decision](../feature/2026-08-26-product-pipeline-agent-tool.md) already requires a model-visible completion. The [no-poll decision](../feature/2026-08-27-product-set-no-poll-completion.md) already forbids busy-polling. Neither owns in-run page retries or the length of the completion sentence.

## Decision

**Retry each missing detail page three times inside the same `run`.** `runImagesBranch` attempts a paid generate or an unpaid layout up to `DETAIL_SLOT_ATTEMPTS` (3) before listing the page in `failedSlots`. Successful pages still accumulate under `.dsh-images/<workflowId>` and replace `images/` only when the set is complete. The kernel does not start a second `product_set` job; the model must not either unless the operator asks.

**`job_output` is one or two short Chinese sentences.** Success is `{relativePath} 套图已完成。` After three failed attempts the text names the brief reason (vendor timeout, 页面不齐) and does not mention `.dsh-images`, `recoveryRoot`, staging paths, slot dumps, or per-main fields. The [output-directory decision](../feature/2026-09-19-product-set-output-directory-copy.md) later re-admitted exactly one absolute path — the published detail tree, appended as a copyable fence — and left every other omission here intact. A thrown all-branch failure is mapped the same way. The start ack tells the model that a succeeded shared-directory run delivers its path on the result card without a completion notice and to say one short sentence such as 「开始做了，完成后结果卡会显示成品路径」; non-success outcomes still notify ([success card delivery](../feature/2026-11-18-product-set-success-card-delivery.md)).

Host `ProductPipelineResult.recoveryRoot` remains for staging and tests. It is not a model-facing path.

## Alternatives considered

**Leave retries to a follow-up `product_set` with `onlySlots`.** Rejected: that is what produced the long failure turn. In-run retries reuse the pages already staged and keep one job on the clock.

**Expose `.dsh-images` as the deliverable when `images/` cannot be replaced.** Rejected: operators only want the published `images/` tree on the network drive. Staging stays hidden (including `attrib +h` on Windows).

**Ask the user whether to retry, skip, or stop.** Rejected for the first failure: the job already takes minutes; stopping to ask after a transient vendor error makes the wait worse. Three exhausted attempts still surface the reason so the operator can decide.

**Keep the English technical summary and only shorten the tool description.** Rejected: the model recites `job_output`. A long summary is the long chat.

## Consequences

- A transient vendor miss no longer ends the job after one generate; the same slot can succeed on the second or third attempt and still publish `images/`.
- After three failures the chat can say `sku-1 详情图没生成成功：timeout。` and nothing about `.dsh-images`.
- Same-session `onlySlots` retries remain available when the operator asks; they are not the default recovery path.
- Vendor `maxAttempts` on `imageGeneration` still applies inside each generate call, so one listed failure can already have billed several vendor attempts.

## Testing

`packages/media/product-pipeline/tests/pipeline.spec.ts` covers three exhausted generates and a third-attempt success on `onlySlots: ['04']`. `packages/media/tool-product-pipeline/tests/tool.spec.ts` pins the short Chinese completion text and asserts `.dsh-images` and per-main dumps stay out of `job_output`. `snapshots/session/product-template-range/tool-schemas.expected.json` pins the model-visible `product_set` description.
