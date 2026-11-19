# Agent Note: Product-set success delivered by the result card without a completion notice

Status: implemented

English | [中文](2026-11-18-product-set-success-card-delivery.zh.md)

## Problem

A succeeded path-delivery product-set delivered its path three times: the result card rendered from `productPipeline/job-settled`, the `tool-jobs` completion notice row, and a woken model turn whose entire reply was the same verbatim path fence. The follow-up turn re-sent the whole session context (tens of thousands of tokens) to add nothing the card already showed, and operators read the extra row and code block as clutter beside the card's copy and preview actions.

The [no-poll completion decision](2026-08-27-product-set-no-poll-completion.md) owns the start → notice → `job_output` path and the [images retry and copy decision](../bug-fix/2026-09-15-product-set-images-retry-and-brief-copy.md) owns the brief completion copy; neither anticipated the result card becoming a complete success delivery.

## Decision

`ProductJobs` takes a `notifyOnSuccess` constructor flag; the kernel passes `delivery === 'download'`. With the flag false, `pendingCompletions` excludes settlements whose `settled.overall` is `succeeded`, so the durable completion replay never queues a notice or wake for them: the Session settlement event and its result card are the only success delivery. Download delivery keeps notices because the `成品下载` ZIP line is the operator's only receipt, and partial, failed, and cancelled settlements keep notices because the model must report unfinished work.

The `product_set` description and start-ack render state that a succeeded shared-directory run posts its path to the result card and sends no completion notice, and forbid promising a follow-up message; the acknowledgement example is 「开始做了，完成后结果卡会显示成品路径」. Non-success outcomes still notify and collect once with `job_output`. `job_output` reads of a succeeded run still return the verbatim path fence owned by the [output-directory decision](2026-09-19-product-set-output-directory-copy.md), so later operator questions remain answerable from the same session.

## Alternatives considered

**Suppress the fence and notice row in the Web presentation only.** Rejected: the model round-trip and its token cost remain, and hiding another plugin's assistant text would need a new cross-plugin presentation mechanism in `ui-chat`.

**Set `completionDelivery: 'quiet'` for the whole deployment.** Rejected: it delays every job kind's report until the next user input and injects the notice into an unrelated turn later.

**Pre-acknowledge `noticeAck` at settlement.** Rejected: it repurposes the notice-acknowledgement marker for a notice that never exists; the outbox query is the external provider's sanctioned notification-policy point.

## Consequences

- A successful set costs one model turn (the start ack) instead of two; the transcript ends at the settlement event and the card.
- Failure reporting is unchanged: notice, `job_output`, failure counts and safe retry instructions still reach the model and the chat.
- The model never promises a follow-up it will not send; operators who ask later still get the path through `job_output` / `job_list`.
- Recorded sessions for succeeded runs lose the notice `user/message` and inbox splice events; refreshed snapshots pin the shorter log.

## Testing

`packages/media/product-pipeline/tests/product-jobs.spec.ts` pins the outbox filter for succeeded, partial, and failed settlements across restart. `packages/media/product-pipeline/tests/cloud-product-composition.spec.ts` pins no notice and an empty inbox after a succeeded restore, and notice replay after a failed restore. `packages/media/tool-product-pipeline/tests/tool.spec.ts` pins the description and start-ack wording. `snapshots/session/hat-detail-order`, `scarf-pierre-detail`, and `product-template-late-accepted-recovery` pin the notice-free succeeded log.