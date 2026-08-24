# Agent Note: Product-pipeline conversation entry

Status: implemented

English | [中文](2026-08-22-product-pipeline-conversation-entry.zh.md)

## Problem

The [product-pipeline kernel](../../proposed/feature/2026-08-22-product-pipeline-kernel.md) runs one GPU-heavy product-set request, but a browser conversation could not start it without adding an experimental dependency to a release bundle or presenting the long operation as a model tool.

## Decision

`@deepseek-ai/dsh-experimental-product-pipeline` binds its existing `ProductPipeline` service to the `productPipeline` Typert namespace. `start` validates the request, appends ignorable `productPipeline/job-start`, starts `run()` in the background, and immediately returns a job id. `cancel` aborts a matching live job. Terminal execution appends one ignorable `productPipeline/job-end` with the publish root and failed-slot count. Fiber disposal aborts live controllers and waits for the background tails before it completes.

The Host optionally registers `/product-set <relativePath> [workflowId]` through `ctx.get('commands')`. It accepts one or two fields, using the built-in hat template when the second field is omitted, and calls the same private starter as the Remote. Headless compositions without commands still load and every interactive entry shares the same validation and lifecycle behavior.

`@deepseek-ai/dsh-experimental-ui-product-pipeline` mounts the generated `./remote` contribution directly, registers a Chinese chip and dock into the conversation input, and folds only the start/end events into the keyed `product-pipeline-job` Conversation Node. The mode keeps the manually entered relative path, optional workflow id, and optional comma-separated main-image stems in its session store. A blank workflow field and a one-argument slash command use the built-in `hat-62604171-v1` hat template. It does not ingest chat attachments or expose a model-visible tool.

[examples/web-cordis/product-pipeline.cordis.yml](../../../../examples/web-cordis/product-pipeline.cordis.yml) is the only Web composition for these packages. The release `dsh-web-app` bundle and `dsh-api-remotes` remain independent of the experimental package graph.

## Alternatives considered

**Add the consumer to `dsh-web-app` or `dsh-api-remotes`.** Rejected because either release package would name an experimental dependency and turn an opt-in vendor workflow into a release-bundle obligation.

**Expose product-set generation as a model tool.** Rejected because the operation can run for an hour and is initiated by explicit human input, not by an agent-loop model decision.

**Keep the Remote call open until `run()` settles.** Rejected because a browser RPC must acknowledge admission promptly; session events give the Conversation Node its durable progress boundary without HTTP polling.

**Give slash, chip, and dock separate launch paths.** Rejected because input validation, live cancellation ownership, and terminal event emission must remain identical for every interactive consumer.

## Consequences

The Web entry requires `--patch examples/web-cordis/product-pipeline.cordis.yml` and the product roots plus vendor environment variables. It accepts a relative product folder and an optional workflow id; directory pickers, attachment ingestion, step-level progress, `ctx.jobs`, and subject-library selection remain absent. Handler errors, including an unconfigured root or a missing `原图` directory, return a composer error instead of silently consuming a slash command.

The generated Remote is exported as `./typert` and `./remote` by the experimental kernel package. The browser package uses that direct contribution instead of the release Remote selection table. Product-set events are ignorable because they are presentation-only and never reach a model request.
