# Agent Note: Product-pipeline conversation entry

Status: implemented

English | [中文](2026-08-22-product-pipeline-conversation-entry.zh.md)

## Problem

The [product-pipeline kernel](../../proposed/feature/2026-08-22-product-pipeline-kernel.md) runs one GPU-heavy product-set request, but a browser conversation could not start it without adding an experimental dependency to a release bundle or presenting the long operation as a model tool.

## Decision

`@deepseek-ai/dsh-experimental-product-pipeline` binds its existing `ProductPipeline` service to the `productPipeline` Typert namespace. `start` validates the request, appends ignorable `productPipeline/job-start`, starts `run()` in the background, and immediately returns a job id. `cancel` aborts a matching live job. Terminal execution appends one ignorable `productPipeline/job-end` with the publish root and failed-slot count. Fiber disposal aborts live controllers and waits for the background tails before it completes.

The Host optionally registers `/product-set <relativePath> [workflowId]` through `ctx.get('commands')`. It accepts one or two fields, using the built-in hat template when the second field is omitted, and calls the same private starter as the Remote. Headless compositions without commands still load and every interactive entry shares the same validation and lifecycle behavior.

The Host optionally registers `/product-set` and exposes Remote `start`/`cancel` plus ignorable job events for non-Web callers. The original Web Chip interceptor, structured filter dock, and `product-pipeline-job` Conversation Node path are superseded by the [agent-tool and chip-prompt decision](2026-08-26-product-pipeline-agent-tool.md).

[apps/cli/config/examples/product-pipeline/web.cordis.yml](../../../../apps/cli/config/examples/product-pipeline/web.cordis.yml) remains the Web composition entry for these experimental packages. The release `dsh-web-app` bundle and `dsh-api-remotes` remain independent of the experimental package graph.

## Alternatives considered

**Add the consumer to `dsh-web-app` or `dsh-api-remotes`.** Rejected because either release package would name an experimental dependency and turn an opt-in vendor workflow into a release-bundle obligation.

**Expose product-set generation as a model tool in this delivery.** Rejected here because the first Web entry prioritized an explicit human Remote launch without agent-loop participation. That rejection is superseded by the later [agent-tool decision](2026-08-26-product-pipeline-agent-tool.md), which adds a background `product_set` tool while keeping human folder picking as an ordinary user message.

**Keep the Remote call open until `run()` settles.** Rejected because a browser RPC must acknowledge admission promptly; session events give the Conversation Node its durable progress boundary without HTTP polling.

**Give slash, chip, and dock separate launch paths.** Rejected because input validation, live cancellation ownership, and terminal event emission must remain identical for every interactive consumer.

## Consequences

Slash and Remote `start`/`cancel` still require `--patch` overlays plus product roots and vendor environment variables. The `/product-set` acknowledgement intentionally omits the internal job id. Handler errors, including an unconfigured root or a missing `原图` directory, return a composer error instead of silently consuming a slash command.

The generated Remote is exported as `./typert` and `./remote` by the experimental kernel package. Product-set job events remain ignorable for presentation-only Remote/slash callers; the agent-tool path records model-visible tool and job surfaces instead.
