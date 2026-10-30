---
description: "Generate cloud product main images, local SKU, and detail pages with persistent recovery and independent publication."
kind: "package-reference"
---

# @deepseek-ai/dsh-product-pipeline

English | [中文](README.zh.md)

## Summary

The gateway model policy can independently select the angle classifier; cloud-main whole-product and detail classifiers retain their existing configuration.

Generate product main images from whole-product originals through cloud Image2, while SKU retains the local cutout and WhiteField workflow. Main, SKU, and detail branches publish independently into `detailRoot`. Cloud main requires configured product roots, attachment storage, a vision classifier, and an image vendor; local branches also require ComfyUI and the Toolbox gateway. The [Web overlay](../../../examples/web-cordis/product-pipeline.cordis.yml) mounts the product tools and picker.

## Table of Contents

- [Service](#service)
- [Installed detail templates](#installed-detail-templates)
- [Config](#config)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

<a id="service"></a>
## Service

| Method | Behavior |
|---|---|
| `run(request)` | Generates `main`, `sku`, `main-sku`, `images`, or `all`. `mainBackend` defaults to `cloud`; explicit `comfyui` retains calibrated local main generation. Main/SKU-only ranges do not load detail templates. `workflowId` selects a detail bundle for detail-inclusive ranges. Caller cancellation and one deadline bound all branches. |
| `start(request)` | Persists the frozen request, original hashes, deadline, and activation state before returning a stable `jobId`. `onlyMain` accepts an array of non-empty source file stems; omission or an empty array selects every original, and other values reject before admission. The original Session must have a durable writer and a ready workspace registry. The product-owned provider restores the same logical task and its accepted vendor IDs after restart. |
| `cancel(request)` | Cancels a persistent task owned by the supplied Session, retaining already published deliverables and collecting no further work. |
| `listCandidates(request)` | With configured business folders, an empty request returns navigation metadata without filesystem access; `browseFolder` scans only that configured folder to a bounded depth. Without configured folders, an empty request scans `sourceRoot`. Product folders have an immediate `原图/` child and report whether their mapped output exists. An unconfigured selection fails loud as `invalid-request`; A `sourceRoot`, selected folder, or output root the Host cannot read fails as `root-unavailable` with `reason` `missing`, `denied`, or `unavailable`, and its message names the failure kind without any absolute Host path. |
| `listTemplates(request)` | Returns verified, localized template choices, inline JPEG previews, paid/information page counts, the brand and category shelf each bundle declares, and the ranges it serves. Each choice also returns `previews`, the page-ordered JPEG or PNG sample data URLs for the enlarged preview; a bundle that does not declare `detail.previews` returns its card image as the only sample. Choices come back in authored shelf order, then each bundle's own `order`, then bundle id. Two bundles that label or order one shelf id differently fail the listing. Legacy bundles without a detail design remain callable but are hidden. With `templateNamesFile`, the file's Chinese names replace `name.zh` and appear as `shelfName` on each choice of a renamed shelf. |
| `templateUsage({})` | Returns the configured tenant's template starts, first/last use times (Unix milliseconds), and catalog availability, ordered by descending use count. Current unused templates have zero starts and null times; removed templates retain their counters. |
| `capabilities({})` | Returns the deployment default main backend and cloud model, ZIP download route, and configured upload controls and limits. |
| `commitUpload(request)` | Replaces `<uploadFolder>/<code>/原图/` with one uploaded batch as a unit and returns the product path to select. Rejects an empty, oversized, or duplicate-stem batch, and a product whose set is generating in this Host, without touching the current originals. |
| `discardUpload(request)` | Deletes an unfinished batch; `原图/` stays as it was. |

<a id="installed-detail-templates"></a>
## Installed detail templates

The **Product set** picker lists verified bundles from `templatesDir`, which defaults to the packaged templates. A custom directory supplies its own complete catalog; include the packaged bundle directories there when they must remain available. Select a template, confirm the current product's five parameter fields, and generate through the normal product pipeline. New fixed-master templates are repository bundle work; the [template skill](../../../.agents/skills/dsh-add-product-set-template/SKILL.md) owns preparation and visual acceptance.

`hat-fairwhale-v1` and `scarf-fairwhale-v2` appear in the regular catalog. Both provide nine detail pages through `images` and always include the five-field parameter card with blank values permitted. The older `scarf-fairwhale-experimental-v1` remains callable for historical jobs but is hidden from the picker. The hat’s nine enlarged previews show workbook artwork; the scarf’s show generated replacement-product samples. The hat’s `source-map.json` records workbook row 2 on sheet `周强`, image anchors D2–T2, original prompts, dimensions and source hashes. Runtime prompts remain in `template.json`. The scarf’s `operator-release.json` records the operator’s stable-listing authorization, two complete nine-page runs, matching ZIP checks and exact prompt hashes. It does not assert human page-by-page acceptance or verified physical construction: front/back edge close-ups and actual Fairwhale product claims remain unverified.

Display names can be overridden without touching a bundle, whose `template.json` is sha256-pinned by `manifest.json`. Set `templateNamesFile` to an absolute path of a version 1 JSON document, `{ "version": 1, "templates": { "<workflowId>": { "zh": "…" } }, "shelves": { "<brandId>/<categoryId>": { "zh": "…" } } }`. `listTemplates` re-reads it on every call, so edits apply without a restart: a template entry replaces `name.zh`, and a shelf entry becomes the Chinese `shelfName` heading of that brand and category (`brand` and `category` stay as declared). English names are never overridden, and entries for absent templates or shelves are ignored. A missing file means no overrides. An unreadable, non-JSON or schema-invalid file, including an unknown field, fails the listing with an actionable message instead of silently listing the original names; repair or delete the file to recover.

Installed `managed-*` bundles and their acceptance records remain readable. The picker lists managed versions selected by `.managed-active.json`; retained versions remain callable by `workflowId` for running jobs. Managed PNG bundles validate their accepted model, prompt hashes, asset hashes, and fixed pixels; existing JPEG bundles keep their format. A changed model, prompt, or asset needs fresh runtime samples and visual acceptance before a new version is installed. Direct image-generation samples do not establish acceptance of the product pipeline.

On a Host with a Connection, the kernel mounts authenticated download and optional upload routes. `GET|HEAD /api/product-pipeline/download?relativePath=` streams the product's published `主图/`, `SKU/`, `images/`, and top-level files as a stored ZIP; recovery records, publish stages, and backups are excluded, and an unpublished product answers 404. With `uploadFolder` set, `POST /api/product-pipeline/upload?code=&uploadId=&name=` streams one JPG/JPEG/PNG into the hidden batch folder `<code>/.upload-<uploadId>/`; oversized files are cut off with 413 and leave nothing behind. Route errors name validation reasons only, never Host paths.

Cloud main admits each original attachment before classification. Only whole-product photographs proceed automatically; detail photographs are excluded, and uncertain sources require explicit `onlyMain` confirmation. Source hashes and classifier identity cache the decision. Each eligible source requests one 1:1 image from `cloudMainModel` (default `gpt-image-2-vip` at the `cloudMainImageSize` 2K tier), saves a `cloudMainOutputSize` (default 1440×1440) PNG, and requires visual acceptance of shadow, logo, seams, texture, colour, and silhouette. Generative refinement does not guarantee pixel identity. Required Session events retain the actual model, prompt, source hash, and attachment before model use; settlement records branch results and verified publications.

Product sets are not subject to account model allowlists or daily image quotas: the Host does not consult `entitlementPolicy`, so any model the cloud generator accepts may be configured. Async task IDs are committed before polling. Lost acceptance without a task ID becomes unknown and requires checking the original vendor task before manual retry. When the vendor itself reports an accepted task as failed, the original gets up to `cloudMainFailedTaskRetries` replacement tasks after `cloudMainFailedTaskRetryDelayMs`; each replacement repeats the owner check, model-input log, and checkpoint of a fresh submission, and no replacement starts once the delay would pass the job deadline. Every failed task is kept in the checkpoint's `failureLog` with its vendor message and raw JSON failure body, and a final failure reports how many retries ran. Jobs frozen before these fields existed never retry. ComfyUI recovery reuses known prompt IDs; missing queue and history become unknown. Deadlines never restart, and published output hashes remain available after failure or cancellation.

The original owner can read a terminal product result through `job_output` again after a restart. The persisted read marker does not remove the result; completion notices have a separate acknowledgement after Session delivery.

Template usage is stored in the `product_template_usage` domain, keyed by `gatewayWorkspaceId` and `workflowId`; configure a distinct workspace id for each tenant. Every validated production run that includes detail pages records one start after acquiring a folder slot, before generation, even if generation later fails or is cancelled. A manual detail-page retry counts as another start; automatic page retries do not. Previews, main/SKU-only runs, requests rejected or cancelled before admission, and `testMode` do not count. New catalog templates need no statistics configuration. Collection begins with this feature and does not reconstruct older usage. Recording and querying require `storage-domain` and its provider; unavailable storage rejects the operation before generation. Counters share the configured storage instance and do not aggregate separate deployments.

Product facts come from the request's five-field `parameters` snapshot; generation reads no history and infers no facts. Hat V2 templates replace the fixed size page with local text layout: blank rows are hidden, all blank or omitted parameters skips the page, and oversized text rejects without truncation. V1 bundles remain callable by id; the picker shows successors. Detail recovery fingerprints include parameters, so changed facts require a complete detail run; complete publication removes the previous parameter page. `parameterHistory` reads one product by `relativePath` or restricts listings to the first-level `brandFolder` under sourceRoot, including its business folders and excluding other brands; products outside that folder and non-first-level folders are refused; omitting both fields lists the current sourceRoot and `saveParameters` stores changed full snapshots, including clearing. Confirmation saves independently of generation success. History operations require `storage-domain` and a storage provider, fail explicitly when unavailable, and share that storage instance's visibility.

SVG overlays, parameter values, layout titles, captions, and text brand marks are rasterized with the packaged Source Han Sans CN faces in `fonts/` (Light 300, Regular 400, Medium 500, Bold 700). Each process writes a fontconfig file that lists only that directory into a private temporary directory, then starts a renderer child with that file already set, before the child initializes fontconfig; the child does not load host font files, the parent environment stays unchanged, an idle child does not keep the process running, and a stop signal removes that directory. Latin text uses the same faces. Bold text uses Bold, body text uses Regular, light text uses Light, and weight 500 uses Medium. A missing face or an unwritable temporary directory fails before the first paid image request and is not retried, and a font failure while a page is composed stops the remaining pages before another paid request.

There is no `modelPairId` and no UI `folderId`. Missing `comfyUrl` and `gatewayUrl` do not fail plugin load. The ComfyUI client (`src/comfyui.ts`) and Toolbox `product_cutout` client (`src/cutout.ts`) fail loud on first use when `comfyUrl`, `gatewayUrl`, or the env named by `gatewayTokenEnv` is unset. Every gateway request sends `x-toolbox-token` plus the Workbench tenant headers `x-workbench-workspace-id` / `x-workbench-user-id` (`gatewayWorkspaceId` / `gatewayUserId`; the gateway rejects requests without them). Packaged workflow JSON lives in `workflows/`; the hat template bundles live in `templates/` (`hat-62604171-v2/`, `hat-closeup-ulzzang-v2/`, `hat-it-street-style-v1/`, `hat-heart-u-v2/`, `hat-rainbow-v2/`, `hat-s-mark-v2/`, `hat-k-street-v2/`); the calibrated main preset lives in `shadows/hat-ps-shadow-v2.5/` (`manifest.json` plus `regression/` PNGs). Config `workflowsDir`, `templatesDir`, and `shadowsDir` default to those packaged directories and never read `process.cwd()`. There is no `mainImageVersion` request field and no V1 product switch. Paid slots map photograph dimensions onto the closed `imageGeneration` aspect-ratio set; pages without an explicit photo region cover-fit the JPEG to the slot pixels. Paid detail slots explicitly request `gpt-image-2`; this choice is local to the product pipeline and leaves the shared image-generation default unchanged.

The picker shows `hat-closeup-ulzzang-v2` (“Young Adults 25–40”) and `hat-it-street-style-v1` (“Street Style · Women & Men”) as stable templates in the SHOMARNE / IT baseball-cap shelf. The existing `hat-closeup-ulzzang-v2` serves detail pages and complete sets; a complete set runs the selected main backend and local SKU and uses this template for its detail pages. Its four paid portrait pages use the four supplied prompt paragraphs verbatim as their page framing; product-reference fidelity and output geometry are added by the prompt assembler. The remaining experimental cap and scarf templates are available in the collapsed Beta section. The two removed close-up and lookbook bundles are not listed or callable. All detail bundles retain their authored page order and fixed information pages; the legacy `hat-62604171-v2` remains callable with eleven pages.

`hat-it-street-style-v1` serves detail pages and complete sets with six independent adult portraits in workbook detail order: three women, then three men. Pages 01–03 and 06 are 1086×1448, while pages 04–05 are 1254×1254. Page 09 combines the existing 790×688 care artwork with 610 pixels of current-product colourway tiles; page 10 composes current-product detail photos or the existing fallback into 790×1026. The six page-framing paragraphs match the workbook and `source-map.json` verbatim, including placeholders; the prompt assembler adds product-reference constraints outside those paragraphs. The six unmodified source images document style and are not generation references. Current product photos alone determine cap colour, lettering, embroidery, construction and material; product logos and woven labels are preserved as product details, not removed as page text or watermarks. Actual generated fidelity requires visual acceptance.

`scarf-universal-v1` is the stable Scarf · Universal entry on the Universal / Scarf shelf and serves `images` only. Its ten ordered pages contain four winter cabin/snow portraits, one still life, four fabric/fringe details, and a local 790×730 parameter card. `source-map.json` pins workbook cells to page ids and JPEG suffixes; page 10 comes from suffix `_08`, not file sorting. Cropped styling references supply the person, pose, scene and light; current product photos alone supply colour, weave, fringe and labels. Fixed overlays supply headings, borders and the white divider on page 09. Photographs preserve visible logos, brand lettering and woven labels from current product photos; the prohibition on added page text and watermarks does not remove these product details. Sample brands, codes, material and performance claims are excluded from output copy. `detail.parameterPage.alwaysPresent` retains page 10 and all five labels with missing values left blank; the picker cannot disable it. The parameter artwork preserves the original background, heading, labels and note; only the five value regions are filled. Each value must fit its fixed row; multiline or oversized text rejects before generation. Facts are rendered locally and are not sent to the image model. Reference fidelity and actual product details require authorized visual acceptance before production use.

`scarf-pierre-cardin-v1` is the stable entry on its own Pierre Cardin / Scarf shelf and serves `images` only. It publishes nine model pages in workbook cell order E2–U2 and a tenth 790×730 parameter page drawn locally from the operator-confirmed fields, kept even when those fields stay blank. The page uses the parameter artwork, so each value is a single line in the fixed 240px value column (28px type, 43px rows): leading and trailing whitespace is trimmed and CRLF becomes LF. A value that contains a line break, or whose width exceeds 240px (estimated as 1em per non-ASCII character and 0.55em per printable ASCII character), is rejected with `parameter <field> exceeds page capacity` before generation, and the rendered width is checked again when the page is composed. Values are never wrapped, shrunk or truncated, and blank values stay blank. `source-map.json` retains each page’s image anchor, stacked drawing relationships and original prompt text; the nineteen workbook images remain archival. Each paid photograph uses a neutral styling master derived from its workbook photograph and current product photographs from the selected colourway. The masters guide the source faces, clothing, wrap geometry and folds; pages 01 and 05 shorten the tails to leave room for complete product fringe, and page 02 keeps a full-page fabric photograph. Pages 01 and 06 crop only the product references to the measured article extent with 4% source-frame padding; their person masters stay full frame. All nine pages use `photo.fit: cover` to fill their photograph regions; an omitted fit still uses `contain`. Fixed PNG overlays retain page wording and Pierre Cardin marks, including the workbook’s material and performance statements. Page 01 places its heading and mark in a sparse overlay; page 05 uses a complete generated portrait. These fixed statements can differ from the operator-confirmed product facts and require review before publication. The template sets `promptProductFacts` so changes to confirmed fields invalidate recovered images. Nonblank operator-confirmed code, brand, name, material and size enter each paid prompt as product facts; appearance and woven labels visible in a page’s crop come from the current product photos, and blank fields are not inferred by the model. The picker preview illustrates the workbook sample; generated output still needs visual acceptance for pose and product details.

Every bundle declares `supportedRanges`, and a picker-visible bundle also declares `detail.taxonomy` — a brand and a category, each with a grouping `id`, `zh`/`en` labels, and an authored `order`. The labels do not sort into the operators' order, so the order is data. Position within one shelf is a separate `detail.order` (the bundle's own numeric field, distinct from `taxonomy`'s `order`); bundles tied on it fall back to `workflowId`. `scripts/author-template.ts` writes a bundle: `--from-published <images>` measures a finished detail set into page order, pixel sizes, and fixed-page assets, and `--hash <bundle>` rewrites `manifest.json` from the files on disk and loads the result the way the runtime does. `--hash` refuses a `template.json` that holds CRLF, because Git commits that file as LF and a digest of the CRLF bytes is stale in the commit that records it.

Explicit `images` or `all` rejects when paid detail slots are disabled. Detail-inclusive ranges validate template support; main/SKU-only requests need no detail bundle. Conflicting range and retry fields reject. Detail recovery retains verified JPEG or PNG pages under `<product>/.dsh-images/<workflowId>` and replaces `images/` only when all requested pages are complete; failures preserve the previous set. Outside candidate review, each detail page has up to three attempts. Changed originals, parameters, or templates require a complete detail run. Recovery paths remain Host-only.

Paid slots may declare `master: { asset, role }`, where `pose` supplies fold geometry and scenery and `person` also preserves the reference person and clothing. The `hat` role preserves the original people, clothing, scene and lighting while replacing the neutral hat from actual product photos; it retains hat, hair, ear and finger occlusions and does not invent construction absent from those photos. The master precedes the product references; only product references supply the product appearance. Pages explicitly marked `person: false` also receive classified macro photographs nearest to the selected colourway, after its whole-product photographs and within the vendor reference limit; portrait pages retain their whole-product references. Named `x_N` detail shots remain local detail-layout inputs and are not appended here. `color: hero` keeps a slot on the first product colourway and excludes it from the distribution across the other paid slots. Optional `photo: { left, top, width, height, background, overlay? }` places a contained photograph inside the page, then composites a page-sized overlay; generated images are not cropped in this mode. Master and overlay assets require manifest hashes. Out-of-page regions, unreadable masters and wrong-size overlays fail bundle validation. Fixed pages remain byte-for-byte copies.

Fixed PNG bundles may declare `detail.tiledPages[slot]` with an artwork asset, bounded `area`, and `gapX`/`gapY`. The local renderer places every actual colorway inside that area using prepared foregrounds; missing or extra foregrounds reject. PNG validation requires `source-XX.png` and checks fixed pixels outside photo overlay holes, color display areas, or the five parameter value rows. Parameter cards remain local, preserve blank values, and reject oversized values before paid generation.

`master.padToAspectRatio: true` centers the original master on a white canvas matching the selected standard image ratio without stretching the page. Only the master is padded; product references stay unchanged. Returned images must match that ratio within one-pixel rounding, then resize to the canvas and crop back to the original page. Omitting the flag or setting it to `false` retains the existing prompt and rendering.

Host-only `templateReview` admits one unsigned, unlisted beta candidate with a non-`managed-` workflow id. It requires explicit absolute private `sourceRoot`, `detailRoot` and `templatesDir`; the packaged catalog and `testMode` are rejected. Normal product requests and parameter forms stay unchanged. Candidate requests use durable `start` with explicit `range: images`. An initial `onlySlots` selection retains real partial pages in private recovery storage; `images/` is replaced only after the complete template set exists. Sampling does not install or approve the template.

`templateReview` requires `workflowId`, a stable `campaignId`, `paidLimit` and `priorPaidSubmissions`. Its durable budget counts earlier submissions, failures and unknown outcomes across candidate revisions. A manifest-only revision reuses the latest matching sample when workflow, ordered source hashes, optional `sampleKey` and full vendor-request hash match; the exact current key takes priority. Reuse adds no reservation, and failed or unknown samples remain terminal. Changed vendor inputs or sources require a new reservation. Accepted tasks resume their original task instead of resubmitting. After the original collection deadline, recovery makes one result query and bounds any image download by a fresh configured timeout; a pending or unconfirmed response retains the task ID and fails without further polling. Review pages never retry failed generation automatically. Real cutout and image-generation providers must be reachable to complete sample acceptance.

The repository-only [Fairwhale scarf review overlay](../../../examples/web-cordis/product-pipeline-fairwhale-scarf.cordis.yml) exposes [its unsigned nine-page candidate](../../../examples/product-template-review/templates/scarf-fairwhale-v1/template.json) through the normal product-set picker. Set absolute private `PRODUCT_REVIEW_SOURCE_ROOT` and `PRODUCT_REVIEW_DETAIL_ROOT`, and point `PRODUCT_REVIEW_TEMPLATES_DIR` at this checkout's `examples/product-template-review/templates`; launch `pnpm dsh web --patch examples/web-cordis/product-pipeline-fairwhale-scarf.cordis.yml`. Select **Mark Fairwhale · Scarf (Review)** and detail pages. All five parameter fields may stay blank. The isolated campaign allows 16 new submissions after 27 earlier direct ImageGen calls; the [review record](../../../examples/product-template-review/scarf-fairwhale-review.json) retains unresolved edges, detail accuracy and fixed product claims. This candidate is absent from the production catalog and published package; real samples and human acceptance remain required.

The Shomarne / Scarf shelf includes `scarf-original-v1` (Scarf · Original model) and `scarf-new-model-v1` (Scarf · New model), both restricted to `images`. Each publishes thirteen ordered pages: six model photos distribute product colours, while the still life and five details use the primary colour. Original model pages preserve their person masters; new model pages use product references to choose coordinated clothing, hair and scarf styling within each page’s framing, without copying the original outfits or guaranteeing cross-page identity. Page 07 is deliberately copied byte-for-byte from the 62607059 reference, including its existing article number, material and dimensions for every product. Blank masters establish geometry only; product photos supply pattern, weave, labels and fringe, with unclear details requiring visual acceptance.

`hat-k-street-v2` uses one East Asian adult woman across pages 01 and 03–08. Page 01 establishes a clearly visible face in a warm studio; each later portrait uses its completed JPEG as the first person reference and places current-colour product photos afterward. The pages vary between studio, urban left profile, café right three-quarter view, close-up, and street styling. Only the product photos supply cap colour, original embroidery, and construction. Pages 02, 09, and 10 reuse the existing fixed information, care/tiled display, and photographed detail assets. Identity similarity, cap colour, and embroidery still need visual acceptance.

The experimental `scarf-sweet-model-v1` adds sweet, approachable East Asian adult portraits in a warm studio. Page 01 establishes the person; pages 04/05/08/09/10 use its completed JPEG as their first reference, preserving face and hair while varying poses and coordinated clothing. `identityFrom` names a paid portrait without a master or another identity source; self references, chains, missing pages, and hero-colour slots are rejected. Dependent portraits wait for their source and make no paid request if it fails. Retries reuse the retained source; replacing a published source also selects its dependent portraits. Person references never supply product appearance. Identity similarity remains subject to visual review; the preview illustrates the intended style rather than a guaranteed output.

<a id="config"></a>
## Config

| Key | Default | Meaning |
|---|---|---|
| `sourceRoot` | omitted | Absolute root of product source folders. First `run` fails loud when unset. |
| `browseFolders` | `[]` | Ordered two-segment brand/business paths below `sourceRoot`. Only these folders are scanned and accepted for runs; empty keeps the flat picker. |
| `detailRoot` | omitted | Absolute root of published 主图/SKU/images trees. First `run` fails loud when unset. |
| `outputFolderLayout` | `relative` | `relative` publishes below the source-relative path. `flat` requires `browseFolders` and publishes each product directly below `detailRoot` as its code or code plus variant; a second source with the same output name is rejected before generation. |
| `flatOutputSuffix` | `-AI` | Suffix appended to every output folder name under the `flat` layout (code `XM123` publishes to `XM123-AI`); an empty string keeps the bare code. Values containing `\`, `/`, or `:` are rejected at load. |
| `uploadFolder` | omitted | One of `browseFolders` that receives browser-uploaded originals as `<code>/原图/`. Set it on Hosts that cannot mount the shared source drive; omitted keeps originals read-only from `sourceRoot` and the upload route unmounted. |
| `maxUploadBytes` | `52428800` | Per-file upload ceiling in bytes (50 MiB). |
| `maxUploadFiles` | `60` | Originals accepted in one uploaded batch. |
| `mainBackend` | `cloud` | Default main route: cloud or comfyui. |
| `cloudMainModel` | `gpt-image-2-vip` | Cloud main vendor model. |
| `cloudMainImageSize` | `2K` for `gpt-image-2-vip`, otherwise unset | Vendor size tier (`1K`/`2K`/`4K`) sent with each new cloud main request. |
| `cloudMainQuality` | `medium` for `gpt-image-2-vip`, otherwise unset | Vendor compute-quality tier sent with each new cloud main request. |
| `cloudMainOutputSize` | `1440` | Square edge in pixels of the saved cloud main PNG. |
| `cloudMainFailedTaskRetries` | `2` | New cloud tasks submitted per original after the vendor reports one as failed; `0` disables the retry. |
| `cloudMainFailedTaskRetryDelayMs` | `10000` | Wait in milliseconds before each such retry. |
| `cloudMainPromptVersion` | `cloud-reference-v1` | Frozen cloud prompt identity. |
| `cloudMainPrompt / cloudMainHatPrompt` | packaged prompts | General and hat refinement instructions. |
| `cloudMainConcurrency` | `2` | Concurrent cloud main slots; maximum 8. |
| `cloudMainReferenceMaxEdge` | `2000` | Reference JPEG maximum edge. |
| `cloudMainReferenceJpegQuality` | `95` | Reference JPEG quality. |
| `cloudMainSourceVisionMaxTokens` | `256` | Whole-product classification output budget. |
| `cloudMainClassificationVersion` | `whole-product-v1` | Cache identity for source eligibility. |
| `comfyUrl` | omitted | ComfyUI base URL. |
| `comfyTimeoutMs` | `600000` | Per-job ComfyUI budget (ms). |
| `workflowsDir` | packaged `workflows/` | Directory of ComfyUI workflow JSON files. Runtime reads this path, never `process.cwd()`. |
| `gatewayUrl` | omitted | Toolbox gateway base URL for `product_cutout`. |
| `gatewayTokenEnv` | `TOOLBOX_TOKEN` | Environment variable holding the Toolbox gateway token. |
| `gatewayWorkspaceId` | `deepseek-harness` | Tenant id sent as `x-workbench-workspace-id` on every gateway request. |
| `gatewayUserId` | `product-pipeline` | Tenant id sent as `x-workbench-user-id` on every gateway request. |
| `templatesDir` | packaged `templates/` | Directory of template bundles keyed by `workflowId`. Runtime reads this path, never `process.cwd()`. |
| `templateNamesFile` | omitted | Absolute path of the version 1 JSON document that renames template cards and picker shelves (Chinese only). Re-read on every `listTemplates` call; a missing file means no renames and a malformed one fails the listing. Never modifies template bundles. |
| `templateReview` | omitted | Private Host candidate sampling with required `workflowId`, `campaignId`, `paidLimit` and `priorPaidSubmissions`; requires isolated explicit roots. |
| `shadowsDir` | packaged `shadows/hat-ps-shadow-v2.5/` | Pinned calibrated-shadow bundle. Runtime reads this path, never `process.cwd()`. A missing or hash-mismatched package fails at first main compose; each frame then writes WhiteField V1 bytes and records `fallbackReason`. |
| `activeFolders` | `4` | Concurrent product folders; ceiling 4. |
| `perFolderCutouts` | `6` | Cutouts in flight for one folder; ceiling 6. |
| `globalCutouts` | `12` | Cutouts in flight across folders; ceiling 12. |
| `paidSlotConcurrency` | `8` | Paid model slots in flight; ceiling 8. |
| `paidSlotsEnabled` | `true` | Generate paid detail slots. Set false to skip the images branch even when an `imageGeneration` vendor is mounted, e.g. when no MONO_IMAGE credential exists. |
| `testMode` | `false` | Writes `TEST_RESULT.txt` under the resolved output folder and returns success without calling ComfyUI, `product_cutout`, or `imageGeneration`. Test-only. |
| `timeoutMs` | `3600000` | Whole-run budget (ms). Covers multi-frame Comfy + cutout + paid slots. Not the Workbench 5-minute single paid-slot value. |
| `angleVisionEnabled` | `true` | Whether to call the DeepSeek vision classifier when a filename carries no angle label. |
| `angleVisionBaseUrl` | `https://api.deepseek.com` | OpenAI-compatible endpoint (`/chat/completions` appended automatically). |
| `angleVisionModel` | `deepseek-flash` | Main-image angle vision model. |
| `angleVisionApiKeyEnv` | `DEEPSEEK_API_KEY` | Environment variable holding the DeepSeek API key. |
| `angleVisionMinConfidence` | `0.7` | Keep WhiteField V1 below this vision confidence. |
| `angleVisionTimeoutMs` | `30000` | Per-frame vision call timeout (ms). |
| `angleVisionDisableThinking` | `false` | Send `thinking: {type: "disabled"}` on whole-product and hat-part classifier requests. Turn on for DeepSeek reasoning models such as `deepseek-flash`, whose reasoning otherwise consumes `cloudMainSourceVisionMaxTokens` and leaves an empty answer. |
| `angleReferenceRoot` | omitted | Root of `slot1`–`slot6` reference folders (e.g. `…/测试222`); enables local prototype matching when set. |
| `anglePrototypeEnabled` | `true` | Whether to prototype-match before vision. |
| `anglePrototypeMinMargin` | `0.02` | Minimum top1−top2 cosine margin before falling through to vision. |
| `anglePrototypeMinSimilarity` | `0.75` | Minimum top1 cosine similarity before falling through to vision. |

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

The service injects `imageGeneration`, `attachments`, and `sessions`. A composition without the first two services does not activate it. The opt-in Web conversation overlay lives at [examples/web-cordis/product-pipeline.cordis.yml](../../../examples/web-cordis/product-pipeline.cordis.yml); [product-pipeline-cloud.cordis.yml](../../../examples/web-cordis/product-pipeline-cloud.cordis.yml) is its upload-and-download variant for Hosts without the shared drive, with ComfyUI and the cutout gateway reached through a loopback tunnel.

Paid photograph slots marked `person: true` include the skin-texture instruction “可见毛孔、细微雀斑、毛孔质感、肤色不均” once; omitted or false excludes this addition. Packaged templates mark person photographs explicitly and leave still life and fabric details unmarked.

Automatically detected hat detail crops are classified by part and placed left-to-right, top-to-bottom as brim, front decoration, rear strap, and crown; the banner reuses the crown. This uses the frozen `angleVision*` endpoint, credentials, confidence threshold and timeout, plus `cloudMainSourceVisionMaxTokens` and the cloud reference image settings. Each candidate adds one logged vision request. Missing or unreliable parts fail only the detail page and require suitable originals or explicit `x_1`–`x_4` names. Named `x_N` shots keep numeric order, use the first four, and bypass part classification. When no automatic crops exist, whole-product fallback remains available.

<a id="model-experience"></a>
## Model Experience

Indirectly, through `tool-product-pipeline`; the kernel records cloud model inputs, while consumers render conversation tools and results.

#### KV Cache effect

Cloud main prompts and reference attachments are separate model inputs; the Session retains them for replay. The owning tool schema and completion output contribute to the conversation context.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- **Overlay-mounted, not in the default web-app roster** — `dsh-base` and `web-app` do not insert this kernel: each selected branch requires its deployment-specific roots and vendor configuration. The [Web overlay](../../../examples/web-cordis/product-pipeline.cordis.yml) composes this kernel with the `ui-product-pipeline`, `tool-product-pipeline`, and `tool-video-to-prompt` packages.
- **User-mounted output drives** — a Host process can write to a mounted drive only from a Windows logon session that can access it. If the client unmounts the drive, listing or publishing fails; its cache directory is not a replacement output root.
- **One shared upload folder** — every operator of an upload Host writes into the same `uploadFolder`, so uploading an existing code replaces its originals for everyone, as on the shared drive. Uploaded originals and published sets are never pruned.
- **GPU exclusivity is per Host** — the WhiteField lock that drains cutouts first lives in this process. Two Hosts sharing one ComfyUI and cutout gateway (for example a LAN Host and a tunnelled cloud Host) do not see each other's work and can overlap on that GPU.
- **Background tool is a separate Consumer** — long-running product-set work enters the agent loop only when `tool-product-pipeline` and `jobs` / `tool-jobs` are composed; Remote `start`/`cancel` stay on a non-model path.
- **No subject library** — paid slots omit `modelPairId`. A per-slot person master, or a paid portrait named by `identityFrom`, can supply an identity reference; model consistency across slots is not guaranteed.
- **No historical shadow presets** — the kernel loads only `hat-ps-shadow-v2.5`. Older bundles, candidate loaders, and `PRODUCT_MAIN_V2_ENABLED` stay in Workbench.
- **Process-local scheduling** — folder and GPU limits coordinate one Host. Durable task state belongs to the product provider; multiple Hosts must not open the same product-job store concurrently.
- **Stage timing is structured logs** — each `run` writes one JSON line per stage to `console.info` (`kind: product-pipeline.timing`) covering prepare, cutout, Comfy upload/submit/poll (with `queueMs`/`runMs`)/download, WhiteField main/SKU, exclusive-lock wait/hold, and publish. Timing does not enter session events or `job_output`; tests may replace the sink.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

Reloading jobs or Session projections reconnects the existing product executor. Reloading storage suspends execution, closes owned domains, and reopens persistent records before recovery. Archived owners are cancelled without collecting vendor work; archive cancellation suppresses notices while retaining readable results.

Product jobs use one persistent store and one active executor per provider. Staging is retained across suspension and removed only after terminal metadata commits.

`start()` copies request fields, including parameters and retry selections, when called. Admission then runs serially per owning Session through durable input, registry capacity check, and activation. Concurrent requests from one owner therefore see the preceding job's confirmed capacity state; a rejected preadmission remains queryable by its stable job ID and is settled before the next request proceeds.

</details>
