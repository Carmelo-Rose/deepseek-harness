---
name: dsh-add-product-set-template
description: Use when creating, revising, or accepting a fixed-master 商品套图 detail template through the product-set authoring page. Covers original-page intake, replacement masks, real samples, human page review, immutable publication, and rollback. Do not use for Image2 baseImages pose templates, main images, or SKU templates.
---

# Product-set fixed-master template

Use the product-set **创建模板** page for a business template. The form, not the workbook, is the submitted page specification. The workbook can prefill labeled values; compare every suggestion with the original pages. The template is detail images only. Main images and SKU retain their existing renderer.

## Intake and preparation

1. Create one draft with the exact page count and upload the original page images in order. Upload current-product photographs as the sample. Record each page's dimensions, pose or placement, and the rectangles containing text and logos that must remain fixed.
2. Compare the ordered page list with the originals before submitting the business checklist. Confirm the page count, order, pixel dimensions, fixed words and logos, and the intended replacement regions. Editing originals or form values clears this confirmation.
3. An internal reviewer paints or erases the suggested replacement mask. Keep every original text, logo, background object, face, garment, and other fixed element outside the mask. The Host rebuilds a neutral master and a transparent overlay from the approved mask. For pattern-free fabric neutralization and geometry preservation, consult [dsh-add-image2-pose-template](../dsh-add-image2-pose-template/SKILL.md); its Image2 slot packaging does not apply here.

## Acceptance and publication

Generate a real sample for every page through the configured image channel. The page's paid-call counter increments before the vendor request, including unknown outcomes. Stop when the displayed deployment limit is reached. Changing the model or material prompt requires fresh samples and a full visual review.

Open the original and sample at full size. Accept only when the pose, fold and tail direction, edge continuity, all fixed words and logos, and every claim match the submitted original and confirmed product facts. An edge notch like the rejected scarf page 09 is a failure even when the rest of the page looks convincing. Record a pass or failure for each page; the model result never approves itself.

Publication requires every page to pass, verifies each bundle asset hash, and checks that pixels outside the mask remain fixed in the lossless sample composition. The Host installs a new immutable workflow directory and updates the active shelf index. Keep predecessor directories for accepted jobs and rollback. Reverting the shelf changes the active index; it does not alter a running job's pinned workflow ID. Drafts and failed pages stay outside the formal shelf.

The product runtime and deployment configuration are documented in [product-pipeline README](../../../packages/media/product-pipeline/README.md). Do not publish a template by copying a draft into the catalog or by editing an installed bundle in place.
