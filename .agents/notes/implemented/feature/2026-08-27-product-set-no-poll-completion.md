# Agent Note: Product-set completion without model polling

Status: implemented

English | [中文](2026-08-27-product-set-no-poll-completion.zh.md)

## Problem

`product_set` already returns a background job id immediately, and `tool-jobs` already wakes the owner with a completion notice. The `product_set` tool description still said only “read with `job_output`,” so models busy-polled while the pipeline ran and filled the transcript with “still running” turns.

## Decision

Keep the jobs path without polling: the model acknowledges the start, does not poll or use `wait:true`, and collects once with `job_output` when a notice arrives. For path-delivery success the [success card delivery decision](2026-11-18-product-set-success-card-delivery.md) removes the notice entirely — the result card delivers and no follow-up turn runs; partial, failed, and cancelled outcomes keep start → in-session completion notice → one `job_output`. The [images retry and copy decision](../bug-fix/2026-09-15-product-set-images-retry-and-brief-copy.md) tightens that description again and owns the completion sentence. Do not restore an Image2-style model-blind Job Conversation Node as the primary path; that would hide the terminal summary the agent needs for same-session retries.

## Alternatives considered

**Image2 ignorable progress card as the only surface.** Rejected for product-set: the [agent-tool decision](2026-08-26-product-pipeline-agent-tool.md) requires model-visible completion for follow-up `onlyMain` / `onlySlots`.

**Hard-block `job_output` while a product-set job is running.** Deferred: soft guidance plus the existing `tool:jobs` “do not busy-poll” system prompt is enough for the first pass; a hard gate would need cross-tool ownership rules.

**Stage progress Conversation Node plus jobs.** Deferred as human UX; Host `product-pipeline.timing` logs already cover diagnosis without entering model context.

## Consequences

New sessions stop after the start ack; a path-delivery success arrives as the result card without a notice, while non-success outcomes wake the owner with the completion notice. Models can still ignore the text; there is no hard anti-poll lock. Stage-rich UI remains optional follow-up work.
