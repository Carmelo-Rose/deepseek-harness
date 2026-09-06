# Agent Note: Image2 subject references and model selection

Status: implemented

English | [中文](2026-09-04-image2-subject-references-and-model-selection.zh.md)

## Problem

The Image2 composer offered one implicit model and one implicit resolution. A user who wanted a higher-fidelity render, or a different vendor family, had no way to ask for either, and the history a run left behind recorded neither — so a per-slot retry could not honestly claim to re-run the same thing.

Reference images had a second, sharper problem. Image2 accepts up to six of them, but the prompt could only refer to them by position: "参考图2" meant whatever happened to be second in the rail, and reordering or removing an attachment silently changed what the sentence meant. There was no way to say *this* hat, by name, and no way to reuse a picture across several prompts in one Session without re-attaching it and recounting the positions.

## Decision

Two capabilities land in the existing Image2 surface. No new package, no change to the model-facing `generate_image` tool, and no change to the product pipeline.

### Visible models, one quality control

The composer chip shows model names beside a standard-or-HD control; vendor variant ids never surface. `packages/media/image2-mode/src/types.ts` owns the mapping, as a discriminated union plus `resolveImage2Model`. This surface was trimmed to two models and 4K-only HD in [Trim Image2 to two models and 4K-only HD](../simplification/2026-09-05-image2-trim-models-and-hd-sizes.md); the current routes are:

| UI model | Quality | Vendor `model` | `imageSize` |
|---|---|---|---|
| GPT Image 2 | standard | `gpt-image-2` | omitted |
| GPT Image 2 | hd 4K | `gpt-image-2-vip` | `4K` (sent as pixel dimensions) |
| Nano Banana 2 | standard | `nano-banana-fast` | omitted |
| Nano Banana 2 | hd 4K | `nano-banana-2` | `4K` |

Both models accept either quality, so the discriminated union's standard arm names the model choice directly and `isImage2ModelSelection` re-checks the pair at the Remote boundary. The switch rules live in `packages/client/ui-image2/src/client/models.ts`: switching models carries the current quality across, and switching quality toggles standard ⇄ HD 4K. The Image2 default is GPT Image 2 standard.

The kernel gained one optional field. `ImageGenerationRequest.imageSize` (`1K` / `2K` / `4K` — the kernel still accepts all three even though Image2 now only asks for `4K`) is written into the vendor body only when present — the omission is what selects the vendor's default resolution, so there is no "standard" value to send — and the terminal snapshot echoes the model actually sent plus, for an HD run, its requested size.

### Session `@subject` references

`ui-image2` registers an `image2-subject` source with the shared `@` pipeline (`ui-input-trigger`). A subject is one named picture, created from an upload, a reference image already on the rail, or one of this Session's twelve most recent generated images. The library is Session-scoped, following Mono's semantics: `Image2SubjectRegistry` is born with the Session scope, dies with it, and is never persisted.

**The chip owns availability.** It publishes `undefined` / `'structured'` / `'inactive'` into the registry from its own focus and template state; the candidate source and the reference codec read only that. So `@` in an ordinary conversation is untouched, and a structured dual-slot template offers no subjects at all.

**Serialization is the refusal point.** A subject chip left in the draft after Image2 lost the composer — or under a structured template — cannot be sent: its picture would vanish and the model would receive a bare `@name`. The codec rejects instead, which fails the attempt and restores the draft with the chip intact. This is why the block reason lives in the registry rather than in a React component: the codec has no session context, only a reference id.

**Submission is planned, not patched.** `ComposerSubmitRequest` now carries, beside the serialized `text`, the composer's own view of the attempt: `draftText` (the pre-serialization clipboard projection) and `references` (each occurrence's source, ref, span, and serialized model form). `planImage2Submission` uses it to merge images and rewrite the prompt in one pass — rail attachments in composer order, `@subject` pictures appended in the order their chips appear, a subject already attached reusing that slot instead of sending the same picture twice. Each subject occurrence becomes `参考图N（name）` for the position it actually occupies, a numbering note is appended, and the compiled text rides as `generationPrompt` while the untouched draft stays the displayed `prompt`. A merge over six images is refused with a localized error rather than truncated.

**Chips die with their pictures.** `SessionInput.removeReferences(match)` lets a reference owner drop its own chips; the Image2 chip watches the rail and, when an image leaves it, removes the subjects derived from it and their chips in the same gesture. A committed send clears the rail through that same path, so a subject built from a reference image does not outlive the picture behind it.

`ReferenceInsert`, `Occurrence`, the Lexical chip node, and `InputTriggerCandidate` gained an optional `thumbnailUrl`; where present it replaces the domain glyph in both the menu row and the inline chip, so a subject looks like what it stands for.

### Durable and wire shape

`Image2GenerateRequest` gained optional `generationPrompt` and `model`. `Image2JobEventData` gained both as optional fields, so `image2/job-*` events written before this change still replay and `SESSION_FORMAT_VERSION` stays at `0`. `Image2JobSnapshot` gained an optional `imageSize`.

