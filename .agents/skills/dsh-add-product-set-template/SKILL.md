---
name: dsh-add-product-set-template
description: Use when creating, revising, or accepting a fixed-master 商品套图 detail template through the product-set authoring page. Covers original-page intake, product masks and overlay holes, reviewed masters, repeated real samples, human page review, immutable publication, and rollback. Do not use for Image2 baseImages pose templates, main images, or SKU templates.
---

# Product-set fixed-master template

Use the product-set **创建模板** page for a business template. The form, not the workbook, is the submitted page specification. The workbook can prefill labeled values; compare every suggestion with the original pages. The template is detail images only. Main images and SKU retain their existing renderer.

Each page is built from two layers. `master-XX.jpg` is reference image 1: the original page with the product neutralized to grey, so the model re-dresses that outline with the current product. `overlay-XX.png` is the original page itself with a transparent hole; it is laid over the model result, so everything outside the hole stays byte-identical to the original.

## Intake and preparation

1. Create one draft with the exact page count and upload the original page images in order. Upload a current-product photograph as the sample. Record each page's dimensions, how the product is worn or placed, and the rectangles containing text and logos that must remain fixed.
2. Compare the ordered page list with the originals before submitting the business checklist. Confirm the page count, order, pixel dimensions, fixed words and logos, and the intended replacement regions. Editing originals, the business sample, or form values clears this confirmation.
3. An internal reviewer paints the **product mask** (商品区域): the original product's outline. The Host blurs and greys the original inside it to make the master. Keep every original text, logo, background object, face, garment, and other fixed element outside it.
4. When the new product may occupy pixels outside the original outline (fringe, a longer or reshaped tail, drape), enable **单独设置叠图洞** and paint the **overlay hole** (叠图洞) as a superset of the product mask. The hole starts as a copy of the product layer, and saving always unions the product layer into it; the Host still rejects a hole that leaves any product pixel uncovered. Without a separate hole, the hole is the product mask. A hole that is too tight against a reshaped master produces a torn-paper step edge where the original page covers the generated one.

### Drawing the overlay hole

- Put the hole's edge on a natural high-contrast boundary: a garment edge, a placket edge, a collar, a hairline. The model's result and the original page meet exactly there, so a seam on a strong edge disappears.
- Never run the edge across a large flat area such as a white T-shirt, skin, or a plain background. Any tone difference between the generated and original pixels shows as a visible step there.
- Treat fixed elements the original product covered or touched, such as a placket and its buttons, as whole pieces. Either take the whole piece into the hole and let the model redraw it, or keep the whole piece outside. Do not leave dark fragments of the original product outside the hole, and do not cut small holes around individual buttons; both survive in the overlay as notches.
- Re-check the overlay preview after saving. Transparent areas are what the model draws.

### Reviewed master

The automatic master (blur, then grey) is a starting point. When it loses fold detail, leaves ghosts of the original pattern, or the tail shape must change, upload a **reviewed master** (上传审核母版) instead. The method that worked for 皮卡围巾 01 (#148): neutralize the page with the image model, align it back onto the original with ECC, paste the neutral product back through the mask, and reshape the tail inside the hole. Blurring or pure OpenCV processing loses the folds and leaves pattern ghosts.

The Host requires the reviewed master to have the page size and to match the original in grey outside the overlay hole: at most 0.5% of those pixels may differ by more than 24 grey levels. Draw the hole first, because the check uses it. Uploading clears the page's samples and review. Re-saving the masks keeps the reviewed master if it still passes against the new hole; otherwise the Host falls back to the blurred master. Confirm the master label (来源：审核上传 / 来源：自动模糊) before generating samples.

For pattern-free fabric neutralization and geometry preservation, consult [dsh-add-image2-pose-template](../dsh-add-image2-pose-template/SKILL.md); its Image2 slot packaging does not apply here.

## Samples and acceptance

Generate real samples through the configured image channel. Every run reserves one paid call before the vendor request, including unknown outcomes. Stop when the displayed deployment limit is reached. A page keeps all runs made with unchanged assets and shows them side by side; changing its masks, master, original, the business sample, or the form starts over. Changing the model or the material prompt also requires fresh samples and a full visual review.

- Pages with tails, fringe, or drape need at least **2 runs**, and at least one run must use a **visibly different product** (different colour, pattern, or fringe). One lucky run does not prove the hole and master hold. Upload up to three comparison products (对比商品实拍) and choose the product for each run. Replacing a comparison product clears only the runs that used it.
- Plain pages can pass on one run. Spend the remaining budget on the hard pages.

Open the original and every run at full size. Accept only when the wearing or placement, fold and tail direction, edge continuity at the hole boundary, all fixed words and logos, and every claim match the submitted original and confirmed product facts in every run. An edge notch like the rejected scarf page 09, or a step edge at the hole boundary, is a failure even when the rest of the page looks convincing. Record a pass or failure for each page; the model result never approves itself. A new run after a review resets the page to pending.

## Publication

Publication requires every page to pass. It verifies each bundle asset hash and every reviewed run, and checks that pixels outside the overlay hole remain fixed in the lossless composition. The Host installs a new immutable workflow directory and updates the active shelf index. Keep predecessor directories for accepted jobs and rollback. Reverting the shelf changes the active index; it does not alter a running job's pinned workflow ID. Drafts and failed pages stay outside the formal shelf.

The product runtime and deployment configuration are documented in [product-pipeline README](../../../packages/media/product-pipeline/README.md). Do not publish a template by copying a draft into the catalog or by editing an installed bundle in place.
