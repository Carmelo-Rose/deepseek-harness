# Agent Note: Product-pipeline stage timing logs

Status: implemented

English | [中文](2026-08-27-product-pipeline-stage-timing.zh.md)

## Problem

A same-folder product-set took about 41 minutes in Harness while Workbench finished the same article (including seven paid slots) in about 10 minutes. Host and session logs only recorded start / running / end, so WhiteField upload, Comfy queue, inference, cutout, and exclusive-lock wait could not be separated.

## Decision

Emit one structured `console.info` JSON line per stage (`kind: product-pipeline.timing`) from prepare, cutout, Comfy upload/submit/poll/download, WhiteField main/SKU, exclusive wait/hold, images, publish, and the whole `run`. Comfy poll lines include `queueMs` (until the prompt appears in history) and `runMs` (until completion). Timing stays out of session events and `job_output`. Tests replace the sink via `setPipelineTimingSink`.

`packages/experimental/product-pipeline/scripts/time-product-set.ts` is a one-shot runner that calls `run()` against real Comfy/Toolbox and prints a stage summary.

## Alternatives considered

**Persist stages on the job result / Remote.** Deferred; operators already read Host stdout, and changing the completion payload needs a separate model-facing contract.

**Session events for each stage.** Rejected for this pass: high volume, ignorable noise beside progress cards, and no need for model reconstruction of millisecond splits.

## Consequences

A slow run can be attributed to cutout, Comfy poll, or exclusive wait without re-instrumenting. When Comfy only writes history at completion, `runMs` stays `0` and `queueMs` absorbs the whole poll window — still enough to compare per-frame WhiteField cost to Workbench.
