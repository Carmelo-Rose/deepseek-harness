# Agent Note: A generated collage is split into its panels from the gallery

Status: implemented

English | [中文](2026-09-11-image2-panel-split.zh.md)

## Problem

Image2 routinely returns one picture that is several pictures: a hero shot beside a stack of three, a 2×2 grid, a column of stripes — panels laid on one canvas and separated by a thin band of one colour. The harness had no notion of that. The whole canvas was one attachment, so a reader who wanted the third shot on its own had to download the sheet and cut it in an image editor, and none of what the gallery already offers per image — download, selection, "generate from this image" — reached a single panel.

The obvious reach is for a vision model, or for one of the OpenCV panel-splitters written for comics. Neither is right here. The layout is drawn, not depicted: the separator is a band whose every pixel carries one colour, running edge to edge, and reading it is arithmetic over a greyscale plane. And `sharp` (libvips) is already a dependency of this repo — `attachment-local` normalizes with it, `product-pipeline` composes with it — so the raster half costs no new runtime, no Python, and nothing extra to install on a deployment.

## Decision

Two Remote operations on `ctx.image2`, not one. `detectPanels` reads a stored image and proposes boxes, committing nothing. `splitPanels` cuts the boxes the caller confirmed, commits each panel through `attachments.saveImages`, and appends one ignorable `image2/split` session event naming the source, the boxes, and the panels.

Splitting never happens on detection alone. A reading of pixels can be wrong in ways a person spots instantly, and a wrong split would otherwise land as a row of committed attachments nobody asked for. Separating the two operations makes the guess reviewable before it costs anything, and it is what lets the client draw the proposal over the picture itself — and, because the boxes the second operation takes are the client's own, correct that proposal rather than only accept or refuse it.

Committing panels as ordinary attachments is the other half of the decision. A panel is then a durable `ImageAttachmentRef` like any generated image, so every gallery behaviour that already exists — the lightbox, per-tile download, the selection dock, "generate from this image" — works on it without a line of new UI, and the split survives a reload because the session log, not the browser, owns it.

### Detection is geometric, and says so when it cannot read a layout

`detectImage2Panels` (pure, `split-detect.ts`) runs a recursive XY-cut over a greyscale plane. A line of pixels is a separator candidate when its standard deviation is at most 4 levels: brightness alone cannot tell a white gutter from the white puffer jacket that fills the sample this was built against, but texture can — a photographed row keeps variance even where it is uniformly bright. A run of flat lines also breaks where the mean level jumps, so a gutter running into a flat plate is two things rather than one, which is what lets a blank panel be dropped instead of swallowing its own gutters.

Each level cuts along the axis carrying the thicker interior band and recurses into the pieces with the other axis re-measured, so `1+3`, `2×2`, and a column of stripes all read without a grid being declared. A band at an edge is a margin: it is trimmed, never cut on. Bands thinner than 0.2% or thicker than 12% of their axis are not separators, pieces below 6% of their block are trim, and the recursion stops at depth 4.

A collage that draws no such band at all — panels butted straight together, or parted by a line one pixel wide that survives neither the encoder nor a reduction — is cut a second way. It is read on the lines where the picture changes across in full, which is what a panel edge does and what nothing inside a photograph does: a horizon or a doorframe changes a stretch of the line, never all of it. A seam is seeded by one such line and grown outward over the weaker lines beside it, which covers the ramp into a one-pixel gutter and back out of it; a band counts only where the lines flanking it carry different pictures, so a pale strip losing its last texture inside one photograph stays picture rather than becoming a cut.

A reading that yields fewer than two panels, or more than `IMAGE2_MAX_PANELS` (16, chosen to stay under the default `maxImagesPerMessage`), is reported as an empty proposal — "nothing to split", an answer rather than an error. The confirmation says so and offers the reader a way out rather than a dead end: an even grid over the picture, and boxes they draw themselves. Guessing would still be worse than declining; what changed is that declining no longer means abandoning the split.

`split.ts` is the only part that touches an encoder: it measures on a copy reduced to a 1024px longest edge (a gutter is a property of the layout, not of the resolution), projects the boxes back onto the stored pixels, and cuts with `sharp().extract()` so a panel is exactly the pixels the original carried. Panels keep their source's encoding family — an animated GIF yields a still PNG — and are numbered under the source's own display name.

