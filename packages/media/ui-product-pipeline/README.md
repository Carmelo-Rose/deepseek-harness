---
description: "Browser entry for the product-pipeline Host kernel: it mounts the kernel's remote contribution and adds a product-set composer chip. Existing logo-removal batches still render a result card."
kind: "package-reference"
---

# @deepseek-ai/dsh-ui-product-pipeline

English | [中文](README.zh.md)

## Summary

Open **More actions → Choose colors** beside the close button to select a primary photograph or override individual images. Multi-color displays and SKUs keep their automatic choices unless individually changed. Done returns to settings. Fill the composer to review the request before sending. In the result preview, **Redo in another color** submits only the displayed image after confirmation.

Browse the configured brand and business folders, then choose a product code, deliverables, and a detail template. Preview templates before selecting them, then fill the composer for review and sending. Cancelling preserves the previous selection and draft. Replacing an edited draft requires confirmation. Result cards show the published path with copy and preview; incomplete jobs keep expandable failure details.

Existing logo-removal batches still show a result card that names incomplete images and the export path, with a ZIP download for finished images. The composer no longer offers a batch logo-removal chip; new logo removal starts from image generation.

## Table of Contents

- [Configure a product set](#configure-a-product-set)
- [Open from a release announcement](#open-from-a-release-announcement)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

<a id="configure-a-product-set"></a>
## Configure a product set

The **Product set** chip is a summary, not an editor: pressing it opens one centered configuration dialog holding the product code, the deliverable range, and the detail template. The left pane opens at the configured brand folders, then shows each brand's business folders; entering one lists only product folders with an immediate `原图/` child, including products found below intermediate folders. The back button returns one level. Search filters the open business folder; typed in the brand or business-folder lists it searches every configured folder. Authorized shared indexes filter the query and return bounded pages; scrolling loads the next page and rechecks access. Private folders keep the Host scan cache. A miss inside one folder offers to widen the search to all folders, and an empty folder shows an empty state. Choose Main + SKU, Detail pages, or Complete set. Main + SKU needs no detail template; the complete set includes all three branches. The released template appears in the SHOMARNE / IT baseball-cap shelf; Beta templates stay in a collapsed section that opens on click or when its selected template is edited. Templates are shelved by brand and category. Each card requests its thumbnail only when the card is near the template pane and the template serves the current range; a folded shelf or a closed Beta section does not request images. Template cards appear before usage counts finish loading. Opening a thumbnail shows a display rendition at most 1600 pixels on the long side. A template with more than one sample pages that preview with arrow buttons, the left and right keys, a position line, and a thumbnail strip; one sample has no paging controls. Hovering over or focusing a ready tile for 150 ms starts loading the display image. The dialog shows the thumbnail until the display image loads, then prepares at most two adjacent images. Strip thumbnails load as they near the strip. Escape and the close button dismiss the preview and leave the panel open. A template the current range cannot use is dimmed and says why. Picking a template never moves the range, and switching to a range the template cannot serve clears it and asks for another. Confirmation fills the composer with the source-relative folder and range, plus the localized template name and `workflowId` for detail pages, without sending the draft. The idle chip then reads just 商品套图, and restates the confirmed 货号 · 范围 on its target segment once focused; pressing it edits the selection again, while the close control leaves the mode with the selection and the draft kept. Replacing a draft the operator typed asks first. Progress and results arrive through `product_set` and `job_output`.

Each `browseRoots` entry is one more folder row after the brands. Its name is that path's last segment. The folder `【商品套图-原图-运营】` shows as `商品套图-原图-运营`; every other row keeps the folder name, including brackets. Opening it lists that directory's immediate children. Under `商品套图-原图-运营`, a child directory is a product code: selecting it fills a run for `【商品套图-原图-运营】/<code>`, and the row does not open. That row is the same product-code row used inside a brand folder: a radio, a thumbnail, an image count when several images load, **Has output** or **Pending**, and **Download** when output exists. The thumbnail is the first readable JPG, JPEG, or PNG in the product folder itself; the row stays and shows **No originals** when that folder has none, and it does not require an `原图/` child. A file on that level is not a product code. Other browse roots still open a child directory to list its own children. The panel does not walk that path as brand and business folders. Search there filters the names just loaded. Back returns to the brand list.

Each product row shows a thumbnail from its original-image folder. Multiple originals show an image count. Open the thumbnail to browse a display rendition at most 1600 pixels on the long side, using arrow buttons, arrow keys, or the thumbnail strip. Hovering over or focusing a ready tile for 150 ms starts loading the display image. The dialog shows the thumbnail until the display image loads, then prepares at most two adjacent images. Strip thumbnails load as they near the strip. Choose the generation target with the product name or radio control. Closing the preview keeps the selection and list position and returns focus to the thumbnail. A folder with no supported images shows **No originals**. A failed load offers a retry.

Original manifests and thumbnails load as a row nears the list viewport. Ordinary manifest reads use the browser cache policy; picker refresh and thumbnail retry request a manifest reload. Returning to a folder in the same panel starts fresh requests for up to ten previously viewed covers alongside the catalog. Only rows in the current catalog can display them. Full-size renditions load only when opened, and strip thumbnails load as they near the strip.

Main images use the Host's configured renderer. The panel offers no renderer picker or separate Main-only / SKU-only ranges. Local main generation and branch-specific retries remain available through the agent tool. Opening a saved Main-only or SKU-only selection shows Main + SKU; confirmation clears any saved renderer override, while cancellation preserves the saved selection.

Each job's durable settlement produces a Chat result card independently of the assistant's closing message. Successful results show only the current published directory, Copy path, and Preview images. Preview revalidates full-resolution images before reuse. It reads existing images without starting generation, with arrow-key navigation and thumbnails for multiple images; Escape, the backdrop, and Close dismiss it and restore focus. The preview includes only entries recorded by that job that still exist in the current published folder; it is not a historical image archive. A failed directory read offers a read-only retry. An image that fails to load stays in the open preview so the other images can still be viewed. Partial, failed, and cancelled results retain a visible status that expands branch outcomes, main-image counts, failed names, recorded attempts, and reasons. Historical results retain their recorded failure names without invented counts or retry safety. **Retry failed main images** prepares a Main-only request containing only sources the Host marks safe to resubmit; review and send it from the composer. It retains successful images and does not regenerate SKU or detail pages. Unconfirmed submissions require checking the original task first. An occupied draft, attachment selection, or focused tool is preserved and the card asks the operator to resolve it before inserting the retry request.

Hat templates with a parameter page show a parameter summary in Generation settings. Edit parameters opens a separate view with product code and brand on one row, name on another, and multiline material and size on the last. Switching views or products retains pending edits until the dialog closes. Optional parameter pages hide blank rows. Optional pages can be omitted with their checkbox without clearing facts; confirmation still saves those facts, but an omitted page sends no parameters to generation. The `scarf-universal-v1` page always retains all five labels, leaving missing values blank; its checkbox stays checked and disabled while its fields remain editable, and its summary identifies the blank included page or shows entered values. Reopening within the same mounted chip retains the last confirmed optional-page choice; refreshing starts with inclusion enabled. Selecting a product loads its latest confirmation. Copy from history searches only the selected first-level brand folder, across its business folders, and keeps the current code. Operations products reuse history only from the operations root. For other products without configured brand folders, history covers the source root. View history replaces the editor and restores revisions as pending edits. Confirmation saves to Host storage before filling the composer; cancel saves nothing. Identical facts add no revision; clearing or restoring changed facts does. Failed saves retain edits for retry. History survives chats, refreshes, and restarts within the current Host storage instance.

The dialog keeps the same size across folder levels, ranges, and template counts: up to 880px wide and 620px high, bounded by the viewport. Each range card carries a one-line hint naming what it produces; the product-code list and configuration pane scroll independently on wide screens. Enlarged previews appear above the configuration panel. Changing the selection, draft, or template catalog cancels pending draft-replacement confirmation; confirmation remains unavailable while required templates are loading or missing.

<a id="open-from-a-release-announcement"></a>
### Open from a release announcement

The optional `ctx.productReleaseExperience` service is available while the browser entry is mounted. Publishers can use `available(action)` for a synchronous check and `resolveAvailable(action)` to check an installed template against the Host catalog. `launch(action, signal)` checks availability again before it changes the interface.

An `open` action opens the picker in the current main Session and leaves its draft untouched. A `template` action opens the picker with that template and a supported detail range selected as pending edits; it does not confirm the selection or change the draft. Either action opens a fresh blank Session when no current Session is available.

An `example` action always opens a new Session. It fetches the publisher's same-origin image, adds it as a composer attachment, and pre-fills the draft with the template and parameters. It never submits the draft. The panel says that generation still needs a product folder because the pipeline reads originals from the Host's configured source folders. If the user confirms a folder while the example text is present, the existing draft-replacement confirmation protects that text; the image attachment stays in the composer.

<a id="model-experience"></a>
## Model Experience

None, as this UI package contributes no model-facing schema or result. Product-set configuration and retry actions only write composer drafts, while those surfaces belong to `@deepseek-ai/dsh-tool-product-pipeline`.

#### KV Cache effect

No direct effect. After the operator sends a product-set draft, that user message enters the next model request like any other human turn.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- **Overlay only** — the default `dsh-web-app` and `dsh-api-remotes` rosters do not insert this row; the product-pipeline overlay mounts it with the kernel.
- **Candidate listing depth** — `listCandidates` walks a bounded depth under each configured business folder (or `sourceRoot` when no folders are configured) and skips hidden directory names; very deep trees may omit products.
- **Listing cache** — brand and business navigation loads without scanning the drive; private Host scans and browse-root levels are cached for the page lifetime. Authorized public pages recheck access on every request and load more as the operator scrolls. The template catalog stays cached for the page lifetime; refresh controls reread the current folder or templates after changes.
- **Retry selection** — result cards prepare safe failed main sources; arbitrary source or detail-page selection still happens through follow-up conversation with the agent tool.
- **Uncertain logos** — automatic repair leaves uncertain detections unchanged and reports them as incomplete; there is no manual box editor. `/api/product-pipeline/logo-removal?batch=` is a read-only progress page; the conversation result card links a ZIP download for finished images.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

The chip is built on the shared `ModeChip` primitive and holds no engaged flag of its own: `ctx.conversation.toolFocus` owns whether the mode is on, and the store remembers the selected product, range, and template id. The panel is portaled to the body and centered in the viewport, so the complete configuration stays visually separate from the composer; it declares dialog semantics and uses native radios rather than the `Menu` primitive's arrow-key and Tab arbitration, so a range or template row behaves the way a form's does. Every value it holds is pending: only confirmation moves the store and the composer, so cancel, Escape, and an outside press all restore the last confirmed state. The draft guard compares the live draft against the exact string this chip last wrote during the current mount — an empty draft, or its own previous fill, is overwritten directly, and anything else asks first instead of guessing at edits from string comparison. Keep the chip label, prompt template, and the refresh behavior consistent with the product-pipeline kernel's `listCandidates` contract when either side changes, and keep the panel's copy consistent with `listTemplates` — it renders the bundle's own localized `name` and `description` and its packaged preview under a shelf heading built from the bundle's brand and category labels, leaving the bundle's paid / information counts to the catalog, and a failed listing surfaces as a retry rather than an empty section. Shelf order is the Host's: the panel opens a heading wherever the brand or category id changes and renders rows within one shelf in the order the Host returned them, never re-sorting the catalog. `main-sku` shows no template shelf and writes no template parameter; switching to it keeps the stored template for the way back, because that branch never consults one. On opening, the chip reads the kernel's `capabilities` once: every product with published output gets a 下载成品 link to the kernel's ZIP route, and when the Host reports an upload folder, that folder's code list starts with an upload box (product code plus files or a whole product folder, of which only `原图/` images are kept). The box posts each file to the upload route under one batch id, commits the batch through `commitUpload`, discards it on any failure, then refreshes the list and selects the new product; the panel cannot be dismissed while a batch is in flight. A Host that cannot answer `capabilities` keeps the drive-only panel; reopening retries the capability read.

No runtime invariant companion is published; browser slot registrations are effects owned by the browser client, and this package contributes no Host event or data relation.

</details>
