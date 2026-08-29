# Agent Note: Product-pipeline kernel

Status: proposed

English | [中文](2026-08-22-product-pipeline-kernel.zh.md)

## Problem

Workbench already runs a product-set pipeline: cut out sources, classify them, produce WhiteField main and SKU images, generate paid detail slots, compose layout pages, and publish into a detail-page tree. That orchestration lives in a Next.js process with tenant headers, SQLite `mono_jobs`, UI folder ids, and `process.cwd()` asset paths.

dsh needs the same algorithms as a Host kernel so later Remotes or tools can call one service. Copying the Workbench module into `dsh-base` or `web-app` would put an experimental vendor workflow on a release bundle, and treating it as a `defineTool` plugin would make a GPU batch job look like a model tool.

The [Image2 decision](../../implemented/feature/2026-08-21-generate-image-and-image2-mode.md) lists product-set generation as out of Image2 scope. That line bounds Image2; it is not a ban on a separate kernel.

## Proposal

Add private `@deepseek-ai/dsh-experimental-product-pipeline` at `packages/experimental/product-pipeline`. Default-export a Cordis `Service` named `ProductPipeline` on `ctx.productPipeline`, following `dsh-image-generation` (load without vendors, fail loud on first real vendor use) and experimental package rules (`private: true`, no `publishConfig`, no official-bundle dependency).

Callers invoke `ctx.productPipeline.run({ relativePath, workflowId, signal, onlyMain?, retryMain?, onlySlots? })`. Input is `sourceRoot` plus a path that must resolve inside that root. There is no UI `folderId` and no `modelPairId`. Paid slots, when implemented, call `ctx.imageGeneration` with `gpt-image-2` and at most six reference images, without identity references from a subject library.

Extract algorithms and rewrite I/O. Do not copy Next.js `@/` imports, tenant context, or SQLite job rows. HTTP clients talk to existing ComfyUI and Toolbox `product_cutout` deployments; this package does not vendor AILAB Python or WhiteField node source. Config names `comfyUrl`, `comfyTimeoutMs`, `workflowsDir`, `gatewayUrl`, `gatewayTokenEnv`, `templatesDir`, `shadowsDir`, `sourceRoot`, `detailRoot`, concurrency ceilings, and `timeoutMs`. Runtime reads those paths; it does not use `process.cwd()`.

Queueing stays in-process: same article serial, cutout and WhiteField concurrency ceilings. `ctx.jobs`, Host Remote beyond the experimental overlay, a subject library / automatic model pairing, and a chat tool are later work, not this kernel's delivery. Main images are not a later slice: every run uses algorithm `calibrated-shadow-v2` with the pinned preset `hat-ps-shadow-v2.5` (schema v3 mixed adaptive slots 1/4 and fixed white-point slots 2/3). Slots 5/6 and compose failures write WhiteField V1 bytes into `主图/` with `fallbackReason`. Historical presets v2.1–v2.4, candidate loaders, and `PRODUCT_MAIN_V2_ENABLED` stay out.

## Host kernel

`inject` includes `imageGeneration` and `attachments`. `run` validates the request, requires `原图/` and `detailRoot`, then prepare/classify/calibrated mains, SKU squares, paid slots plus layouts, and atomically publishes into `detailRoot`. Invalid `relativePath`, escaped roots, blank `workflowId`, path-like `onlyMain`, and illegal `onlySlots` fail before vendor HTTP. Missing `comfyUrl` / `gatewayUrl` must not fail plugin load. Whole-run `timeoutMs` defaults to 3600000 and is merged with `request.signal`. Packaged `workflows/`, `templates/`, and `shadows/hat-ps-shadow-v2.5/` are the Config defaults.

Main images always take WhiteField V1 (`whitefield-v1`, keep shadow, 800×800) then a second `product_cutout` plus native compose when the colourway assigns an approved slot. The conversation publish directory is `主图/` even for calibrated frames. SKU images deshadow, recut, then compose. Paid-slot failures record into the result and must not drop already published main or SKU files. Layouts `02` / `09` / `10` / `11` use sharp plus the hat template bundle copied into the package. Same-article `run` calls are serial; cutouts share the process scheduler; WhiteField takes exclusive GPU.

## Migration boundary

Not in this package: Workbench Launcher/Card/trial pages, subject library, `product-model-pairs`, Mono SQLite, chat bypass, gateway Python, WhiteField custom nodes, tenant request headers.

First delivery mounts through `apps/cli/config/examples/product-pipeline/`, not `dsh-base` or `packages/bundle/web-app`.

## Alternatives considered

**Copy the Workbench file into a release media or web-app package.** Rejected: experimental GPU vendors and on-disk Chinese folder conventions must not enter an official bundle, and the Next.js I/O does not belong on the Host.

**Scaffold from `.agents/templates/dsh-tool-plugin`.** Rejected: that template is `defineTool`. This work is a Host kernel; a model-facing tool, if ever added, is a later Consumer.

**Drive the pipeline through `ctx.jobs` and SQLite `mono_jobs` in the first delivery.** Rejected: the in-process scheduler already encodes same-article serial plus concurrency ceilings; durable jobs are a second consumer, not a prerequisite.

**Keep `runImages = false` or require `modelPairId`.** Rejected: dsh should open the images branch without the Workbench subject-library experiment; unpaid layout pages still run, and paid slots omit identity references.

## Acceptance criteria

- A proposed note pair exists and Image2's product-set out-of-scope line points here as Image2 scope, not a product-set ban.
- The experimental service package default-exports `ProductPipeline`, validates `run` requests, throws a dedicated unimplemented error on a legal request, and unregisters on fiber dispose.
- Package tests cover Config schema, HMR/dispose, and the explained empty invariant companion.
- Later slices land ComfyUI and cutout HTTP clients under mock HTTP, prepare/classify plus main V1 and SKU WhiteField, paid slots plus layouts, then atomic publish, the in-process scheduler, a REAL-composition Loader test, and an examples overlay.
- No official bundle depends on this package.

## Risks

Vendor HTTP and WhiteField node versions remain outside this repository; a silent node mismatch will fail at ComfyUI, not at load. Opening images without a subject library can yield inconsistent models across paid slots; that is accepted for v1. A paid-slot failure that still publishes main and SKU files can look like a partial success to a Remote that expected an all-or-nothing job.
