---
name: dsh-add-image2-pose-template
description: Use when turning a set of business styling references into a built-in Image2 template whose every output slot is pinned by its own fixed master image — a 摆拍母版 / pose master / slot master set for scarves, shawls, blankets or other flat-fabric goods. Covers neutralizing a patterned catalog photograph into a pattern-free blank, packaging the blanks into committed modules, wiring the template card, and accepting the output. Read this skill before authoring any new `baseImages` template or re-shooting an existing one's masters.
---

# DSH Add Image2 Pose Template

Author one built-in Image2 template whose `variants: N` is served by N fixed master images, so output slot `i` always reproduces master `i`'s pose. The in-repo reference instance is `tpl-scarf-fold` in [templates.ts](../../../packages/client/ui-image2/src/client/templates.ts); its masters are the four `scarf-fold-pose*.ts` modules beside it.

## What this pipeline produces

A template entry carrying `baseImages: [master0, …, masterN-1]` and `variants: N`. The composer derives the slot wiring on its own: [composer.ts](../../../packages/client/ui-image2/src/client/composer.ts) sends `slotMasterCount: request.variants` when `bases.length > 1 && bases.length === request.variants`, and [image2-mode/src/index.ts](../../../packages/media/image2-mode/src/index.ts) expands that into `slotReferenceImages`, one list per slot: master `i` first, then every product photo the operator uploaded.

Two hard bounds fall out of that:

- **N must be one of `IMAGE2_VARIANT_COUNTS`** — 1, 2, 4, 6, 8 (see [constants.ts](../../../packages/client/ui-image2/src/client/constants.ts)). `slotMasterCount` that does not equal `variants` throws.
- **Each vendor call carries 1 master + at most 5 product photos.** The per-slot list is capped at `MAX_REFERENCE_IMAGES`; a template that wants more product context has to get it from the prompt, not from another reference.

Every master ships as base64 inside a committed `.ts` module, so each one is client bundle. Keep them near 160 KB.

## When not to use this skill

The pipeline rests on one assumption: **the product's appearance is its fabric, and its geometry is its fold, and those two can be cut apart cleanly.** That is what makes a neutral blank a legitimate master — the blank keeps the geometry, the product photo supplies the appearance.

| Category | Blank-master approach |
|---|---|
| Scarf / shawl / silk square / blanket | ✅ Appearance *is* the fabric, geometry *is* the fold; the cut is clean |
| Solid or all-over-printed flat-laid apparel | ✅ Substantially the same shape |
| Garments with panels, topstitching, pockets or buttons | ⚠️ Neutralizing erases the structure along with the pattern; the master degrades into a silhouette |
| Shoes / bags / hardware-bearing accessories | ❌ Appearance is not only fabric; a blank deletes the product information |

When the category falls outside, use the two-slot structured mode of `tpl-replace-product` instead, or a bundle template under [packages/media/product-pipeline](../../../packages/media/product-pipeline/README.md).

## Steps

### 1. Collect the business references and fix the slot count

Get the operator's real styling shots — the poses the category is actually merchandised in. The count rounds to a legal `variants` value. **These originals are the baseline.** Every later correctness judgement returns to them, not to any intermediate the pipeline produced.

Keep them somewhere outside the repo (a scratch directory) and name each file after its pose.

### 2. Neutralize each reference into a pattern-free blank

