# Agent Note: Product-pipeline kernel

Status: implemented

English | [中文](2026-08-22-product-pipeline-kernel.zh.md)

## Problem

Workbench already runs a product-set pipeline: cut out sources, classify them, produce WhiteField main and SKU images, generate paid detail slots, compose layout pages, and publish into a detail-page tree. That orchestration lives in a Next.js process with tenant headers, SQLite `mono_jobs`, UI folder ids, and `process.cwd()` asset paths.

dsh needs the same algorithms as a Host kernel so later Remotes or tools can call one service. Copying the Workbench module into `dsh-base` or `web-app` would put a GPU vendor workflow on a release bundle's default roster, and treating it as a `defineTool` plugin would make a GPU batch job look like a model tool.

The [Image2 decision](2026-08-21-generate-image-and-image2-mode.md) lists product-set generation as out of Image2 scope. That line bounds Image2; it is not a ban on a separate kernel.

## Decision

`@deepseek-ai/dsh-product-pipeline` at `packages/media/product-pipeline` default-exports a Cordis `Service` named `ProductPipeline` on `ctx.productPipeline`, following `dsh-image-generation` (load without vendors, fail loud on first real vendor use). It first shipped as the private `@deepseek-ai/dsh-experimental-product-pipeline`; the [Web promotion Agent Note](2026-09-03-product-pipeline-promotion.md) records the move into the release `media` group and the decision to mount it through the product-pipeline overlay rather than the default `web-app` roster.

Callers invoke `ctx.productPipeline.run({ relativePath, workflowId, range?, signal, onlyMain?, retryMain?, onlySlots? })`. `range` (`main-sku` | `images` | `all`) narrows the run to those deliverables and conflicts with the retry fields it would contradict; omitting it preserves the legacy selection. Input is `sourceRoot` plus a path that must resolve inside that root. There is no UI `folderId` and no `modelPairId`. Paid slots call `ctx.imageGeneration` with `gpt-image-2` and at most three product reference images, without identity references from a subject library.

The kernel extracts the Workbench algorithms and rewrites I/O. It does not copy Next.js `@/` imports, tenant context, or SQLite job rows. HTTP clients talk to existing ComfyUI and Toolbox `product_cutout` deployments; the package does not vendor AILAB Python or WhiteField node source. Config names `comfyUrl`, `comfyTimeoutMs`, `workflowsDir`, `gatewayUrl`, `gatewayTokenEnv`, `templatesDir`, `shadowsDir`, `sourceRoot`, `detailRoot`, concurrency ceilings, and `timeoutMs`. Runtime reads those paths; it does not use `process.cwd()`.

Queueing stays in-process: same article serial, cutout and WhiteField concurrency ceilings. `ctx.jobs` wraps only whole-run admission for the tool Consumer. Main images use algorithm `calibrated-shadow-v2` with the pinned preset `hat-ps-shadow-v2.5` (schema v3 mixed adaptive slots 1/4 and fixed white-point slots 2/3). Slots 5/6 and compose failures write WhiteField V1 bytes into `主图/` with `fallbackReason`. Historical presets v2.1–v2.4, candidate loaders, and `PRODUCT_MAIN_V2_ENABLED` stay out.

## Host kernel

`inject` includes `imageGeneration` and `attachments`. `run` validates the request, requires `原图/` and `detailRoot`, then prepare/classify/calibrated mains, SKU squares, paid slots plus layouts, and atomically publishes into `detailRoot`. Invalid `relativePath`, escaped roots, blank `workflowId`, path-like `onlyMain`, and illegal `onlySlots` fail before vendor HTTP. Missing `comfyUrl` / `gatewayUrl` do not fail plugin load. Whole-run `timeoutMs` defaults to 3600000 and is merged with `request.signal`. Packaged `workflows/`, `templates/`, and `shadows/hat-ps-shadow-v2.5/` are the Config defaults.

Main images always take WhiteField V1 (`whitefield-v1`, keep shadow, 800×800) then a second `product_cutout` plus native compose when the colourway assigns an approved slot. The conversation publish directory is `主图/` even for calibrated frames. SKU images deshadow, recut, then compose. Paid-slot failures record into the result and must not drop already published main or SKU files. Layouts `02` / `09` / `10` / `11` use sharp plus the hat template bundle copied into the package. Same-article `run` calls are serial; cutouts share the process scheduler; WhiteField takes exclusive GPU.

## Migration boundary

Not in this package: Workbench Launcher/Card/trial pages, subject library, `product-model-pairs`, Mono SQLite, chat bypass, gateway Python, WhiteField custom nodes, tenant request headers.

The kernel mounts through the [`examples/web-cordis/product-pipeline.cordis.yml`](../../../../examples/web-cordis/product-pipeline.cordis.yml) overlay, not `dsh-base` or `packages/bundle/web-app`.

## Alternatives considered

**Copy the Workbench file into a release media or web-app package.** Rejected: raw GPU-vendor code and on-disk Chinese folder conventions must not enter a release bundle's default roster, and the Next.js I/O does not belong on the Host. The kernel instead re-implements the algorithms with Host-appropriate I/O, and its release-group placement still keeps it out of the default roster.

**Scaffold from `.agents/templates/dsh-tool-plugin`.** Rejected: that template is `defineTool`. This work is a Host kernel; the model-facing tool is a separate Consumer ([`tool-product-pipeline`](../../../../packages/media/tool-product-pipeline/README.md)).

**Drive the pipeline through `ctx.jobs` and SQLite `mono_jobs` in the first delivery.** Rejected: the in-process scheduler already encodes same-article serial plus concurrency ceilings; durable jobs are a second consumer, not a prerequisite.

**Keep `runImages = false` or require `modelPairId`.** Rejected: dsh opens the images branch without the Workbench subject-library experiment; unpaid layout pages still run, and paid slots omit identity references.

Template-owned page sets and recoverable publication follow the [detail-template decision](2026-09-11-product-detail-templates.md).

## Consequences

The service package default-exports `ProductPipeline`, validates `run` requests, and unregisters on fiber dispose. Package tests cover the Config schema, HMR/dispose, the explained empty invariant companion, ComfyUI and cutout HTTP clients under mock HTTP, prepare/classify plus main and SKU WhiteField, paid slots plus layouts, atomic publish, the in-process scheduler, and a REAL-composition Loader test. The overlay composes the kernel with `ui-product-pipeline` and `tool-product-pipeline`; the default `web-app` roster does not insert it.

Vendor HTTP and WhiteField node versions remain outside this repository; a silent node mismatch fails at ComfyUI, not at load. Opening images without a subject library can yield inconsistent models across paid slots; that is accepted for v1. A paid-slot failure that still publishes main and SKU files can look like a partial success to a Remote that expected an all-or-nothing job.
