# Agent Note: Product-pipeline agent tool and chip prompt

Status: implemented

English | [中文](2026-08-26-product-pipeline-agent-tool.zh.md)

## Problem

The [conversation-entry decision](2026-08-22-product-pipeline-conversation-entry.md) started product-set jobs from a Chip that intercepted Send and called the Host Remote directly. Progress lived only in ignorable `productPipeline/job-*` events, so the model never saw the request or the outcome and the conversation could not continue about the same product folder.

Users still need a one-click human entry for network-drive product folders, but the resulting turn must be an ordinary user message that the agent can act on with a model-visible tool.

## Decision

`@deepseek-ai/dsh-tool-product-pipeline` registers the model-facing `product_set` tool over `ctx.productPipeline`. The tool starts `run()` through `ctx.jobs` with kind `product-set`, returns `{ kind: 'background', jobId }` immediately; non-success completion collection stays with `job_output` / the generic job completion notice, while path-delivery success is delivered by the result card without a notice ([success card delivery](2026-11-18-product-set-success-card-delivery.md)). Default `workflowId` is the built-in hat template `hat-62604171-v1`. Canonical completion text is the brief Chinese summary owned by the [images retry and copy decision](../bug-fix/2026-09-15-product-set-images-retry-and-brief-copy.md).

The Host kernel gains Remote `listCandidates`, which returns the configured `browseFolders` and the directories below them (or below `sourceRoot` when none are configured) that contain an immediate `原图/` child, bounded by depth, sorted by relative path, and marked with whether their mapped output folder already exists. Absolute network paths never enter the model surface. The [browse-folder decision](2026-09-29-product-pipeline-browse-folders-and-flat-output.md) owns the folder tree and the output mapping.

`@deepseek-ai/dsh-ui-product-pipeline` keeps the **商品套图** chip. Clicking it opens a dock list backed by `listCandidates`. Choosing a folder writes its relative path, generation range, and selected detail template into the composer draft without submitting — the operator sends when ready. The browser caches the listing for fast reopen and offers an explicit refresh. No SubmitInterceptor and no direct `start` Remote from the chip. The structured filter dock, Job Conversation Node registration, and Chip Remote bypass are removed from the Web entry. Remote `start`/`cancel` remain for headless and recovery.

[examples/web-cordis/product-pipeline.cordis.yml](../../../../examples/web-cordis/product-pipeline.cordis.yml) and the headless overlay insert both the kernel and the tool Consumer; the Web overlay also re-enables host `tool-jobs` so `product_set` can start background work under Web presets. Official bundles stay independent of the experimental graph.

This note supersedes the conversation-entry decision's rejection of a model tool and its Chip-intercept Web path. That note's Remote admission and job events remain valid for non-Web callers.

## Alternatives considered

**Keep Chip interceptor + ignorable Job Node as the only Web path.** Rejected because the model cannot reconstruct or continue the work from session history.

**Block the agent turn until `run()` finishes.** Rejected because a product-set can run for about an hour; background jobs already exist for that shape of work.

**Remove the chip and rely only on free-form typing.** Rejected because operators need a network-drive folder picker that produces a stable prompt template.

**Drive the Web chip through Remote `start` while also registering a tool.** Rejected for the primary path because a dual entry recreates context-free cards beside conversational turns; slash/Remote stay secondary only.

Template and generation-range selection follow the [detail-template decision](2026-09-11-product-detail-templates.md); the draft also records those choices.

## Consequences

Web product-set work appears as `user/message` plus `tool/call` / `tool/result` (and, for non-success outcomes, one `job_output` after the completion notice — see [no-poll completion](2026-08-27-product-set-no-poll-completion.md); path-delivery success ends at the result card per [success card delivery](2026-11-18-product-set-success-card-delivery.md)), so follow-up retries with `onlyMain` / `onlySlots` can stay in the same session. Old sessions that already logged ignorable job events no longer render a dedicated Job Node after this UI change. Compositions that want agent-callable product-set must load `jobs` / `tool-jobs` together with the new tool package. Listing candidates can be slow on a large network share; the walk is depth-capped and skips hidden directory names.
