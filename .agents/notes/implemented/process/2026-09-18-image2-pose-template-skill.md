# Agent Note: Image2 pose-template authoring is a skill, and its two scripts live apart

Status: implemented

English | [中文](2026-09-18-image2-pose-template-skill.zh.md)

## Problem

Reworking the `tpl-scarf-fold` masters ([the neutral-blank note](../bug-fix/2026-09-18-image2-scarf-neutral-pose-masters.md)) produced a method, not just four images. Three findings cost three chat rounds and two vendor rounds to establish, and none of them is recoverable from the committed artifacts:

- A finished catalog photograph cannot serve as a master. It makes the model erase one pattern and paint another in a single pass, and the result drifts toward the master's own pattern every time. Only a pattern-free blank works.
- Authoring that blank fails when the request is worded as "generate" or "edit" — both invite re-synthesis, and re-synthesis discards the fold geometry. Only a retouch framing holds it.
- Attaching a visual sample for the target color makes the model copy the sample's pose too. Color has to arrive as hex text.

The normalization rules are equally unrecoverable: pad, never crop, or the fringe and the hem go; re-encode, or the synthesized image's C2PA manifest triples the inlined module. The packaging itself had been done with `System.Drawing`, a Windows-only API that cannot be committed as the repeatable path.

The next category — a different fabric, a different pose set — would re-derive all of it.

## Decision

The workflow ships as the skill [dsh-add-image2-pose-template](../../../skills/dsh-add-image2-pose-template/SKILL.md), not as a cookbook document. It is a procedure with a decision gate at its head ("is this category separable into fabric and fold?"), a fixed prompt skeleton, and a step order whose violations are the actual failure modes. That is what a skill is loaded for — a `docs/cookbook/` page is read when an author already knows they need it, and the authors who most need these rules are exactly the ones who do not know the rules exist. The category-specific material — the four filled-in scarf prompts, the palette, the slot-to-reference map — sits in `references/scarf-fold-case.md` so the skill body stays category-independent.

The two scripts split by nature, not by subject:

- The packager, [packages/client/ui-image2/scripts/author-pose-master.ts](../../../../packages/client/ui-image2/scripts/author-pose-master.ts), is deterministic and its output is committed source. That makes it a generator, and generators live beside the package they generate into, following [product-pipeline/scripts/author-template.ts](../../../../packages/media/product-pipeline/scripts/author-template.ts). It is gated: [tests/author-pose-master.spec.ts](../../../../packages/client/ui-image2/tests/author-pose-master.spec.ts) is picked up by the default lane's `packages/*/*/tests/**/*.spec.{ts,tsx}` glob and asserts exact padded ratios, zero source-pixel loss, an EXIF/ICC/C2PA-free JPEG, and the emitted module text.
- The vendor driver, `.agents/skills/dsh-add-image2-pose-template/scripts/neutralize-master.mjs`, needs an API key, bills per call, and returns something different every run. Nothing about it can be asserted, so it stays out of the workspace and out of CI, beside the skill that documents it — the precedent is [record-browser-gif](../../../skills/record-browser-gif/SKILL.md), whose `scripts/encode_gif.py` sits in the skill directory for the same reason.

The packager uses `sharp`, added as a `devDependency` of `ui-image2` — that package previously had no runtime dependencies, and a devDependency does not enter the bundle. `sharp` replaces `System.Drawing` so the packaging path runs on every platform the repository builds on.

## Verification

`vitest run packages/client/ui-image2/tests/author-pose-master.spec.ts` passes ten assertions. Re-running the packager over the four committed masters emits 864×1152 JPEGs with no EXIF, ICC, XMP or JUMBF box, at 163–177 KB per module against the committed 157–172 KB for slots 1–3 (slot 0, still at its native 1102×1427, is 284 KB today and 168 KB after packaging). The bytes deliberately do not match the committed set, which was `System.Drawing`-encoded; this is a property and visual check, not a diff check. Slot 0, the only one not already at 3:4, pads top and bottom with the sampled backdrop and keeps its fringe whole.

`pnpm run doc-sync` and `verify-md-links` cover the skill's relative links and the Agent Note pair.

## Alternatives considered

**A `docs/cookbook/` page.** Rejected: cookbook pages document a contract for someone who already knows they need it. This content is a set of traps, and its value is being loaded before the first attempt, which is the skill trigger's job.

**Both scripts in the package.** Rejected: a key-requiring, billable, non-deterministic script inside `packages/*/*` invites someone to gate it, and an ungated script sitting among gated ones reads as an oversight.

**Both scripts in the skill directory.** Rejected: the packager writes committed source. Un-gated generators drift, and the padding and metadata rules are exactly the kind that fail silently.

**A general-purpose image chat for the neutralization step.** Rejected on evidence — three rounds neutralized beautifully and re-folded the scarf every time, collapsing distinct poses toward a canonical few. Negative instructions did not hold it. The configured vendor under retouch framing held on the first attempt.

## Consequences

The next category starts from a written procedure, and the scarf case stays available as a worked example rather than as conversation history. The cost is a second `scripts/` directory in `ui-image2` and one new devDependency.

The skill does not make the output correct; it removes known failure modes. Pattern scale, weave and fringe still need a human look per batch, and the acceptance checklist says so rather than implying a gate exists.

The skill's own content is not itself gated — nothing asserts that its prompt skeleton still matches what the vendor responds to. When vendor behavior shifts, the skill goes stale quietly, the same way any prompt-bearing document does.
