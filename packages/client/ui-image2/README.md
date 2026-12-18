---
description: "Browser-half Image2 surface: the generate_image toolview, the composer tool chip with template/model/quality/aspect/count segments (effort nested in the model flyout), Session `@subject` references, structured dual slots, the panel-split confirmation, saved inspiration templates, and the generation-history dialog."
kind: "package-reference"
---
# @deepseek-ai/dsh-client-ui-image2

English | [中文](README.zh.md)

## Summary

Image2 browser surface: keyed `generate_image` toolview (prompt-titled batch row, selectable gallery, overlay continue and download, lightbox), plus, when the Host mounts `image2`, the composer tool chip, the inspiration-template track (bundled and reader templates grouped by author), model and per-model-quality selector, `@subject` reference library, structured dual slots, Send interceptor, job Conversation Node with per-image re-run, panel-split confirmation and committed-split Node, history dialog, and reverse-prompt handoff. It reads durable tool-result metadata or Image2 job snapshots the Host owns, never guessing an attachment id. Its model menu lets each session choose and remember permitted parallel reference models.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Further Exploration](#further-exploration)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

-----

<a id="use-this-package"></a>
## Use this package

Open **Batch logo editing** in the inspiration templates, choose **Add logo** or **Remove logo**, and select one or more images. Add logo places the fixed red MINISO wordmark in the top-left corner, scaled by image width. Remove logo uses the [product pipeline](../../media/product-pipeline/README.md#service) to repair the fixed red corner mark. The attachment limits apply to both modes. Progress, per-image results, and failures appear in Image2. Successful images keep their aspect ratio and can be downloaded individually or as a ZIP.

Choose **Split layers** in the Image2 inspiration templates. The composer prefills an editable default instruction. Attach one image and send it, or change the instruction first; a blank instruction cannot be sent. On an existing generated image, choose **Split layers** and confirm the preview; that path uses the same default instruction. Both paths show a single card in the conversation. Switch between the original and composite, hide or show layers and download an individual PNG or the visible composite. Reopening the conversation restores the task. Retry a failed or interrupted split from that card.

Choose the **Transparent background** inspiration template to generate a 4K transparent PNG. It keeps the prompt and reference images in the composer and adds an editable example when the prompt is blank. The template starts with Nano Banana 3 and offers other models if the account can use them for 4K transparent output. While the template is active, Image2 pauses reference comparisons. Clear the template to restore the previous model, quality, and comparison settings.

When the Host mounts [`grsai-model-status`](../../media/grsai-model-status/README.md), the model picker marks fresh maintenance beside the model name with a wrench emoji and disables that quality route. Normal models show only their names. Failed or expired observations show unknown status and allow selection. The first mounted chip seat reads the observation, and a forwarded catalog change republishes it.

Mount the client plugin in the Web composition. The `generate_image` toolview registers unconditionally; the composer-mode pill and dock require the Host to mount `image2` and the shared locale infrastructure.

**Hero image workbench** in the composer More menu opens this workbench's character desk for the current session only. While it is open that session's composer is hidden and a **Back to home** control returns to chat. Other sessions keep their own transcript and composer. It does not replace the generate-image or product-set chips. The desk chooses costumes and poses from the configured directory, accepts uploaded portraits and products, and returns pictures only to its own result area. Generation uses the workbench image API and does not open a conversation card.

### When to choose it

Choose Image2 when a conversation must produce and review generated images with template, model, quality, effort, aspect, and count controls, named `@subject` references, and a persisted job history. The focused chip replaces plain attachment Rail composition for Image2 sessions; without the nested plugin the web shell still renders settled `generate_image` results through the toolview.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

| Slot | Kind | Role |
|---|---|---|
| `tool.call.toolview` (key `generate_image`) | keyed | Replaces the generic tool row for `generate_image` calls: running/ok/partial/failed/error/stopped row states, the gallery of committed attachments with the same selection continue-create and per-tile reference handoff as a job card (attach + Image2 focus), and the failed-slot list. Empty or prompt-less JSON arguments fall back to the localized row title rather than showing raw `{}`. |
| `conversation.input.left` | list | The generate-image composer tool chip, built on the shared `ModeChip` primitive: idle it is one segment; focused it carries the template target segment, the model and quality segments, the aspect and count segments, and the shared exit control, all in the composer tool row. Absent when this nested plugin is not composed (Host `image2` missing). |
| `conversation.input.dock` | list | Template card track (UI default aspect `9:16`), the manage-templates and history dialogs, and the subject creation panel, shown while this tool holds the composer focus. |
| `conversation.input.attachments` | chain | Structured dual slots when `owner.presentation.kind` is `structured`; otherwise the default rail. |
| `conversation.chat.node` (key `image2-job`) | keyed | Live/settled Image2 job: prompt-titled batch, selectable gallery, one collapsed reference-model result area, direct image-overlay circular FABs, and a save-as-template action for completed results. **Edit again** appears after the first settle, including a failed run, and fills the composer from that history row without sending. |
| `conversation.chat.node` (key `image2-split`) | keyed | One committed panel split: the panels as ordinary gallery tiles, with the same download, selection, and continue-from-this-image actions a generated result has. |
| `tool.call.imagePrompt.actions` | list | “Use this prompt to generate”: fills the composer draft and turns the mode on; does not attach the source image. |
| `shell.overlay` | list | Success toast after a template is saved: the saved name plus **查看**, which scrolls the new card or opens **管理模板** when the track is folded. |

The gallery reads only durable `tool/result.meta` (attachment references; never `data:` URLs) and resolves bytes through `ctx.conversation.resolveImage`. Job Nodes replay ignorable `image2/job-*` checkpoints. Whether the mode is on is owned by `ctx.conversation.toolFocus`, never by this package's store; the per-session `dsh.image2.mode.v11` store persists the settings the mode runs with, including the reference-model toggle, selected reference subset, and scarf edge choice; the key carries a version suffix because the store persists whole-value with no merge-on-load. Each session-scoped v10 value is copied to v11 with tightness removed and its other settings kept. A v9 value with no v10 copy is copied the same way. A v8 value with no v9 copy is copied the same way, and its reference subset stays unset. Send calls `remote.image2.generate` without entering the agent loop. The composer clears and becomes editable when the Host creates the job; the card continues to show generation progress. A refusal before creation retains the draft and attachments.

A `generate_image` each-image result names a committed tile and a failed slot by the source position on that result. A source image that was not called is another row in the existing failed-slot list. An Image2 each-image job has one slot per source image, so slot `i` already names source image `i`. A joint result names a slot by its own slot index. Retry and regenerate call `retrySlot` with that slot index. **Edit again** on an each-image row reattaches every source image and sets the count menu to 1, because sending those images again with that count opens one slot per image. Choosing 2, 4, 6, or 8 instead, when that number is not the source count, sends that many joint outputs.

**Edit again** fills the composer from the settled job’s history row — the original prompt, with each `@subject` restored as the same clickable chip, thumbnail included, in the same place, reference images, model, ratio, count, reference-model settings, and an inspiration template that still exists — without sending. That subject's picture is not added again as an ordinary reference. A subject the session no longer has stays as the text `@name`; its picture is attached as an ordinary reference when the bytes can still be read, and a notice above the composer counts how many were rewritten that way. Each committed tile has a re-run action that calls `retrySlot` and replaces that tile in place. There is no stop control on a running job: Image2 opens every slot of a run at once, so a soft stop reaches nothing the vendor has not already started, and a button that only looks like it cancels is worse than none.

The toolview shows a waiting panel until the result settles, explicit failure and stopped messages, and an expandable complete prompt. Result previews preserve composition, use the requested aspect ratio, and scroll long-form images. Idle tiles show only the image; desktop hover or focus overlays circular continue-create and download controls along the image bottom-right, while coarse pointers keep the same direct controls visible without an overflow menu. A compact bottom-right selection dock keeps the count and continue action readable while icon-only download and clear controls reduce feed obstruction. Single results use a large preview up to 560px wide; multiple results use two columns and collapse to one on narrow screens. Pixel dimensions appear on hover/focus; selection checkboxes appear on hover or stay visible once any tile is selected. The first-use template track uses compact thumbnail entries with end fades and arrow controls when the row overflows, plus direct access to history; structured reference wells retain the full uploaded image. Status updates are announced, controls expose keyboard focus, and touch targets expand on coarse pointers.

### Splitting a collage into its panels

A generated image is often several shots on one canvas. Every committed tile of a job Node (and of a split Node — a panel that is itself a collage is no different) carries a split action beside continue-create and download. It opens a confirmation that draws what the Host proposed over the picture itself, numbered in cut order, and only the reader's confirmation commits anything: the dialog says how many panels were found, that nothing was found, or that detection failed, and in the latter two the cut stays unavailable until the reader lays boxes out in its place. Escape, the backdrop, and either close control end it. A late answer — the reader closed the dialog, or opened a second tile while the first was still measuring — never reopens or overwrites what is on screen.

Detection proposes; it does not decide. Every box the confirmation draws is editable — dragged whole, resized from any edge or corner, removed, added, re-laid as an even grid, or retargeted to a chosen output ratio — and a picture detection read as one whole can still be divided by hand. What the Host is asked to cut is whatever the boxes say at the moment the reader confirms, so its `splitPanels` verb never learns that any of this exists.

The committed panels arrive as their own Conversation Node, rebuilt from the `image2/split` session event rather than from anything this package kept, so a reload shows the same card. The toolview gallery (a `generate_image` result) offers no split action: splitting needs the `image2` Remote, which that surface deliberately does not require.

### Saving a prompt as an inspiration template

The built-in templates this build ships are code, but the track they sit in is not limited to them. A settled job — and every row of the history dialog — offers **存为灵感模板**: the reader names the prompt, and the Host keeps it with the model, aspect ratio, and one of the pictures it produced, so the card shows the result its prompt makes. Saved cards sit in the same track and the same chip menu as the built-in ones and apply exactly the same way. The **围巾标准摆拍** card forces `3:4` and four outputs, and Send refuses until at least one product flat-lay is on the rail. Send prepends four fixed scarf masters; each output slot uses one master as reference image 1, in order 环扣横压摆, 环扣盘绕摆, 卷领垂幅摆, 环扣结摆. Product photos follow, and subject numbering includes that slot's master. All four masters are neutral blanks: solid cloth, no pattern, no tag, one cream background. The prompt requests fabric replacement on that slot's master while preserving fold geometry, framing, camera, and light, and states four fixed poses in one send. The count control stays locked at four. The rail hides the masters and admits at most five product photos.

The **Design to photo** template requires exactly two ordered images: a target design, then a photograph of the same product structure. It requests color and graphic changes while retaining the photograph’s geometry, material detail, composition, and lighting; model, ratio, and count remain selectable. Slot labels follow the selected template. Removing the first image also clears the second so its role cannot shift. Generation uses both references in one request; it does not guarantee pixel-level fidelity or support structural redesign. Inspect each result against the original photograph before batch use.

The **Viral hero variants** card (`tpl-viral-hero`) sits on that same track and applies through the same built-in template path. The reader uploads one image on the ordinary rail. That image may already show a person and a scene, with the product as one part of the picture, such as sunglasses at the beach or a cap in a cafe, or it may be a product hero with no person, including a white shot, a still life, or a shot whose background holds props such as books or toys. Source ownership does not change the prompt. The prompt asks for another shoot of the same hero that is not the source: keep the product's category, construction, color, material, logo, and identifying marks, and keep how the product sits on the person. A hat may be a baseball cap or a knit hat with a pompon; it stays on the head, and the prompt does not require a baseball cap. When a person is present, randomly swap the model, hair, scene, and clothes, at least three of those four; when the product is that garment, its cut, color, pattern, material, and logo stay, and only clothes that are not the product may change. When no person is present, add no person, body, or hand; swap the background and the props already in frame. A product hero with no props only changes the background and the surface it sits on, and stays a product hero. When one send asks for several images, each one picks its own combination. Every slot receives that same prompt, and the slots do not coordinate. A reprint and a changed product both fail. The card does not open two named slots. The aspect ratio stays locked at 1:1. Model stays selectable, and the count choices remain 1, 2, 4, 6, and 8. Send calls `image2.generate` and does not enter the product-set pipeline. Send refuses until that source image is attached.

Dragging any card (or holding `Alt` and pressing an arrow on a focused one) stores the whole displayed order through `setTemplateOrder`, built-in ids included. The track and the chip menu still draw **拆分图层**, **透明背景**, and **批量 Logo 处理** first, in that order, ahead of that stored list and ahead of templates the reader saved. Cards the list names keep that relative order after those three. Built-in cards the list omits keep catalog order, and a template this build no longer ships simply never matches a card. Because the track itself is a blank-Session affordance, the chip's template menu carries a **管理模板** entry that opens the same cards in a dialog where they can be arranged, renamed, and retired at any point in a Session. That dialog, and the history dialog, size the Modal card itself so the per-row actions stay on screen; saved cards are the ones that can be deleted. The Host is the single source of both the templates and their order; this package keeps one root-scope cache of what it last read, and every mutation re-reads it.

A successful save closes the naming dialog and reports through `shell.overlay`: a success toast names the template and offers **查看**. While Image2 holds the composer and the track is on screen, **查看** scrolls that card into view; while the track is folded, it opens **管理模板** and scrolls the matching row. A save raised from the history dialog leaves that dialog open over both, so **查看** closes it first and the card is located only once nothing covers it. The toast belongs to no Session, so the dock of the Session in front answers it: when Image2 does not hold the composer (a save from the job card of an older conversation) **查看** first enters Image2 mode for that Session, as picking the chip does, because the track and **管理模板** only exist while the mode is on; a press that no dock answers within 10 seconds is dropped, so it cannot switch a later Session. The card keeps a brief border emphasis. `prefers-reduced-motion: reduce` drops the flash and keeps a steady border, and the scroll still happens. The new id is written at the front of the stored order through the existing `setTemplateOrder`, without reshuffling the rest. Those three built-in cards still draw before it. A failed save stays on the dialog's error and does not show this toast. The notice is not persisted. A press on the notice itself runs the same locate as **查看**. The locate scroll is instant, and if scroll-snap leaves the card outside the track the track's scroll offset is corrected. A template list that answers after a newer read is discarded.

### Models, quality, effort, and background

The composer offers GPT Image 2.5, GPT Image 2.5 Sunburst, GPT Image 2.6, GPT Image 2.6 Sunburst, Nano Banana 2.1, and Nano Banana 3. It defaults to GPT Image 2.5 Standard where permitted. For ordinary generation, the quality control lists only the sizes supported by the model and the account. Nano Banana 3 starts at 2K when permitted. Both Sunburst models start at 2K and offer an effort submenu. The model dropdown offers permitted reference comparisons. For other primary models, Nano Banana 3 appears as a comparison when the account can use that reference model and 2K. Users can select a subset or turn off comparison. The chip counts the additional calls, and the job groups all reference results below the main gallery. Selecting a result can use it as a reference in the composer. Existing jobs retain their recorded model and size badges. **Edit again** restores the prompt, references, and settings for a new run and converts retired model or size choices to their replacements.

### Aspect ratio, count, and their glyphs

The ratio segment lists the five ratios this surface and the Host both accept — `1:1`, `3:4`, `9:16`, `4:3`, `16:9`. Every row leads with the shape its own tag names: a rounded rectangle drawn at that width:height out of the same table the gallery's tile sizing reads, so the list is legible as pictures before it is read as labels. The segment's own leading glyph is the current ratio's shape rather than a generic mark, which is also all that survives when a narrow composer row collapses the segment's text. The count segment offers 1, 2, 4, 6, or 8 parallel images.

### Looking through the generation history

The history dialog reads the workspace-level rows the Host owns and shows each run as what it made: the pictures first, then the prompt, then the time, model, ratio, and count it ran with. Reference-model images and statuses appear in the same collapsed area as the live card. With no rows yet, the dialog hides search and the favorites filter and offers a create-first action that closes and returns focus to the composer. Once rows exist, a run is searched by the prompt the reader wrote — never the compiled one, which carries reference numbering they never typed — filtered to favorites, and grouped by the day it ran on (today and yesterday by name, every older day by its date). Rows render a page at a time rather than all at once. Each run can be reused through the same fill as **Edit again** (the original prompt, `@subject` chips that still exist, references, settings, and an inspiration template that still exists return to the composer; an occupied composer asks before replacing, references that no longer resolve are skipped with a notice above the composer, and a subject the session no longer has stays as plain `@name` with a notice above the composer), re-attached as references, or saved as a template; each individual picture can be opened full size, downloaded at full resolution, or continued from on its own. Deleting a run asks first, and removes only the history row — the images themselves stay in the attachment store.

### `@subject` references

`ui-image2` registers an `image2-subject` source with the shared `@` pipeline. It offers candidates only while this chip holds the composer focus on a non-structured template — the chip pushes that fact into the Session's subject registry, and the registry is what the source and the reference codec read. A subject is one named picture, created from an upload, a reference image already on the rail, or one of this Session's twelve most recent generated images; the library is Session-scoped (Mono's semantics), so it is never persisted and its uploads are released with the Session scope.

The interceptor accepts only attempts captured with Image2 focus. Exiting before delivery rejects the attempt and restores its draft; switching into Image2 cannot claim an earlier ordinary or reverse-prompt Send. Withdrawing the input slot or unloading the plugin releases only Image2 focus, so a new ordinary Send can proceed while another tool’s newer focus remains intact.

At Send, the interceptor plans the whole submission from the composer's own view of the attempt: rail attachments keep their order, `@subject` pictures follow in the order their chips appear in the text, and a subject whose picture is already attached reuses that slot instead of sending it twice. Each subject occurrence is then rewritten to `参考图N（name）` for the position it actually occupies, with a trailing numbering note, and the compiled text rides as `generationPrompt` while the untouched draft stays the displayed `prompt`. A merge over six images is refused with a localized error rather than truncated.

A subject cannot be sent where nothing would compile it: outside Image2, and under a structured dual-slot template, the reference codec rejects serialization, which fails the attempt and restores the draft with the chip intact — a bare `@name` with its picture silently gone never reaches an ordinary conversation. Removing a reference image from the rail removes the subjects derived from it and their chips in the same gesture.

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

- [`generate_image` tool](../../media/tool-generate-image/README.md) — the model-facing schema and Host result contract
- [Image2 mode host Remote](../../media/image2-mode/README.md) — the `image2` Host Remote and job lifecycle
- [Locale-owned client UI copy](../../../.agents/notes/implemented/architecture/2026-08-23-locale-owned-client-ui-copy.md) — how this surface's copy reaches the `t` seat

-----

<a id="model-experience"></a>
## Model Experience

None, as this is a browser-side presentation layer over durable tool results and ignorable Image2 job events; dsh-tool-generate-image and dsh-image2-mode own the Host faces.

#### KV Cache effect

None.

## Known Limitations and Deferred Work

- **Viral hero variants are prompt guidance**: `tpl-viral-hero` cannot make the service reject a reprint or a changed product, and the slots do not coordinate different combinations. Review a person shot for a new model or scene and an unchanged product garment, and a product shot for an added person, before batch use.
- **The scarf masters are reference guidance**: the current service has no mask, depth, or contour controls; neither pixel-identical folds nor accurate product patterns are guaranteed. Review geometry, pattern scale, color, and fringes before batch use. The card carries a fringed and a fringe-free master set behind its **围巾边缘** choice: the user picks 有流苏 (the default) or 无流苏 to match the product. Re-rolls and slot retries keep each slot on its recorded master; saved inspiration cards keep prompts and settings, not the built-in masters, so use the built-in card for the four-pose send.
- **Meta is authoritative for the toolview**: images missing from a settled result's meta (window truncation, malformed entries) simply do not render; the row never falls back to guessing attachment ids.
- **No streaming progress on the tool call**: the chat tool is one settled result; live slot states belong to the Image2 job Node.
- **History is workspace-level**: deleting a Session does not cascade into Image2 history rows, and deleting a row does not delete the pictures it produced.
- **A saved template does not own its picture**: the card points at a stored image, so a template whose attachment is gone still applies its prompt but draws an empty frame.
- **A running job cannot be stopped**: the stop control was removed rather than kept honest — every slot of a run is already in flight, so nothing this surface can send would end it earlier.
- **No product-set / seed / negative / `templateId` on the tool schema**: templates compile only in this client, and the model-facing `generate_image` tool is unchanged by the composer's model, quality, effort, and subject controls.
- **Subjects do not survive a reload**: the library is Session-scoped browser state, so a restored draft keeps the literal `@name` text without the picture it stood for; nothing fabricates the lost association.
- **A committed split cannot be undone here**: the boxes are fully editable before the cut, but once committed the panels are ordinary attachments and no surface on this plugin deletes them.
- **A subject built from a rail image dies with that image**: a committed send clears the rail, which removes the subjects derived from it — an upload or a history image stays reusable.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

Template application, draft serialization, and reverse-prompt handoff live in `src/client` stores and composer glue, while engaging the mode is a composer tool focus request (`setFocus`); the keyed toolview and gallery are pure presentation over persisted result metadata. Locale keys resolve from the `image2` namespace; keep the `zh` dictionary as the key-set source of truth and the `en` dictionary a complete mirror.

No runtime invariant companion is published; the plugin owns slot registrations and per-session view state released by the same effect disposers, and galleries read durable tool-result metadata or Image2 job snapshots the Host already owns.

</details>
