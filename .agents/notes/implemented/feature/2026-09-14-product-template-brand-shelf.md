# Agent Note: Product template brand shelves and declared ranges

Status: implemented

English | [中文](2026-09-14-product-template-brand-shelf.zh.md)

## Problem

Operators pick a detail template from one flat list of styles, but they think in blocks: 型麦 baseball caps, 型麦 scarves, 名创 baseball caps. Nothing in a bundle records which brand or category it serves — `category` and `categoryLabel` are parsed and never read — so the picker cannot group and cannot order the blocks the way the business does.

A scarf compounds this. Scarves need detail pages only: main images are produced elsewhere, and this pipeline's main branch is calibrated for caps through `shadows/hat-ps-shadow-v2.5` and the approved cap angle slots, so running it for a scarf publishes unusable frames. A bundle had no way to say which deliverables it serves, and the picker offered all three regardless.

Authoring a bundle to fill a new shelf also required computing every file's SHA-256 by hand, because `manifest.json` pins them and no tool wrote it.

## Decision

A picker-visible bundle declares `detail.taxonomy`: a brand and a category, each carrying a grouping `id`, `zh` and `en` labels, and an authored `order`. `listTemplates` sorts by brand order, then category order, then bundle id, and refuses a catalog where two bundles label or order one shelf id differently. The picker opens a shelf heading wherever the brand or category id changes; the heading is the locale-owned `{brand}-{category}` string, or `{brand} {category}` in English.

Every bundle declares top-level `supportedRanges`. `run` verifies the selected bundle for every range — `main-sku` included, which it previously skipped — and rejects a range the bundle does not declare. An omitted range still reaches every branch, so a bundle serving only some of them requires the caller to name one. In the composer the template segment is available at every range, an unserved deliverable stays visible but disabled and says why, and choosing a template that does not serve the current deliverable moves the selection to the first one it does serve.

`computeTemplateManifest` hashes a bundle directory, and `scripts/author-template.ts` drives it: `--hash` rewrites `manifest.json` and then loads the bundle the way the runtime does, while `--from-published` measures a finished detail set — the sets under `<detailRoot>\【备份】\<货号>-<风格>\images` are the reference styles — into page order, pixel sizes, and fixed-page assets, leaving prompts and copy as placeholders for the author.

Three bundles were added to the first shelf and are no longer packaged: `hat-rainbow-v1`, `hat-heart-u-v1`, and `hat-s-mark-v1`, authored from published sets under `【备份】` with `--from-published`. Their page order and pixel sizes are measured from those sets, their size-information and care assets are lifted from them, and the care strip height is the page height minus the 610px tiled canvas the layout constants assume. They keep the page numbers their published sets used, so two of them close on `13`/`14` rather than `09`/`10`. The 名创, IT, and scarf shelves still need authored assets. The [detail-template decision](2026-09-11-product-detail-templates.md) still owns recovery and publication.

## Alternatives considered

**Put `supportedRanges` inside `detail`.** Rejected because it gates `main-sku`, the one branch that never loads `detail`, and the detail-less legacy bundle would answer through a hidden `?? every range` default inside `run`.

**Repurpose `category` and `categoryLabel` as the taxonomy.** Rejected because a shelf needs a brand, both languages, and an order; reusing one required Chinese string would hide all three. They stay unread until a separate change removes them.

**Order shelves by their labels.** Rejected because 型麦, 名创 and IT sort that way in neither language, so the order is authored data.

**Group the picker with submenus.** Rejected because the menu primitive disables scrolling once any row carries a submenu, which a growing catalog needs.

**Filter deliverables in the browser only.** Rejected because `product_set` and Remote `start` reach `run` directly; the client filter is the primary guard and the kernel check is the backstop.

## Consequences

Editing the two visible bundles changes their manifest bytes, and the detail recovery directory is identified by those bytes plus the source hashes: `.dsh-images/<workflowId>` sets staged against the previous manifest are dropped, and their paid pages regenerate. Let in-flight sets finish before deploying.

`start` is synchronous and cannot reject an unserved range as `invalid-request`; such a call surfaces as a failed `productPipeline/job-end` event instead.

Detail layout geometry is still measured off the hat reference pages — the tiled and detail block rects are absolute, and the crop zooms are constants — so a bundle whose pages differ in size lays out silently wrong. Parameterizing that geometry belongs with the first non-cap bundle, not with this mechanism.
