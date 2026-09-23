# Agent Note: Product pipeline person identity from a completed paid portrait

Status: implemented

English | [中文](2026-09-20-product-pipeline-generated-page-identity.zh.md)

## Problem

The [scarf shelf decision](2026-09-19-product-pipeline-slot-masters-and-scarf-shelf.md) gave a paid slot exactly one way to carry a person: a `master` asset with `role: 'person'`, committed into the bundle, hashed in `manifest.json`, and read at validation time. It considered and rejected reusing a generated page as identity for later pages, because only an external master kept the product references the sole authority for appearance, and the kernel made no cross-page identity promise.

That rejection leaves styles with no supplied person uncovered. `scarf-sweet-model-v1` is one: the customer supplies a scarf, not a model, and the intended look — a sweet, approachable East Asian adult in a warm studio — is itself a generation target. With no person reference, every portrait page reinvents a face, so a six-portrait set reads as six different people, and the set fails the one thing the style exists to deliver. Authoring a person master is not a way out: the style has no photograph to commit, and committing a generated face as a bundle asset would freeze one vendor output into the package.

## Decision

`modelSlots[id]` accepts a fourth optional member, `identityFrom: '<two-digit page id>'`, naming another paid portrait whose **completed JPEG** becomes this page's reference image 1.

`loadProductTemplate` validates every declaration before any generation: both the page and its source must be paid `model` pages in the detail design, the source must exist in `modelSlots`, and the page may not name itself, may not chain through a source that itself declares `identityFrom`, may not declare a `master`, and may not be `color: 'hero'`. Any violation throws `product-pipeline: invalid identity source for page <id>`. A person reference is therefore always one paid portrait, never a bundle asset, never a chain, and never a page that already owns reference image 1.

`runImagesBranch` generates in two passes: pages that other pages name first, then the rest. A dependent reads `<staging>/<baseName>_<source>.jpg` as its only master path, so the vendor sees the delivered bytes rather than a re-encoded asset, and its prompt gains a `【人物一致性 · 参考图1】` clause that limits the reference to face, features, skin tone, apparent age and hair while keeping product fidelity on images 2 and later. A dependent whose source is absent from the run's records fails with `person reference page <source> is incomplete; retry it with this page` and spends no paid call; completed records whose source is missing from the publication are dropped, so the dependent is regenerated rather than reused.

`openDetailPublication` accepts `identitySources` (dependent page to source page) and deletes a completed dependent's record and JPEG when its source is not complete, so a lost or damaged person reference invalidates its dependents durably. `runProductSet` passes that map and expands `onlySlots` to include every dependent of a selected source, so replacing a published person also replaces the portraits built on it.

The Shomarne / Scarf shelf ships `scarf-sweet-model-v1` (Scarf · Sweet consistent model, experimental) under the same thirteen-page, twelve-paid-generate shape as the other scarf bundles. Page 01 establishes the person; pages 04, 05, 08, 09 and 10 follow it.

## Alternatives considered

**Keep this decision's rejection and ship master-based identity only.** Rejected: the sweet style has no supplied person to commit as a master, so the shelf could not ship the style at all. The earlier rationale survives intact — the person reference stays non-authoritative for product appearance, and the products keep image 2 and later.

**Author a person master asset for the style.** Rejected: it freezes one vendor output into the package as a hashed bundle asset, makes that output the authority for every future run, and turns a style the shelf generates into a photograph the shelf ships. A generated portrait is a per-run artifact, not shelf content.

**Generate every portrait in one concurrent pass.** Rejected: dependents would race their source, and a concurrent run has no completed JPEG to hand the vendor. The two-pass split is what makes the reference real, and it is also what lets a failed source stop its dependents before they spend money.

**Reference the source page's request instead of its delivered bytes.** Rejected: the vendor accepts reference images, not prompts, so the delivered JPEG is the only faithful identity reference; that requirement is also why the source must finish first.

**Allow chains, so a dependent can be a source.** Rejected: one failure would cascade across a chain, ordering would need as many passes as the chain is long, and the set would drift further from the first person with every hop. Validation rejects any source that itself declares `identityFrom`.

**Allow `identityFrom` on a `hero` or `master` slot.** Rejected: `hero` pages stay on the primary colourway so the still life and details agree, and a `master` already owns reference image 1 — a page cannot have two competing identity sources.

## Consequences

- Cross-page identity now exists for styles with no supplied person. It remains subject to visual review and is documented as a style illustration rather than a guarantee.
- A paid run is no longer fully parallel: identity sources generate first, so the run's wall clock grows by the source page's duration. The live acceptance test budgets two sequential vendor calls at eleven minutes.
- Person identity is now a durable dependency between pages: a missing or damaged source JPEG invalidates its dependents' records and images, and a resumed run regenerates them instead of mixing a new face into an old set.
- Retrying a published source selects its dependents too, so a replaced person propagates through the set.
- `identityFrom` is paid-slot-only and mutually exclusive with `master`; an information page can never be a person source.
- Person references still never supply product appearance, pattern, weave, label or fringe.

## Testing

`packages/media/product-pipeline/tests/slot-masters.spec.ts` covers the validation matrix — missing source, self reference, chained source, information page, hero page, master conflict. `packages/media/product-pipeline/tests/scarf-templates.spec.ts` pins the follower prompts, reference image 1 bytes, the retry that reuses the retained source, and the failure reason when the source is unavailable. `packages/media/product-pipeline/tests/detail-publication.spec.ts` covers durable invalidation and the resumed run. `packages/media/product-pipeline/tests/loader-composition.spec.ts` publishes the bundle against mocked vendor HTTP and asserts the retry's paid-call delta. `packages/media/product-pipeline/tests/templates.spec.ts` and `packages/media/ui-product-pipeline/tests/product-pipeline.client.spec.tsx` cover the shelf entry. `packages/media/product-pipeline/tests/scarf-identity-live.e2e.ts` is the opt-in live acceptance against the real vendor.
