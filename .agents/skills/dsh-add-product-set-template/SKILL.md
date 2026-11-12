---
name: dsh-add-product-set-template
description: Use when creating, revising, or accepting a repository bundle for a fixed-master 商品套图 detail template. Covers original-page intake, product masks and overlay holes, reviewed masters, local pages, repeated runtime samples, human visual acceptance, and versioned installation. Do not use for Image2 baseImages pose templates, main images, or SKU templates.
---

# Product-set fixed-master template

Build a versioned bundle under `packages/media/product-pipeline/templates/`, following an existing bundle and the [product-pipeline package](../../../packages/media/product-pipeline/README.md). Operators select installed bundles through **商品套图**. There is no self-service template creation page or authoring API. This workflow covers detail images; main images and SKU keep their existing renderers.

## Short briefs and defaults

A short request can invoke this workflow: “按商品套图固定母版流程做「模板名」；原稿在《文件》的「工作表」第 N 行，实拍在《目录》；参数卡照旧留五项参数，其他按原稿。” Require the template name, original pages with their order or workbook location, and actual-product photographs or test-product folders. Reuse facts already supplied in the session or recorded beside the candidate; ask only for missing information that changes the replacement, claims, sample budget or acceptance.

Unless the user specifies an exception, preserve original people, text, branding, background, page order and dimensions; replace only the product using its actual shape, colours, texture and labels. Infer page types from the originals, reuse the installed renderers and validation, and retain the five parameter labels with blank values allowed. Follow the preparation, real-pipeline sampling and human review below before installing a new version. Do not add a creation UI or treat a direct image-generation demo as delivery.

## Intake and preparation

1. Record the original page order, pixel dimensions, fixed wording and logos, replacement regions, and intended wearing or placement. For workbooks, record each image's anchor and associated prompt in `source-map.json`; never infer page order from extracted image filenames. Distinguish original artwork, neutral masters, actual-product photographs and generated samples in this record. A generated sample establishes neither the original artwork nor physical product details. Resolve discrepancies against the original pages and the user's instructions.
2. Classify each page by its existing renderer: photographs use `model`, colour displays use `tiled`, and five-field cards use `parameters`. Keep original page order and dimensions. Reuse local renderers for colour displays and parameter values; do not ask the image model to invent colours or product facts.
3. For each photograph, prepare a **product mask** containing the original product, a neutral master preserving its geometry, and an original-page PNG overlay with a transparent **overlay hole**. The master supplies pose, person and scene; current-product photographs supply product appearance. Protect fixed words, logos, faces, clothing and background in the overlay.
4. Let the overlay hole cover every product-mask pixel and the space a replacement product can occupy. Check altered hat crowns and brims, fringe, tails and drape against hair, ears, fingers and garments. A hole that follows only the original outline can clip a different product; an unnecessarily large hole permits changes to fixed content.

Choose product references per page and inspect the images actually submitted to the vendor. Macro pages need relevant same-product detail photographs; wearing photographs can introduce unwanted people or poses. Use them only when their product information is needed, and state that the master controls composition. List missing detail evidence before spending the sample budget; generated texture or stitching cannot replace it.

### Overlay edges and masters

Place overlay edges on natural boundaries where possible. Inspect every seam across skin, plain garments and backgrounds at full size. Keep whole touched objects, such as buttons, on one side of the hole; fragments of the old product outside the hole survive as notches. Preserve the source pixels outside the replacement region when preparing the master.

If the generated face or hand shifts, do not blend misaligned features across an overlay edge. Align or regenerate the photograph, or keep the affected feature continuous within one image layer and review identity and pose again. Enlarging the hole alone does not establish that fixed people remain unchanged.

Check fixed text against each replacement product's colours. A legible original can become unreadable over dark or patterned fabric. Within the user's layout authority, reflow the same wording into clear space rather than adding an opaque patch over the product. Preserve the original separately and record revised artwork; otherwise leave the layout decision pending.

A blurred grey product can lose folds or retain pattern ghosts. When necessary, neutralize the product with the image model, align the result to the source, and paste only the neutral product through the mask. Review the resulting geometry and edges. For fabric neutralization, consult [dsh-add-image2-pose-template](../dsh-add-image2-pose-template/SKILL.md); its Image2 slot packaging does not apply here.

Use the existing `master.padToAspectRatio` option when a full-page master must survive conversion to the vendor's standard image ratio. Inspect the restored page under its fixed overlay; padding does not guarantee that the model preserves faces or local geometry.

### Local pages

For a colour display, retain the original title and background in the artwork and define a bounded `detail.tiledPages` area. Use all prepared colourways of the same actual product, without duplicates, invented colours or a fixed count that truncates later colours. Verify one-colour and many-colour layouts.

For a parameter card, clear only the five sample-value regions, retaining the original title, labels and note. Configure its local artwork and layout; use `alwaysPresent` when the approved design requires the card even with all fields blank. Confirm blank and partial values and rejection of oversized content before paid generation.

## Runtime samples and acceptance

Keep candidates and failed samples outside the production catalog. Run real products through the normal product-pipeline request, including cutout, colour classification, page generation, local composition and output encoding. A direct image-generation sample demonstrates an image-editing result only; it never establishes that **商品套图** loads or renders the intended bundle. If the real gateway or vendor is unavailable, report the missing runtime evidence and retain the candidate without claiming delivery.

Use the authorized sample budget and record every paid attempt, including failed and unknown outcomes. Do not resubmit an unknown vendor task until its status has been checked. Changed originals, masks, overlays, masters, prompts or models require fresh samples and review for affected pages.

Test the highest-risk pages before a full paid set: product contact with faces or hands, moving tails or fringe, macro composition and text over the product. Resolve their observed failures first. Reuse unchanged vendor outputs for composition-only fixes when the normal pipeline supports it; verify the recomposed pages through that pipeline without treating a local preview as delivery.

- Pages with changing hat shapes, tails, fringe or drape need at least two runs, including a visibly different real product. One successful sample does not establish that the mask and master generalize.
- Plain pages can pass on one run. Spend remaining attempts on unresolved edges and occlusions, not repeated unchanged failures.

Compare the original and every sample at full size. Review wearing or placement, product shape and texture, fold direction, edge continuity, face and hand occlusions, all fixed wording and logos, and every product claim. An edge notch, clipped brim, duplicate face or visible seam fails the page. Fixed claims may be retained only for products confirmed to satisfy them. Record each page's human pass or failure with the exact assets, prompt, model and sample references; a model never approves its own result.

## Bundle validation and installation

Reuse `template.ts` bundle loading, manifest hashing and validation. Check page geometry, all referenced assets, local layouts, accepted model and prompt hashes, and the real output format. Lossless PNG pages must preserve decoded pixels outside photo overlay holes, colour-display areas, or the five parameter value regions. Do not insert approval metadata for unreviewed samples merely to satisfy validation.

After all pages pass, install a new versioned bundle through the repository's normal build and deployment process. Keep accepted predecessor bundles for running jobs pinned to their `workflowId`; never edit an installed version in place. Existing managed bundles retain their acceptance records and active-index semantics, but no runtime authoring or publication endpoint creates new versions. Confirm the template in **商品套图**, fill or leave blank the five parameters, and generate a complete set through that entry before claiming delivery. Do not copy a draft or a test fixture into the formal catalog.

Verify every expected page and the delivered preview gallery. When ZIP delivery is in scope, download it through the product entry, check archive integrity, page count and order, and compare its contents with the published files. Report code checks, visual review, physical-product evidence, human acceptance and deployment separately; a successful job or an existing output directory establishes none of the others.