One vendor call per pose, and each call sees **only that pose's own geometry source**. Never attach a second image as a "color sample" or a "style example": the model copies the sample's pose along with its color. Colors go in as hex text. Use [the retouch-framing skeleton](#the-retouch-framing-prompt-skeleton).

The bundled driver runs candidates:

```sh
node .agents/skills/dsh-add-image2-pose-template/scripts/neutralize-master.mjs \
  --image ./scratch/refs/roll-collar.jpg --prompt ./scratch/prompts/roll-collar.txt \
  --out ./scratch/candidates --n 4
```

It needs `MONO_IMAGE_BASE_URL` and `MONO_IMAGE_API_KEY` (source the repo `.env`). It is not wired into any gate: it costs money and is not deterministic.

### 3. Check every candidate against the original, one at a time

Open the business original for that pose and the candidate side by side and compare the fold structure. **Do not trust the filename** — the filename records what was requested, the pixels record what came back. A candidate that neutralized beautifully but re-folded the scarf is a failure, and it is the failure this pipeline produces most often.

### 4. Normalize and package

```sh
cd packages/client/ui-image2
tsx scripts/author-pose-master.ts --images ../../../scratch/chosen --out src/client \
  --ratio 3:4 --width 864 --constant <slug>=<CONSTANT_NAME>
```

[author-pose-master.ts](../../../packages/client/ui-image2/scripts/author-pose-master.ts) pads each source to the target ratio with the sampled backdrop color — **never crops**, because a crop eats the fringe and the hem, which is the geometry the master exists to pin — resizes to the fixed width, re-encodes as JPEG (which is what drops C2PA and EXIF), and writes one `.ts` module per image.

### 5. Wire the template

- `IMAGE2_TEMPLATE_IDS` and `IMAGE2_TEMPLATES` in [templates.ts](../../../packages/client/ui-image2/src/client/templates.ts): `baseImages`, `variants`, `minImages`, `aspectRatio`, and the prompt.
- Both tables in [locales.ts](../../../packages/client/ui-image2/src/client/locales.ts) — Chinese and English `title` / `description`.
- [thumbnails.ts](../../../packages/client/ui-image2/src/client/thumbnails.ts).

**Optional — alternative master sets by edge finish.** When the masters show a construction detail some products lack (the scarf masters' fringe), the prompt cannot erase it reliably: the model keeps master 1's geometry. Author a second set for the other finish with the same poses in the same slot order, and list both under `edgeMasters: { fringe, plain }`, keeping `baseImages` equal to the default set. The chip then shows the **围巾边缘** menu (自动识别 / 有流苏 / 无流苏, stored as `edgeMode`). In auto mode the composer asks the Host's `detectEdge` (an Ark vision call configured by `image2-mode`'s `edgeVision`) about the first product photo and falls back to `fringe` whenever there is no answer. Keep the prompt edge-neutral so one text serves both sets. `tpl-scarf-fold` is the reference instance. The plain set was produced by asking Image2 to edit each fringed master: remove the fringe, hem the ends where the fringe began, and keep everything else unchanged.

### 6. Tests and documentation

- Regenerate `tests/expected/<id>-prompt.expected.txt` from the template rather than hand-editing it.
- Extend the composer and template-card assertions in [template-cards.client.spec.ts](../../../packages/client/ui-image2/tests/template-cards.client.spec.ts) and [composer.client.spec.tsx](../../../packages/client/ui-image2/tests/composer.client.spec.tsx).
- Update the package README pair, then record it: `pnpm run verify-translation-pairing --write packages/client/ui-image2/README.md`.
- Write an Agent Note when the change carries a decision, not just an asset swap.

Verify through the relevant [pre-push checks](../dsh-pre-push-checks/SKILL.md).

### 7. Accept the output live

An opt-in end-to-end run through the shipped Host composition and the configured vendor, writing every slot to disk for a human look — [image2-scarf-live.e2e.ts](../../../apps/web/tests/image2-scarf-live.e2e.ts) is the copyable shape:

```sh
set -a && . ./.env && set +a && DSH_SCARF_PRODUCT_IMAGE=<product photo> DSH_SCARF_OUTPUT_DIR=<output dir> \
  ./node_modules/.bin/vitest run --config vitest.web.config.ts apps/web/tests/image2-scarf-live.e2e.ts
```

Then walk [the acceptance checklist](#acceptance-checklist) over the four images.

## The retouch-framing prompt skeleton

Five fixed segments, category-independent. The framing is the load-bearing part: a request worded as *editing* or *generating* invites re-synthesis, and re-synthesis discards the geometry. A request worded as *retouching* does not.

1. **Open in the retouch frame.** "This is a product photograph that needs retouching. Treat it as a Photoshop retouch, not a re-composition and not a re-generation. Do exactly one thing: replace the fabric's color, the way a solid color layer over the original preserves the shading underneath. The form at every single pixel position of the original must stay where it is."
2. **Every part of the form is preserved.** Write this pose's structure down to the part level — which segment passes over which, where the loop opening sits, how far the hems spread, where the fringe falls. Then name the other poses in the set it must **not** become. Generic "keep the pose" does not hold; the enumeration does.
3. **Remove completely.** Name the pattern and the labels explicitly, and say it covers the interleaved layers, the reverse face, and any cloth that becomes visible once an occluding layer is repainted.
4. **Replace with.** Three hex values — base, lit face, shadowed face — plus a weave description. Give the fringe its own sentence; it is the single most-dropped element.
5. **Background and a forbidden list.** The backdrop color and light direction, then an explicit list: no tag, no care label, no logo, no text, no props, no second item.

The four filled-in scarf segments, marked for what is category-specific and what is skeleton, are in [references/scarf-fold-case.md](references/scarf-fold-case.md).

## Acceptance checklist

- **Interleaved layers** — cloth visible through a loop or under a crossing band, repainted to match, with no residue of the original pattern.
- **Label residue** — no woven tag, no ghost of one, on any face.
- **Fringe** — present, the right length, and the right twist. A two-tone corded fringe is the most frequently lost detail.
- **Weave** — the nap or grain still reads as fabric rather than as flat fill.
- **Background and light** — one backdrop color and one light direction across the whole set, so N outputs read as one shoot.
- **Fold geometry** — unchanged from the business original; not re-folded, not collapsed toward a neighboring pose.
- **Pose names** — the same names in all six places (see below).

## Pitfalls

- **Judging correctness against an intermediate instead of the business original.** The longest wrong turn on `tpl-scarf-fold`: three rounds were graded against an earlier synthesized master, so poses that had already drifted were scored as correct.
- **Attaching a visual color sample.** The model copies the sample's pose too. Color is text-only: hex values.
- **Wording the request as "edit" or "generate".** Both trigger re-synthesis and the fold structure is gone. Only the retouch framing holds it.
- **Pose names that do not describe the shipped master.** A wrong name actively misleads the model at generation time, because the prompt names the pose per slot.
- **Pose names live in six places** — the template prompt, the expected prompt snapshot, both locale tables, the module filenames, and the Agent Note. Grep for the **bare word stem**, not the decorated form: `tpl-scarf-fold`'s stale `叠方摆` / `披绕摆` survived a grep because the locale strings spell them `叠方` / `披绕`.
- **Vendor `quality=high` needs a polling budget above 180s**, or the run times out silently.
- **A synthesized image carries C2PA.** Inlining its base64 straight into a module inflates it two to three times; the JPEG re-encode in step 4 is what removes it.

## Troubleshooting

**`Cannot find module 'sharp'` from the packager.** `sharp` has a build script; pnpm parks unapproved build scripts under `node_modules/.ignored`. Run `pnpm install`, approve the build when prompted, and confirm `packages/client/ui-image2/node_modules/sharp` exists. On Windows, never let pnpm purge an existing `node_modules` — remove it yourself first if it must go.

**The driver returns a task id and nothing else.** That is the vendor's `async` reply type; the driver already polls `/v1/api/result`. If it times out, raise `--budget`.
