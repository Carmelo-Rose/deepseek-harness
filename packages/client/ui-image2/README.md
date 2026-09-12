---
description: "Browser-half Image2 surface: the generate_image toolview, the composer tool chip with template/model/quality/aspect/count segments (effort nested in the model flyout), Session `@subject` references, structured dual slots, the panel-split confirmation, and the job history dialog."
kind: "package-reference"
---
# @deepseek-ai/dsh-client-ui-image2

English | [中文](README.zh.md)

## Summary


The Image2 browser surface: the keyed `generate_image` toolview — prompt-titled batch row, selectable gallery, overlay continue and download actions, lightbox — plus, when the Host mounts `image2`, the composer tool chip, template track, model and per-model-quality selector, the `@subject` reference library, structured dual slots, Send interceptor, job Conversation Node, the panel-split confirmation and its committed-split Node, history dialog, and reverse-prompt handoff. It reads durable tool-result metadata or Image2 job snapshots the Host already owns, and never guesses an attachment id.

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

Mount the client plugin in the Web composition. The `generate_image` toolview registers unconditionally; the composer-mode pill and dock require the Host to mount `image2` and the shared locale infrastructure.

### When to choose it

Choose Image2 when a conversation must produce and review generated images with template, model, quality, effort, aspect, and count controls, named `@subject` references, and a persisted job history. The focused chip replaces plain attachment Rail composition for Image2 sessions; without the nested plugin the web shell still renders settled `generate_image` results through the toolview.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

| Slot | Kind | Role |
|---|---|---|
| `tool.call.toolview` (key `generate_image`) | keyed | Replaces the generic tool row for `generate_image` calls: running/ok/partial/failed/error/stopped row states, the gallery of committed attachments, and the failed-slot list. |
| `conversation.input.left` | list | The generate-image composer tool chip, built on the shared `ModeChip` primitive: idle it is one segment; focused it carries the template target segment, the model and quality segments, the aspect and count segments, and the shared exit control, all in the composer tool row. Absent when this nested plugin is not composed (Host `image2` missing). |
| `conversation.input.dock` | list | Template card track (UI default aspect `9:16`), the history dialog, and the subject creation panel, shown while this tool holds the composer focus. |
| `conversation.input.attachments` | chain | Structured dual slots when `owner.presentation.kind` is `structured`; otherwise the default rail. |
| `conversation.chat.node` (key `image2-job`) | keyed | Live/settled Image2 job: prompt-titled batch, selectable gallery, direct image-overlay circular FABs, soft stop. |
| `conversation.chat.node` (key `image2-split`) | keyed | One committed panel split: the panels as ordinary gallery tiles, with the same download, selection, and continue-from-this-image actions a generated result has. |
| `tool.call.imagePrompt.actions` | list | “Use this prompt to generate”: fills the composer draft and turns the mode on; does not attach the source image. |

The gallery reads only durable `tool/result.meta` (attachment references; never `data:` URLs) and resolves bytes through `ctx.conversation.resolveImage`. Job Nodes replay ignorable `image2/job-*` checkpoints. Whether the mode is on is owned by `ctx.conversation.toolFocus`, never by this package's store; the per-session `dsh.image2.mode.v3` store persists only the settings the mode runs with (template, model selection, aspect, count); the key carries a version suffix because the store persists whole-value with no merge-on-load, so a shape change retires the old key instead of patching around a rehydrated gap. Send while the mode is on calls `remote.image2.generate` and does not enter the agent loop.

The toolview shows a waiting panel until the result settles, explicit failure and stopped messages, and an expandable complete prompt. Result previews preserve composition, use the requested aspect ratio, and scroll long-form images. Idle tiles show only the image; desktop hover or focus overlays circular continue-create and download controls along the image bottom-right, while coarse pointers keep the same direct controls visible without an overflow menu. A compact bottom-right selection dock keeps the count and continue action readable while icon-only download and clear controls reduce feed obstruction. Single results use a large preview up to 560px wide; multiple results use two columns and collapse to one on narrow screens. Pixel dimensions appear on hover/focus; selection checkboxes appear on hover or stay visible once any tile is selected. The first-use template track uses compact thumbnail entries and direct access to history; structured reference wells retain the full uploaded image. Status updates are announced, controls expose keyboard focus, and touch targets expand on coarse pointers.

