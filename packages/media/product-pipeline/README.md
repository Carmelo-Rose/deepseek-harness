---
description: "Host kernel that runs one product-set generation: it validates a folder, then cutouts, WhiteField main and SKU images, paid detail slots, layouts, and atomic publish into the configured detail root."
kind: "package-reference"
---

# @deepseek-ai/dsh-product-pipeline

English | [中文](README.zh.md)

## Summary


Host kernel for product-set generation: give it one product folder and it validates the run, produces cutouts, WhiteField main and SKU images, and paid detail slots through `ctx.imageGeneration`, lays them out, and publishes atomically into `detailRoot`. Compose it only where ComfyUI, the Toolbox gateway, and the product filesystem roots are configured. The release bundle mounts this kernel through the product-pipeline overlay rather than its default roster — the [Web promotion Agent Note](../../../.agents/notes/implemented/feature/2026-09-03-product-pipeline-promotion.md) records why.

## Table of Contents

- [Service](#service)
- [Config](#config)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

<a id="service"></a>
## Service

| Method | Behavior |
|---|---|
| `run(request)` | Validates product paths, then generates the selected `range`: `main-sku`, `images`, or `all`. Omitted range retains legacy retry selection. Main and SKU preserve their calibrated-shadow and WhiteField workflows. `workflowId` selects the detail bundle; `onlySlots` retries its pages (paid pages only for the legacy template). Each detail page is attempted three times in the same run before it is listed as failed. The caller signal and configured timeout bound the run. |
| `start(request)` | Validates the request, appends ignorable `productPipeline/job-start`, starts `run()` in the background, and immediately returns `{ jobId }`. Used by `/product-set` and recovery callers; the Web chip does not call this path. |
| `cancel(request)` | Aborts a live job owned by the supplied Session and reports whether cancellation was delivered. |
| `listCandidates(request)` | Walks configured `sourceRoot` for folders that contain an immediate `原图/` child (bounded depth), returns sorted relative paths, and marks whether `detailRoot/<relativePath>` already exists. Carries the remembered `category` for folders that have one; it never classifies, so opening a picker costs no vendor calls. Fails loud when `sourceRoot` is unset. |
| `listTemplates(request)` | Returns verified, localized template choices, inline JPEG previews, paid/information page counts, the brand and category shelf each bundle declares, and the ranges it serves. Choices come back in authored shelf order, then each bundle's own `order`, then bundle id. Two bundles that label or order one shelf id differently fail the listing. Legacy bundles without a detail design remain callable but are hidden. |
| `resolveCategory(request)` | Names the category of one product folder so a picker can narrow its shelves to the templates that article can use. Serves a remembered verdict without a vendor call; otherwise classifies the folder's first whole-article `原图` frame through Ark vision and remembers the answer. Callers racing one folder share a single classification. An unreadable folder, a disabled classifier, a missing key, and a vendor outage are all successful results carrying no category and a `reason` — only an unset `sourceRoot` or a path escaping it is rejected. |

There is no `modelPairId` and no UI `folderId`. Missing `comfyUrl` and `gatewayUrl` do not fail plugin load. The ComfyUI client (`src/comfyui.ts`) and Toolbox `product_cutout` client (`src/cutout.ts`) fail loud on first use when `comfyUrl`, `gatewayUrl`, or the env named by `gatewayTokenEnv` is unset. Every gateway request sends `x-toolbox-token` plus the Workbench tenant headers `x-workbench-workspace-id` / `x-workbench-user-id` (`gatewayWorkspaceId` / `gatewayUserId`; the gateway rejects requests without them). Packaged workflow JSON lives in `workflows/`; the hat template bundles live in `templates/` (`hat-62604171-v1/`, `hat-closeup-v1/`, `hat-heart-u-v1/`, `hat-lookbook-v1/`, `hat-rainbow-v1/`, `hat-s-mark-v1/`); the calibrated main preset lives in `shadows/hat-ps-shadow-v2.5/` (`manifest.json` plus `regression/` PNGs). Config `workflowsDir`, `templatesDir`, and `shadowsDir` default to those packaged directories and never read `process.cwd()`. There is no `mainImageVersion` request field and no V1 product switch. Paid slots map photograph dimensions onto the closed `imageGeneration` aspect-ratio set; pages without an explicit photo region cover-fit the JPEG to the slot pixels.

The picker fills one SHOMARNE baseball-cap shelf, in shelf order: three styles authored from published sets — `hat-heart-u-v1` (mixed street-style, seven paid pages), `hat-rainbow-v1` (white studio, one colourway per page, seven paid pages), and `hat-s-mark-v1` (cool grey studio, seven paid pages) — followed by `hat-closeup-v1` (product close-up) and `hat-lookbook-v1` (minimal lookbook), which sit last on the shelf. Every bundle opens with a cover page (`01`) and size information (`02`), then paid model pages, and closes on combined care/tiled display and detail presentation — numbered `09`/`10` in `hat-closeup-v1`/`hat-heart-u-v1`/`hat-lookbook-v1` and `13`/`14` in `hat-rainbow-v1` and `hat-s-mark-v1`, which keep the page numbers their published sets used. The three information pages retain the existing copy and rendering; photographed product material supplies tiled and detail images. The legacy `hat-62604171-v1` keeps its eleven pages.

Every bundle declares `supportedRanges`, and a picker-visible bundle also declares `detail.taxonomy` — a brand and a category, each with a grouping `id`, `zh`/`en` labels, and an authored `order`. The labels do not sort into the operators' order, so the order is data. Position within one shelf is a separate `detail.order` (the bundle's own numeric field, distinct from `taxonomy`'s `order`); bundles tied on it fall back to `workflowId`. `scripts/author-template.ts` writes a bundle: `--from-published <images>` measures a finished detail set into page order, pixel sizes, and fixed-page assets, and `--hash <bundle>` rewrites `manifest.json` from the files on disk and loads the result the way the runtime does.

`detail.taxonomy.category` is also the classifier's vocabulary. `resolveCategory` builds its question from the distinct categories the verified catalog currently declares, so a bundle that names a category no classifier has seen extends the question by existing: adding a product line is a template-authoring change, not a code change. A negative verdict recorded before a category existed is re-asked once that category is on offer, so a new shelf is never hidden behind a stale answer.

Explicit `images` or `all` fails when paid slots are disabled. Every range, `main-sku` included, verifies the selected bundle and rejects a range the bundle does not declare; an omitted range still reaches every branch, so a bundle that serves only some of them requires the caller to name one. Conflicting scope/retry fields are rejected. New detail bundles retain completed JPEGs and source/template fingerprints under `<product>/.dsh-images/<workflowId>` until all pages can replace `images/` together. A failed generation or publish preserves the prior set; each page is attempted three times in the same run, and a still-failed page is listed in `failedSlots` without replacing `images/`. Retrying the same sources and template reuses verified pages. Targeted retries against another template or changed sources fail and require a complete set. The Host result reports `recoveryRoot` while pages remain pending; that path does not enter model-visible `job_output`, which carries `publishedRoot` instead.

Paid slots may declare `master: { asset, role }`, where `pose` supplies fold geometry and scenery and `person` also preserves the reference person and clothing. The master precedes the product references; only product references supply the product appearance. `color: hero` keeps a slot on the first product colourway and excludes it from the distribution across the other paid slots. Optional `photo: { left, top, width, height, background, overlay? }` places a contained photograph inside the page, then composites a page-sized overlay; generated images are not cropped in this mode. Master and overlay assets require manifest hashes. Out-of-page regions, unreadable masters and wrong-size overlays fail bundle validation. Fixed pages remain byte-for-byte copies.

The Shomarne / Scarf shelf includes `scarf-original-v1` (Scarf · Original model) and `scarf-new-model-v1` (Scarf · New model), both restricted to `images`. Each publishes thirteen ordered pages: six model photos distribute product colours, while the still life and five details use the primary colour. Original model pages preserve their person masters; new model pages use product references to choose coordinated clothing, hair and scarf styling within each page’s framing, without copying the original outfits or guaranteeing cross-page identity. Page 07 is deliberately copied byte-for-byte from the 62607059 reference, including its existing article number, material and dimensions for every product. Blank masters establish geometry only; product photos supply pattern, weave, labels and fringe, with unclear details requiring visual acceptance.

The experimental `scarf-sweet-model-v1` adds sweet, approachable East Asian adult portraits in a warm studio. Page 01 establishes the person; pages 04/05/08/09/10 use its completed JPEG as their first reference, preserving face and hair while varying poses and coordinated clothing. `identityFrom` names a paid portrait without a master or another identity source; self references, chains, missing pages, and hero-colour slots are rejected. Dependent portraits wait for their source and make no paid request if it fails. Retries reuse the retained source; replacing a published source also selects its dependent portraits. Person references never supply product appearance. Identity similarity remains subject to visual review; the preview illustrates the intended style rather than a guaranteed output.

<a id="config"></a>
## Config

| Key | Default | Meaning |
|---|---|---|
| `sourceRoot` | omitted | Absolute root of product source folders. First `run` fails loud when unset. |
| `detailRoot` | omitted | Absolute root of published 主图/SKU/images trees. First `run` fails loud when unset. |
| `comfyUrl` | omitted | ComfyUI base URL. |
| `comfyTimeoutMs` | `600000` | Per-job ComfyUI budget (ms). |
| `workflowsDir` | packaged `workflows/` | Directory of ComfyUI workflow JSON files. Runtime reads this path, never `process.cwd()`. |
| `gatewayUrl` | omitted | Toolbox gateway base URL for `product_cutout`. |
| `gatewayTokenEnv` | `TOOLBOX_TOKEN` | Environment variable holding the Toolbox gateway token. |
| `gatewayWorkspaceId` | `deepseek-harness` | Tenant id sent as `x-workbench-workspace-id` on every gateway request. |
| `gatewayUserId` | `product-pipeline` | Tenant id sent as `x-workbench-user-id` on every gateway request. |
| `templatesDir` | packaged `templates/` | Directory of template bundles keyed by `workflowId`. Runtime reads this path, never `process.cwd()`. |
| `shadowsDir` | packaged `shadows/hat-ps-shadow-v2.5/` | Pinned calibrated-shadow bundle. Runtime reads this path, never `process.cwd()`. A missing or hash-mismatched package fails at first main compose; each frame then writes WhiteField V1 bytes and records `fallbackReason`. |
| `activeFolders` | `4` | Concurrent product folders; ceiling 4. |
| `perFolderCutouts` | `6` | Cutouts in flight for one folder; ceiling 6. |
| `globalCutouts` | `12` | Cutouts in flight across folders; ceiling 12. |
| `paidSlotConcurrency` | `8` | Paid model slots in flight; ceiling 8. |
| `paidSlotsEnabled` | `true` | Generate paid detail slots. Set false to skip the images branch even when an `imageGeneration` vendor is mounted, e.g. when no MONO_IMAGE credential exists. |
| `testMode` | `false` | Writes `TEST_RESULT.txt` under `detailRoot/<relativePath>/` and returns success without reading originals or calling ComfyUI, `product_cutout`, or `imageGeneration`. Test-only. |
| `timeoutMs` | `3600000` | Whole-run budget (ms). Covers multi-frame Comfy + cutout + paid slots. Not the Workbench 5-minute single paid-slot value. |
| `angleVisionEnabled` | `true` | Whether to call the Ark vision classifier when a filename carries no angle label. |
| `angleVisionBaseUrl` | `https://ark.cn-beijing.volces.com/api/v3` | Ark OpenAI-compatible endpoint (`/chat/completions` appended automatically). |
| `angleVisionModel` | `doubao-seed-2.0-lite` | Main-image angle vision model. |
| `angleVisionApiKeyEnv` | `ARK_API_KEY` | Environment variable holding the Ark API key. |
| `angleVisionMinConfidence` | `0.7` | Keep WhiteField V1 below this vision confidence. |
| `angleVisionTimeoutMs` | `30000` | Per-frame vision call timeout (ms). |
| `angleReferenceRoot` | omitted | Root of `slot1`–`slot6` reference folders (e.g. `…/测试222`); enables local prototype matching when set. |
| `anglePrototypeEnabled` | `true` | Whether to prototype-match before Ark vision. |
| `anglePrototypeMinMargin` | `0.02` | Minimum top1−top2 cosine margin before falling through to Ark. |
| `anglePrototypeMinSimilarity` | `0.75` | Minimum top1 cosine similarity before falling through to Ark. |
| `categoryVisionEnabled` | `true` | Whether `resolveCategory` may classify an unremembered folder through Ark vision. |
| `categoryVisionBaseUrl` | `https://ark.cn-beijing.volces.com/api/v3` | Ark OpenAI-compatible endpoint (`/chat/completions` is appended). Deployments on a plan endpoint must set this to the same URL the angle classifier uses. |
| `categoryVisionModel` | `doubao-seed-2.0-lite` | Vision model for per-folder category classification. |
| `categoryVisionApiKeyEnv` | `ARK_API_KEY` | Environment variable holding the Ark API key. |
| `categoryVisionMinConfidence` | `0.7` | Name no category below this confidence. |
| `categoryVisionTimeoutMs` | `30000` | Per-folder classification budget (ms). |

```yaml
- id: product-pipeline
  name: '@deepseek-ai/dsh-product-pipeline'
  config:
    sourceRoot: /data/product-source
    detailRoot: /data/product-detail
    comfyUrl: !!js process.env.COMFYUI_URL
    gatewayUrl: !!js process.env.TOOLBOX_GATEWAY_URL
    gatewayTokenEnv: TOOLBOX_TOKEN
```

The service injects `imageGeneration`, `attachments`, `sessions`, and `storageDomain` (the last one owns the remembered category verdicts). A composition without those services does not activate it. The opt-in Web conversation overlay lives at [examples/web-cordis/product-pipeline.cordis.yml](../../../examples/web-cordis/product-pipeline.cordis.yml).

<a id="model-experience"></a>
## Model Experience

None, as this Host kernel contributes no model-facing prompt, tool, message, or provider request; the [`tool-product-pipeline`](../tool-product-pipeline) Consumer registers the model-facing `product_set` schema.

#### KV Cache effect

The kernel contributes no model context; paid slots are separate `imageGeneration` requests whose tokens belong to that vendor kernel.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- **Overlay-mounted, not in the default web-app roster** — `dsh-base` and `web-app` do not insert this kernel: its first `run` fails loud without deployment-specific `sourceRoot` / `detailRoot` / `comfyUrl` / `gatewayUrl`. The [Web overlay](../../../examples/web-cordis/product-pipeline.cordis.yml) composes this kernel with the `ui-product-pipeline`, `tool-product-pipeline`, and `tool-video-to-prompt` packages.
- **Background tool is a separate Consumer** — long-running product-set work enters the agent loop only when `tool-product-pipeline` and `jobs` / `tool-jobs` are composed; `/product-set` remains a non-model Remote/slash path.
- **No subject library** — paid slots omit `modelPairId`. A per-slot person master, or a paid portrait named by `identityFrom`, can supply an identity reference; model consistency across slots is not guaranteed.
- **No historical shadow presets** — the kernel loads only `hat-ps-shadow-v2.5`. Older bundles, candidate loaders, and `PRODUCT_MAIN_V2_ENABLED` stay in Workbench.
- **In-process folder/cutout scheduling** — same-article serial plus concurrency ceilings remain inside this kernel; `ctx.jobs` only wraps whole-run admission for the tool Consumer.
- **Category is advisory, never enforced** — `run` and `start` accept any product folder with any template. A classifier that reads a scarf as a cap costs one press of the picker's widening control, not a refused run. There is no manual category override: the verdict is re-asked when the folder's `原图` changes, and `resolveCategory` with `refresh` re-asks on demand.
- **Category verdicts live in a Host domain** — the `product_category` storage domain remembers them, so nothing is written to the product shares and no operator maintains a marker file. A verdict is keyed by the folder's path digest; renaming or moving the folder costs one re-classification. A stored record that no longer satisfies its schema is backed up and skipped rather than failing the open.
- **Stage timing is structured logs** — each `run` writes one JSON line per stage to `console.info` (`kind: product-pipeline.timing`) covering prepare, cutout, Comfy upload/submit/poll (with `queueMs`/`runMs`)/download, WhiteField main/SKU, exclusive-lock wait/hold, and publish. Timing does not enter session events or `job_output`; tests may replace the sink.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

The migration-boundary kernel Agent Note (linked in Summary) owns the planned host-service direction; re-verify the stage timing log lines described here when you change publish or request semantics.

No runtime invariant companion is published; the in-process scheduler is instance-local and is not a session-log event sequence, and each run keeps staging inside that call.

</details>