### The confirmation, and what a late answer may not do

Every committed tile of a job Node carries a split action. It opens a dialog that draws the proposed boxes over the display version of the picture, numbered in cut order, with the count, the empty reading, or the failure on one line; only `ready` enables the cut. The committed panels arrive as their own `image2-split` Conversation Node.

The flow numbers each confirmation with a token that every answer is checked against. A reader who closes the dialog mid-detection, or opens a second tile while the first is still measuring, cannot have a late answer reopen the dialog or overwrite what is on screen.

### Detection proposes; the reader may overrule it

Reviewable is not enough on its own. A reader who can only approve or abandon is stuck the moment detection reads a seamless collage as one picture, or reads a seam that is not there — which are the two ways a pixel reading is actually wrong. So every box the confirmation draws is editable: dragged whole, resized from any edge or corner, removed, added, re-laid as an even grid, or retargeted to a chosen output ratio, one box at a time or all at once. A box under a chosen ratio keeps it through a resize, driving the axis the drag does not move and holding the edge or corner opposite the pointer still, so the handle stays under the finger that grabbed it; and a ratio is always fitted into the region the reader last said they wanted, never into what a previous ratio left behind, so stepping through ratios cannot whittle a panel down a size at a time.

All of that stays on the client, and the correction is deliberately not a second opinion the Host takes. `splitPanels` cuts the boxes it is handed, so no detection pass has to be kept in step with a reader's edits, there is no partially-adopted reading to reconcile, and the session event records the layout that was actually cut — which is the only thing a reopened Session can rebuild from. The geometry is plain arithmetic over the source image's own pixel space, the same space the verb already takes, so nothing about the protocol moved to accommodate it.

### Where it does not appear

The `generate_image` toolview offers no split action. That surface deliberately loads without the `image2` Remote, and splitting needs it; the action lives on the composer-mode job Node and on split Nodes themselves, where the Remote is always present.

## Alternatives considered

**A vision model.** Reading a layout looks like perception, so a model that sees the picture is the obvious reach. It loses because this layout is drawn, not depicted: the separator is a band whose every pixel carries one colour, running edge to edge, so reading it is arithmetic over a greyscale plane rather than recognition. A model call per detection re-derives that arithmetic at a cost the pixels do not carry.

**One of the OpenCV panel-splitters written for comics.** Those libraries already solve "cut one sheet into panels", so the reach is natural. It loses on runtime cost: it would add Python and OpenCV to every deployment for a computation `sharp` (libvips) already covers — `attachment-local` normalizes with it, `product-pipeline` composes with it — so the raster half costs no new runtime and nothing extra to install on a deployment.

**Re-running detection with the reader's corrections as hints.** A reader who has moved one box has, in effect, told the detector something, so a second pass fed those corrections could converge on a better reading than either the first pass or the reader's own arithmetic. It loses because the two would then have to agree: a pass allowed to move boxes the reader placed makes every drag depend on a round trip, and where it disagreed it would be asking the reader to argue with it. Hand editing is the escape hatch from a reading that cannot be trusted, not a second reading to be trusted more.

## Consequences

Separating detection from the cut, and committing panels as ordinary attachments, is what the decision bought: every gallery behaviour that already exists — the lightbox, per-tile download, the selection dock, "generate from this image" — works on a panel without a line of new UI, a split survives a reload because the session log owns it, and a wrong reading is reviewable before it costs anything. What it knowingly gives up:

- **Correction is by hand, not by a second reading.** A reader who sees detection miss a seam, or invent one, adjusts the boxes themselves; nothing lets them point at the seam they meant and have the detector look again, and a layout whose pieces are cut from one uninterrupted photograph is still read as nothing to split, because the second pass needs the picture to change across a whole line.
- **No agent tool.** Splitting is a reader's gesture here, not a model-callable operation. A `tool-image-split` over the same kernel is the natural second step if a workflow needs it.
- **No separate package.** `split-detect.ts` and `split.ts` live in `image2-mode` because it is the only consumer. They are exported from the package root, so lifting them into a shared package later is a move, not a rewrite.
- **No history row, and no undo.** `image2_history` holds generation jobs; a split is recoverable from its session event alone.
