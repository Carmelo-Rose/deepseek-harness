# Agent Note: Image2 re-roll, saved inspiration templates, and a readable history

Status: implemented

English | [中文](2026-09-14-image2-reroll-saved-templates-and-history.zh.md)

## Problem

Three complaints about the Image2 surface, from the person using it daily:

1. A settled batch offers no way to run the same prompt again. The only re-run is `retrySlot`, and the gallery offered it on failed tiles only, so "that is close, give me another roll" meant retyping the prompt — or reusing a history row, which loses whatever the composer currently holds. Meanwhile the running batch shows a **停止** button that does nothing anyone can observe: Image2 opens every slot of a run at once, so a soft stop has no unstarted slot left to block and the vendor bills and finishes the work regardless.
2. The seven inspiration templates ship in code. A prompt that turned out well has no way to join them, so the reader's own best prompts live in a history list they have to scroll and read rather than on the card track they actually pick from.
3. The history dialog was a text list: one line of prompt, `ratio · count`, and four text buttons per row. It shows none of the pictures the run made, cannot be searched or filtered, has no sense of when anything happened, renders every row at once, and deletes on a single click.

## Decision

**Re-roll is a new job, in-place retry is the old one.** `ctx.image2.regenerate({ sessionId, jobId })` reads that job's history row and starts a fresh job from it — same prompt, compiled prompt, references, model, ratio, and slot count — with a new `jobId`, its own Conversation Node, and its own history row. The original keeps its images, which is the whole point of asking for another roll. `generate` and `regenerate` share one private `startJob`, so the event trail, entitlement metering, and history write cannot drift between the two entry points; the row's model is re-admitted against entitlements, so a downgraded account cannot keep running a model off an old row. Committed tiles now also carry a per-tile re-run, which is `retrySlot` unchanged — the two live side by side because they answer different questions: fill this hole, or roll the whole batch again.

**The stop control is removed rather than kept honest.** The Host `cancel` verb stays (it is a real soft stop over the kernel, and the `stopped` snapshot state still replays in old sessions), but nothing in the browser calls it. A button that cannot deliver what its label promises is worse than its absence.

**Saved templates are Host-owned, in their own domain.** `image2_templates` (version 1) holds the `templates` table keyed by template id and the reader's card arrangement in the domain's global slot. It is separate from `image2_history` on purpose: a template outlives the run it was saved from, so deleting that run must not take the template with it. A template records the prompt plus the model, ratio, and one already-stored image from the run — the thumbnail is an attachment reference, so a card shows what its prompt makes without copying bytes.

**One card list, two sources.** `image2TemplateCards` merges this build's templates with the saved ones and applies the stored arrangement: ids the arrangement names come first in that order, everything else follows in its natural order, and an id no card answers to contributes nothing. The track, the chip's template menu, and the manage dialog all render that one list, and `applyImage2Template` takes a card rather than a built-in template, so a saved prompt reaches the composer exactly the way a shipped one does. The arrangement is stored as the whole displayed order on every drag, built-in ids included, because a partial list would drop every unnamed card to the tail on the next read. The Host never interprets those ids: built-in ids belong to the client, and a retired one simply never matches.

**Management has a home that outlives the track.** The track is a blank-Session affordance that retires after the first generation, so the chip's template menu gained a **管理模板** entry opening the same cards in a dialog where they can be arranged, renamed, and retired at any point in a Session. Arranging works by drag and by `Alt` + arrow on a focused card, so it is not pointer-only.

**The history dialog shows what each run made.** Rows lead with the pictures, then the prompt, then time, model, ratio, and count. Search matches the prompt the reader wrote — never the compiled one, which carries `参考图N` numbering they never typed — a favorites filter narrows to starred rows, and rows group by the calendar day they ran on (today and yesterday by name, older days by date) and render a page at a time. Each picture can be opened full size, downloaded at full resolution, or continued from on its own; deleting a run asks first. The filtering, grouping, and paging are pure functions in `history-view.ts` rather than component state, so they are tested without a DOM.

## Alternatives considered

**Re-roll as N parallel `retrySlot` calls.** Every tile of a settled job could be retried at once, which needs no new Host verb. It loses twice: `retrySlot` is serialized per job id, so an eight-slot batch would run eight sequential single-image jobs, and it fills in place — the reader would watch the pictures they wanted to compare against disappear one at a time.

**Saved templates in browser storage.** The composer already persists its settings in `localStorage`, and templates are UI composition state by one reading, so the same store was the cheap answer. It loses on what the reader is actually doing: they are accumulating their own prompts over months, and a cleared cache or a second machine would silently empty the track. Storage-domain is where this product keeps things a person would be upset to lose.

**Arrangement as an `order` number on each template row.** Sorting by a per-row field is the usual shape, and it avoids a global slot. It loses because built-in templates are code, not rows: they have to be arrangeable too, so the order has to name ids no table holds. One list in the global slot says exactly that, and it is one write per drag rather than one per moved card.

**Keeping the stop button and making it hard-abort.** The kernel takes an `AbortSignal`, so the button could be made to mean something. It loses on cost: the vendor request is already in flight and already billable, and a hard abort after start can leave a job without its `image2/job-end` event — a worse outcome than a run that finishes and is simply not looked at.

## Consequences

- **The composer store key moved to `dsh.image2.mode.v4`.** `templatesOpen` joined the persisted shape and `templateId` widened to hold a saved template's id; the store persists whole-value with no merge-on-load, so the old key retires and every reader's model/ratio/count preference resets once.
- **`Image2Failure` gained `template-not-found`.** Every consumer switching on the union sees a new arm.
- **A saved template does not own its picture.** The card points at a stored attachment; if that attachment is ever removed, the template still applies its prompt and draws an empty frame.
- **History deletion still only deletes the row.** The pictures a deleted run made stay in the attachment store, which is now stated in the dialog's own copy rather than left to be discovered.
- **The `cancel` Remote has no caller.** It is kept as a working Host operation for a future consumer that can use it honestly; if none appears, retiring it is a separate, mechanical change.
- **Dialog card width and Windows drag** live in [the Image2 dialog presentation fix](../bug-fix/2026-09-15-image2-template-history-dialog-size-and-drag.md).
- **The scarf fold joins the built-in track** in [the scarf studio-fold template](2026-09-15-image2-scarf-studio-fold-template.md).
