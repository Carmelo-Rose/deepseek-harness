---
description: "Browser entry for the product-pipeline Host kernel: it mounts the kernel's remote contribution and adds a composer tool chip whose configuration panel fills the composer with a product-set prompt for the agent to send."
kind: "package-reference"
---

# @deepseek-ai/dsh-ui-product-pipeline

English | [中文](README.zh.md)

## Summary

Browse the configured brand and business folders, then choose a product code, deliverables, and a detail template in one panel. Preview templates before selecting them, then fill the composer for review and sending. Cancelling preserves the previous selection and draft. Replacing an edited draft requires confirmation.

## Table of Contents

- [Configure a product set](#configure-a-product-set)
- [Create a fixed-master template](#create-a-fixed-master-template)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

<a id="configure-a-product-set"></a>
## Configure a product set

The **Product set** chip is a summary, not an editor: pressing it opens one centered configuration dialog holding the product code, the deliverable range, and the detail template. The left pane opens at the configured brand folders, then shows each brand's business folders; entering one lists only product folders with an immediate `原图/` child, including products found below intermediate folders. The back button returns one level, and search filters the visible level. A configured business folder with no eligible products shows an empty state. Choose Main + SKU, Main only, SKU only, Detail pages, or Complete set. Main and SKU ranges need no detail template; the complete set includes all three branches. The released template appears in the SHOMARNE / IT baseball-cap shelf; Beta templates stay in a collapsed section that opens on click or when its selected template is edited. Templates are shelved by brand and category, each card pairing a thumbnail with its name; the thumbnail opens enlarged, and a template the current range cannot use is dimmed and says why. Picking a template never moves the range, and switching to a range the template cannot serve clears it and asks for another. Confirming writes the source-relative folder, the range, the localized template name and `workflowId` when details are selected, and any explicit main renderer into a composer draft without sending it. The idle chip then reads just 商品套图, and restates the confirmed 货号 · 范围 on its target segment once focused; pressing it edits the selection again, while the close control leaves the mode with the selection and the draft kept. Replacing a draft the operator typed asks first. Progress and results arrive through `product_set` and `job_output`.

Ranges that include main images show the current default source and offer an explicit Cloud or Local ComfyUI selection. Cloud displays the configured model and per-successful-image metering; completed work is reused during recovery without another charge. Output remains awaiting product review. SKU uses the local service and does not block main delivery; choose SKU only to retry that branch without regenerating completed mains. SKU only hides cloud model and metering fields. A failed source/model read keeps the selection visible with Retry. Accepted jobs resume after disconnection; unknown outcomes finish with a retry instruction.

Hat templates with a parameter page show a parameter summary in Generation settings. Edit parameters opens a separate view with product code and brand on one row, name on another, and multiline material and size on the last. Switching views or products retains pending edits until the dialog closes. Optional parameter pages hide blank rows. Optional pages can be omitted with their checkbox without clearing facts; confirmation still saves those facts, but an omitted page sends no parameters to generation. The `scarf-universal-v1` page always retains all five labels, leaving missing values blank; its checkbox stays checked and disabled while its fields remain editable, and its summary identifies the blank included page or shows entered values. Reopening within the same mounted chip retains the last confirmed optional-page choice; refreshing starts with inclusion enabled. Selecting a product loads its latest confirmation. Copy from history searches only the selected first-level brand folder, across its business folders, and keeps the current code. With no configured brand folders, history covers the source root. View history replaces the editor and restores revisions as pending edits. Confirmation saves to Host storage before filling the composer; cancel saves nothing. Identical facts add no revision; clearing or restoring changed facts does. Failed saves retain edits for retry. History survives chats, refreshes, and restarts within the current Host storage instance.

The dialog keeps the same size across folder levels, ranges, and template counts: up to 880px wide and 620px high, bounded by the viewport. Each range card carries a one-line hint naming what it produces; the product-code list and configuration pane scroll independently on wide screens. Enlarged previews appear above the configuration panel. Changing the selection, draft, or template catalog cancels pending draft-replacement confirmation; confirmation remains unavailable while required templates are loading or missing.

<a id="create-a-fixed-master-template"></a>
## Create a fixed-master template

When the Host advertises template authoring, **Create template** opens a separate page from the detail-template shelf. Business users can start or reopen a private draft, optionally prefill labeled fields from an XLSX workbook, upload the ordered originals and sample product photograph, enter each page's pose and fixed text/logo rectangles, then confirm the page count, order, dimensions, fixed content, and replacement regions. Internal reviewers enter the deployment review key, correct the suggested mask with paint/erase controls, generate and enlarge each real sample, and record the five visual checks. The page displays the paid preview limit and disables generation at the ceiling. After a failed preview, it reloads durable usage and offers interrupted-draft recovery before another attempt. Publication appears only after every page passes, then returning to the picker refreshes the shelf. A published version can be restored to the shelf without changing an active job's selected `workflowId`.

<a id="model-experience"></a>
## Model Experience

None, as this UI package contributes no model-facing schema or result; the chip only writes a composer draft, while those surfaces belong to `@deepseek-ai/dsh-tool-product-pipeline`.

#### KV Cache effect

No direct effect. After the operator sends, the user message enters the next model request like any other human turn.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- **Overlay only** — the default `dsh-web-app` and `dsh-api-remotes` rosters do not insert this row; the product-pipeline overlay mounts it with the kernel.
- **Candidate listing depth** — `listCandidates` walks a bounded depth under each configured business folder (or `sourceRoot` when no folders are configured) and skips hidden directory names; very deep trees may omit products.
- **Listing cache** — brand and business navigation loads without scanning the drive; entering a business folder scans only that folder. The browser caches successful listings per business folder and the template catalog for the page lifetime; the panel refresh controls reread the current folder or templates after changes.
- **No source/page retry picker** — SKU only retries its branch; `onlyMain` / `onlySlots` selection still happens through follow-up conversation with the agent tool, not a structured picker.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

The chip is built on the shared `ModeChip` primitive and holds no engaged flag of its own: `ctx.conversation.toolFocus` owns whether the mode is on, and the store remembers the selected product, range, template id, and optional main renderer. The panel is portaled to the body and centered in the viewport, so the complete configuration stays visually separate from the composer; it declares dialog semantics and uses native radios rather than the `Menu` primitive's arrow-key and Tab arbitration, so a range or template row behaves the way a form's does. Every value it holds is pending: only confirmation moves the store and the composer, so cancel, Escape, and an outside press all restore the last confirmed state. The draft guard compares the live draft against the exact string this chip last wrote during the current mount — an empty draft, or its own previous fill, is overwritten directly, and anything else asks first instead of guessing at edits from string comparison. Keep the chip label, prompt template, and the refresh behavior consistent with the product-pipeline kernel's `listCandidates` contract when either side changes, and keep the panel's copy consistent with `listTemplates` — it renders the bundle's own localized `name` and `description` and its packaged preview under a shelf heading built from the bundle's brand and category labels, leaving the bundle's paid / information counts to the catalog, and a failed listing surfaces as a retry rather than an empty section. Shelf order is the Host's: the panel opens a heading wherever the brand or category id changes and renders rows within one shelf in the order the Host returned them, never re-sorting the catalog. `main`, `sku`, and `main-sku` show no template shelf and write no template parameter; switching to it keeps the stored template for the way back, because that branch never consults one. On opening, the chip reads the kernel's `capabilities` once: every product with published output gets a 下载成品 link to the kernel's ZIP route, and when the Host reports an upload folder, that folder's code list starts with an upload box (product code plus files or a whole product folder, of which only `原图/` images are kept). The box posts each file to the upload route under one batch id, commits the batch through `commitUpload`, discards it on any failure, then refreshes the list and selects the new product; the panel cannot be dismissed while a batch is in flight. A Host that cannot answer `capabilities` keeps the drive-only panel and exposes a retryable source/model failure for main-image ranges.

No runtime invariant companion is published; browser slot registrations are effects owned by the browser client, and this package contributes no Host event or data relation.

</details>