### Splitting a collage into its panels

A generated image is often several shots on one canvas. Every committed tile of a job Node (and of a split Node — a panel that is itself a collage is no different) carries a split action beside continue-create and download. It opens a confirmation that draws what the Host proposed over the picture itself, numbered in cut order, and only the reader's confirmation commits anything: the dialog says how many panels were found, that nothing was found, or that detection failed, and in the latter two the cut stays unavailable until the reader lays boxes out in its place. Escape, the backdrop, and either close control end it. A late answer — the reader closed the dialog, or opened a second tile while the first was still measuring — never reopens or overwrites what is on screen.

Detection proposes; it does not decide. Every box the confirmation draws is editable — dragged whole, resized from any edge or corner, removed, added, re-laid as an even grid, or retargeted to a chosen output ratio — and a picture detection read as one whole can still be divided by hand. What the Host is asked to cut is whatever the boxes say at the moment the reader confirms, so its `splitPanels` verb never learns that any of this exists.

The committed panels arrive as their own Conversation Node, rebuilt from the `image2/split` session event rather than from anything this package kept, so a reload shows the same card. The toolview gallery (a `generate_image` result) offers no split action: splitting needs the `image2` Remote, which that surface deliberately does not require.

### Models, quality, effort, and background

The chip shows five model names — GPT Image 2, GPT Image 2.5, GPT Image 2.5 Flare, GPT Image 2.5 Sunburst, Nano Banana 2 — and a per-model quality control (standard and/or HD 2K/4K, whichever the model's capability table exposes). Vendor variant ids (`-vip`, `-fast`) never appear: the Host resolves them from the model + quality route the chip sends. A model switch carries the current quality/size across when the target accepts it, else clamps to that model's default. There is no standalone effort control: hovering (or focusing) a model row that takes a compute-effort tier — Flare (`low`/`medium`/`high`) or Sunburst (`low`/`medium`/`high`/`xhigh`/`max`; vendor-confirmed, neither takes `auto`) — opens a nested flyout on that row (the checkmark tracks both the model row and its live tier), and a plain click still selects the model outright: it carries the current effort across when the target's own tier list still takes it, and otherwise lands on that model's own default (`medium` for Flare, `high` for Sunburst — a product default, not a vendor one) rather than leaving it unset. Plain `gpt-image-2` / `gpt-image-2.5` only ever take `auto` (nothing to expose), and HD `gpt-image-2` (the VIP route) always sends `quality: 'medium'` since that is the only value its vendor route accepts. A transparent background is not a chip control — the **透明底图** template forces a VIP route (`GPT Image 2` at HD 4K) with `background: transparent` in one pick. Reusing a history row restores the model selection that row ran with (axes included), and a per-slot retry replays the row on the Host, never the chip's current settings.

### Aspect ratio, count, and their glyphs

The ratio segment lists the five ratios this surface and the Host both accept — `1:1`, `3:4`, `9:16`, `4:3`, `16:9`. Every row leads with the shape its own tag names: a rounded rectangle drawn at that width:height out of the same table the gallery's tile sizing reads, so the list is legible as pictures before it is read as labels. The segment's own leading glyph is the current ratio's shape rather than a generic mark, which is also all that survives when a narrow composer row collapses the segment's text. The count segment offers 1, 2, 4, 6, or 8 parallel images.

### `@subject` references

`ui-image2` registers an `image2-subject` source with the shared `@` pipeline. It offers candidates only while this chip holds the composer focus on a non-structured template — the chip pushes that fact into the Session's subject registry, and the registry is what the source and the reference codec read. A subject is one named picture, created from an upload, a reference image already on the rail, or one of this Session's twelve most recent generated images; the library is Session-scoped (Mono's semantics), so it is never persisted and its uploads are released with the Session scope.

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

- **Meta is authoritative for the toolview**: images missing from a settled result's meta (window truncation, malformed entries) simply do not render; the row never falls back to guessing attachment ids.
- **No streaming progress on the tool call**: the chat tool is one settled result; live slot states belong to the Image2 job Node.
- **History is workspace-level**: deleting a Session does not cascade into Image2 history rows.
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
