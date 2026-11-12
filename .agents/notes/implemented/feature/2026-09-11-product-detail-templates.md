# Agent Note: Product detail templates and recoverable publication

Status: implemented

English | [中文](2026-09-11-product-detail-templates.zh.md)

## Problem

Operators need different detail styles for the same product without paying for unrelated main or SKU generation. Merging individual detail files into an existing directory can mix template styles and retain obsolete pages after a failed generation.

## Decision

The product pipeline accepts an explicit generation range and discovers templates from verified bundles. The browser writes the folder, range, and chosen template into an ordinary composer draft; the existing background tool remains the execution path. Bundle metadata owns page order, geometry, photography, and previews. The legacy template and requests without a range retain their previous behavior. Bundles later gained declared deliverable ranges and brand shelves, so every range now verifies the selected bundle ([shelf decision](2026-09-14-product-template-brand-shelf.md)). The [kernel decision](2026-08-22-product-pipeline-kernel.md) still owns vendor composition, and the [agent-tool decision](2026-08-26-product-pipeline-agent-tool.md) still owns conversation logging.

New templates keep completed pages in a recovery directory identified by the template manifest and source hashes. Only a complete set replaces the published images directory. Targeted retries require the same identity; changing the template or sources requires a full generation. Main, SKU, and detail failures remain independent. Explicit paid ranges fail before generation when paid capability is disabled.

## Alternatives considered

**Merge successful detail pages immediately.** Rejected because switching styles would expose mixed pages and leave obsolete filenames. Keeping the prior complete publication is more useful while a new set is incomplete.

**Hardcode template choices in the browser.** Rejected because every additional style would require a client release, and previews could diverge from the installed bundle.

**Start paid work on selection.** Rejected because the operator must be able to review the draft before sending it through the existing conversational flow.

## Consequences

Successful paid pages survive generation and publication failures, reducing repeat charges. Recovery data consumes disk until publication succeeds or a different source/template identity replaces it. The first two styles cover hats with seven paid pages and three information pages, and now sit on the SHOMARNE baseball-cap shelf. [Installed fixed-master bundles](../../../../packages/media/product-pipeline/README.md#installed-detail-templates) retain reviewed assets and acceptance metadata; new renderer kinds still require Host code. Product fidelity and shot variation require visual review alongside dimensions and asset hashes.
