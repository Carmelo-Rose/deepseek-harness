# Agent Note: Image2 scarf pose masters are neutral blanks

Status: implemented

English | [中文](2026-09-18-image2-scarf-neutral-pose-masters.zh.md)

## Problem

Three of the four `tpl-scarf-fold` masters shipped as catalog photographs of other scarves, each carrying its own plaid and, on two of them, a woven brand label. Reproducing the intended product on such a master asks the model to erase one plaid and paint another in a single pass. Results drifted: pattern scale and colors pulled back toward the master's own check, the master's label survived into the output, and the four masters' different backgrounds — cream, grey, white, light grey — made one send read as four separate shoots. The slot-0 master, a neutral blank, did not drift.

The set was also inconsistent as bytes. Slot 0 is a photograph at 1102×1427; slots 1–3 were synthesized at 864×1152 and carried C2PA manifests, inflating each inlined base64 module to 314–490 KB of client bundle.

## Decision

All four masters are neutral blanks: one solid warm-greige cashmere scarf, no pattern, no label, on the same cream background under the same light, differing only in fold geometry. Each is derived from the supplied catalog photograph for its pose by replacing the fabric appearance and removing every pattern and tag, so the model's task in every slot is the one slot 0 already proved: paint a pattern onto blank cloth.

Pose names now describe the masters that ship — 环扣横压摆, 环扣盘绕摆, 卷领垂幅摆, 环扣结摆 — in slot order, and the modules follow: [scarf-fold-pose.ts](../../../../packages/client/ui-image2/src/client/scarf-fold-pose.ts), [scarf-fold-pose-coil-band.ts](../../../../packages/client/ui-image2/src/client/scarf-fold-pose-coil-band.ts), [scarf-fold-pose-roll-collar.ts](../../../../packages/client/ui-image2/src/client/scarf-fold-pose-roll-collar.ts), [scarf-fold-pose-knot.ts](../../../../packages/client/ui-image2/src/client/scarf-fold-pose-knot.ts). The names they replace — `knot-loop`, `stacked-rect`, `drape-wrap`, 叠方摆, 披绕摆 — described poses no supplied reference contains; they came from masters that had reinterpreted the references rather than neutralizing them.

Slots 1–3 are normalized to 864×1152: padded to 3:4 with the sampled background color, never cropped, so no hem or fringe is lost, then re-encoded as JPEG, which drops C2PA and EXIF. Each module is now 157–172 KB of base64. Slot 0 keeps its proven bytes untouched.

The prompt no longer says 母版上的颜色与吊牌不代表商品外观, which conceded that a master may carry a tag. It states that the master is a pattern-free neutral blank carrying no tag, and that the output must carry none either.

## Alternatives considered

**Keep the patterned masters and strengthen the prompt.** That was the shipped behavior and the reason for this note. The [template note](../feature/2026-09-15-image2-scarf-studio-fold-template.md) had already rejected the same shape under "A colored pose image after product photos".

**Author the blanks through a general-purpose image chat.** Three rounds produced excellent neutralization and wrong geometry: every attempt collapsed toward a small set of canonical scarf poses, flattening the rolled-collar stack and tightening the open drape into a knot. Explicit negative instructions did not hold it. Asking a chat to "edit" or "generate" invites re-synthesis, and re-synthesis discards the geometry.

**Retouch framing against the configured vendor.** Wording the request as a Photoshop retouch — replace the fabric color like a solid layer over the original shading, every pixel's geometry stays put — held the fold structure on the first attempt for both poses the chat route could not. This is how the masters were authored.

**Neutralize the plaid with image processing.** A low-pass filter separates fold shading from a high-frequency check, but it destroys the fringe and the cashmere nap, and the silhouette still needs a hand-authored matte.

**Substitute a distinct fourth pose for the near-duplicate.** Slots 0 and 1 are both a loop with a cross-band, differing in loop tightness and hem spread. The four supplied templates are the deliverable; replacing one with a pose the requester did not ask for is not this change's call.

## Consequences

Masters guide, they do not lock. Pattern scale, weave, and fringe still need visual review per batch. A blank removes one failure mode — pattern and label bleed-through — not the rest.

Slots 0 and 1 remain the same pose family, so two of the four outputs look alike. That is a property of the supplied templates; changing it needs a fourth reference from the requester.

The [live acceptance test](../../../../apps/web/tests/image2-scarf-live.e2e.ts) asserts `references[0]` equals `baseImages[0]`; slot 0's bytes are unchanged, so it still holds. The prompt snapshot [scarf-fold-prompt.expected.txt](../../../../packages/client/ui-image2/tests/expected/scarf-fold-prompt.expected.txt) is regenerated from the template. No test asserts that a master carries no pattern; that remains a visual check.
