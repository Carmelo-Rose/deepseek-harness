# Agent Note: Product-pipeline browse folders and flat output layout

Status: implemented

English | [中文](2026-09-29-product-pipeline-browse-folders-and-flat-output.zh.md)

## Problem

The [candidate listing](2026-08-26-product-pipeline-agent-tool.md) walked every folder under `sourceRoot` and published each product below `detailRoot/<source-relative path>`. The deployed source root holds every brand and business folder side by side (`型麦-得物-品牌/【原图】-待制作`, `IT-GZO-品牌/【IT-帽子】`, `马克华菲-品牌/【原片-待制作】`), so the picker opened one flat list mixing brands the operator never runs for that session.

The output side mismatched the reviewers' directory. Their export root is one shared folder whose children are product folders (`PRODUCT_DETAIL_ROOT` in [the deployment example](../../../../examples/web-cordis/product-pipeline.env.example)), so `detailRoot/<品牌>/<业务>/<货号>` nests a tree nobody opens and adds three levels to reach a finished set.

Product codes also repeat across brands, and one code carries variants (`XM2606011/普通版`, `PD62607026/PD62607026-1`). One flat output name per product therefore has to stay unique and keep its variant readable.

## Decision

Two Config fields on the [kernel](2026-08-22-product-pipeline-kernel.md) carry the change. `browseFolders` (default `[]`) lists ordered two-segment `品牌/业务` paths below `sourceRoot`. `outputFolderLayout` is `relative` (default) or `flat`. `resolveBrowseFolders` refuses an entry that is not exactly two non-empty segments, that carries `.`, `..`, `\`, or `:`, or that repeats another entry, and `resolveConfig` refuses `flat` without `browseFolders`; both stop the plugin load instead of the first run.

`listCandidates` returns the configured folders beside the candidates, and `ProductPipelineListCandidatesValue.browseFolders` carries them to the client. With folders configured, the request names one of them: an omitted `browseFolder` returns `browseFolders` and an empty candidate list without reading the filesystem, and a folder outside the configured set is refused as `invalid-request`. A selected folder resolves inside `sourceRoot`, requires a directory — a missing or non-directory selection fails that listing — scans it to the same bounded depth, and prefixes each hit with its folder, so `ProductPipelineCandidate.relativePath` stays rooted at `sourceRoot`. With no configured folder, an empty request keeps the whole-root scan.

`outputFolderLayout: 'flat'` publishes each product directly below `detailRoot` under `flatProductOutputName`: the first segment of the path below its business folder, then every following segment appended with `-` unless that segment already starts with the accumulated name, so `XM2606011/普通版` becomes `XM2606011-普通版` and `PD62607026/PD62607026-1` keeps `PD62607026-1`. `relative` keeps publishing at `品牌/业务/<source-relative path>`, which for a configured folder is the source-relative path itself. Both layouts resolve the published mark through the same mapping, and `flat` reads the output root directly so it can mark products whose folder already exists.

`run` and `startJob` both resolve their folders through `resolveRunFolders`. With folders configured, a request outside every configured folder, or one whose segments carry `.`, `..`, `\`, or `:`, is refused as `invalid-request`. In `flat`, `run` then walks every configured folder for candidates that map to the same output name and refuses with the owning path when another source claims it, and refuses a selection with no `原图/` directory.

The panel shows that tree instead of the flat list: brands first, then one brand's business folders, then that folder's product codes. Back returns one level, focus moves to the first row of the level it enters, search filters only the visible level, and a business folder with no eligible product shows the empty state. The chip and the footer strip the brand/business prefix from the displayed code, while the draft keeps the full source-relative path the Host requires. The browser caches codes per business folder and caches the template catalog for the page lifetime, the panel's refresh controls reread the current folder or the templates, and a scan that finishes after the operator has left its folder is discarded.

## Alternatives considered

**Group in the browser and keep the whole-root scan.** Rejected: a request would still name any folder under `sourceRoot`, and `flat` needs each selection below a known business folder to compute its output name and to find the sources competing for it.

**Derive the flat name from the last path segment.** Rejected: two brands can hold the same product code, and a variant label must survive; the last segment alone either collides or drops the code.

**Merge two sources that map to one flat output folder.** Rejected: both would write one published tree and silently mix its pages, so `run` refuses the second source before generation.

**Make the export root a per-brand folder and keep the relative layout everywhere.** Rejected: the reviewers' root is shared across brands and its children are product folders, so fitting the relative tree would need one output root per brand plus a mapping the operator maintains.

**Accept any depth in `browseFolders`.** Rejected: the panel reads its two levels from the two-segment form — brands from the first segment, business folders from the second — so a deeper entry would need a level the panel does not model.

## Consequences

`browseFolders` is both the picker tree and the accepted run scope: a folder added to the picker is immediately runnable, and a source outside it becomes unrunnable through every entry.

One flat output folder stays reachable from several sources, so `run` walks every configured folder before generation to detect the collision. `startJob` validates the request only, so a collision started through a job surfaces as a failed `productPipeline/job-end` instead of `invalid-request`.

Publishing in `flat` needs the output drive mounted in the Host's Windows logon session. An unavailable drive fails the scan of the selected folder while brand and business navigation still open, and the client's cache directory is not an output root.

`relative` stays the default, so a deployment keeps its published tree until the overlay sets `flat`. `ProductPipelineListCandidatesValue` gained `browseFolders`, so every Remote consumer reads the catalog object rather than a bare candidate array.

## Testing

`packages/media/product-pipeline/tests/candidates.spec.ts` pins `flatProductOutputName`, including the variant that already carries its code prefix. `packages/media/product-pipeline/tests/product-pipeline-remote.spec.ts` lists configured folders, returns navigation metadata while both drives are gone, scans only the selected business folder, refuses an unconfigured `browseFolder`, runs a nested variant into one flat folder, watches its published mark turn true, rejects a second source claiming the same output name, and reports an unavailable output drive as `invalid-request`. `packages/media/product-pipeline/tests/product-pipeline.spec.ts` rejects an unsafe `browseFolders` entry and `flat` without folders at load. `packages/media/ui-product-pipeline/tests/product-pipeline.client.spec.tsx` drives brand to business folder to product code, the focus move, the back control, the per-folder empty state, the per-folder and template caches with their forced refresh, and a scan that resolves after the operator leaves its folder; `packages/media/ui-product-pipeline/tests/loader-composition.client.spec.tsx` covers the same flow through a real Loader composition.