History rows gained the originating `sessionId`, the compiled `generationPrompt`, and the `model` selection, and the `image2_history` storage-domain moved to version 1 with no `compatibleVersions` — pre-release stance: a version-0 medium is rejected, not migrated. `retrySlot` replays the row (its generation prompt, model, resolution, and references), never the composer's current settings, so re-running a hole in the grid uses the recipe that produced the grid. The subject panel reads only rows whose `sessionId` matches the current Session.

## Alternatives considered

**Expose the vendor model ids directly.** Rejected: `gpt-image-2-vip` and `nano-banana-fast` are billing and routing details. Showing five or six names where the user is choosing between three families and one quality axis makes the menu longer and the choice harder, and it welds the UI to a vendor naming scheme we do not own.

**A `quality: 'standard' | 'hd'` pair with a separate size field, freely combined.** Rejected: it makes `nano-banana-pro` + standard constructible, so every consumer has to remember to reject it. The discriminated union makes the illegal pair unrepresentable and leaves the Remote check as belt-and-braces for the wire.

**Send `imageSize: 'standard'` for standard runs.** Rejected: the vendor selects its default resolution by the *absence* of the field. Inventing a value to send would be a guess about an API we do not control.

**Cross-Session persistent subject library.** Rejected for this change: subjects hold browser object URLs and unsent draft images, neither of which survives a reload, so persistence would have to admit and store every subject picture on the Host. That is a much larger decision about durable user assets. The Session scope is also Mono's own semantics, which is what this surface is being measured against. A reloaded draft therefore keeps the literal `@name` text without its picture — deliberately, rather than fabricating an association that is gone.

**Let the codec serialize a stray subject to plain `@name`.** Rejected: it sends the model a reference to a picture it never receives. Failing the submit and keeping the chip is louder and recoverable; a silent downgrade is neither.

**Compile the prompt by re-parsing the serialized `text`.** Rejected: `@name` is ordinary text, so a subject named after something the user also typed would be rewritten twice or not at all. Passing the occurrence spans through `ComposerSubmitRequest` makes the rewrite exact, and the same information lets any future composer mode compile references its own way.

**Keep the subject panel's open flag in the `dsh.image2.mode` store.** Rejected: the `@` menu opens the panel from outside React, and reaching the store there means creating a second live instance under the same persistence key — which would cross-pollute the persisted mode settings. The flag lives on the Session registry the source already holds.

**A new `@subject`-owning package.** Rejected: subjects are meaningless outside Image2 — their availability, their compilation, and their refusal all depend on Image2's focus and template. A separate package would export a capability with exactly one legal consumer.

## Consequences

The Image2 UI now has one more axis of state to keep honest across history reuse and retry, and it pays for that with an explicit record: every run stores what it was actually asked to do. A retry is exactly reproducible; before this change it silently borrowed whatever the composer currently said.

`ComposerSubmitRequest` grew two required fields, so every interceptor and every test that constructs one must supply them; `defaultSink` grew an optional trailing projection argument. `SessionInput` grew `removeReferences`, and `IConversation` now publishes `draftImages` so a composer mode can read the rail it does not own.

Existing `image2_history` media are rejected on open until removed — accepted under the pre-release stance, and the reason the domain version moved rather than the row schema gaining optional fields.

Subjects cost one deliberate asymmetry: an upload or a history image stays reusable for the Session, while a subject built from a rail image dies when that image leaves the rail — including on a committed send, which clears the rail. Making rail-derived subjects survive would mean the registry adopting a copy of every such picture, which is a larger lifecycle than this change wants to own.

`ui-image2` now depends on `ui-input-trigger` in its client inject list and workspace dependencies. The model-facing `generate_image` tool, its schema, and the product pipeline are unchanged: nothing here is visible to the model.

## Testing

`packages/media/image-generation/tests/image-generation.spec.ts` covers the HD body field, the standard omission, and the rejected size. `packages/media/image2-mode/tests/image2-mode.spec.ts` covers the legal routes, a rejected illegal pair, the recorded prompts and model on events and history, and the retry replaying the row. `packages/client/ui-image2/tests/subjects.client.spec.ts` covers the switch rules, the registry lifecycle, submission planning (numbering, dedupe, the cap), and the source's gating and refusals; `composer-subjects.client.spec.tsx` drives the same paths through the real plugin wiring; `subject-panel.client.spec.tsx` covers the three picture sources. `packages/client/ui-conversation` covers the thumbnail on the chip node, occurrence, and view, `removeReferences`, and the sink projection; `packages/client/ui-input-trigger` covers the thumbnail candidate row.

## Related

- [generate_image and Image2 mode](2026-08-21-generate-image-and-image2-mode.md) — the surface this extends
- [Trim Image2 to two models and 4K-only HD](../simplification/2026-09-05-image2-trim-models-and-hd-sizes.md) — trims the model/quality surface this introduced and fixes the `gpt-image-2-vip` vendor encoding
