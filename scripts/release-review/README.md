---
kind: tutorial
description: "Select DSH Web demos, preview candidate announcements, record decisions against specific files and export reviewed media locally."
---

# Review release demos

English | [中文](README.zh.md)

Use Node.js 24.9 or later, pnpm and existing Web artifacts from the repository root. The preview runs the checked-out plugin with local build outputs. See [recording prerequisites](../../apps/web/scripts/release-demo/README.md) and the [DSH demo review skill](../../.agents/skills/dsh-demo-review/SKILL.md).

## Select demos

```sh
pnpm demo:review plan 2026-12-14
pnpm demo:review recommend PROJECT
pnpm demo:review select PROJECT product-set
pnpm demo:review layout PROJECT dialog
```

Replace `PROJECT` with the absolute directory printed by the first command. Optionally pass the live and candidate commits after the date. Defaults are the latest release log entry and HEAD. No production connection is made. Read `evidence.json` for the diff, ledger entries, exclusions and missing historical announcements. Document audience access in `topics.json` and refine the suggested steps. Only entries with access evidence and a commit reachable from the candidate appear in `recommendations.json`. Deferred entries may already be live.

For the cap walkthrough, substitute the full commit SHA and document actual availability. Use separate IDs and `manual` for other workflows and import the resulting takes. Use `live` with `paid: true` for real model calls or `reuse` for matched results.

```json
{"id":"product-set","commit":"REPLACE_WITH_40_HEX_SHA","title":"Product sets","access":"Web workspaces with product sets enabled","reason":"Prepare three image types together","steps":["Select a product","Preview a template","Fill the composer"],"mode":"draft","paid":false,"entry":"Open product sets","recipe":"product-set","estimate":"14 seconds"}
```

After the user confirms, list all chosen IDs in order after `select PROJECT`. Reordering alone preserves existing decisions. Use `--none` to skip all. The default layout is `card`, with `dialog` available.

## Produce and preview

```sh
pnpm demo:review produce PROJECT product-set
pnpm demo:review attach PROJECT product-set TAKE
pnpm demo:review preview PROJECT
```

Choose one of the first two commands. Automatic recording runs only for the named, selected product-set topic. Append `--input PHOTOS --allow-paid` for live mode or `--input PHOTOS --reuse PRIOR_RUN` for reuse. Append `--recut PRIOR_RUN --speed 1.25` to rework a take without regenerating it. Use absolute paths.

For imports, `TAKE` points to a review directory with an `announcement.json` containing `date`, `mode` and one entry in `pages`. Match the date and selected ID. Place assets under `release-media/DATE/ID/`. Only the referenced video, poster and optional example image are copied. Review source material, playback, copy and actions. Headers and hashes cannot establish correct content or permission to use it.

Open the private login link while the preview runs. The card, modal and history share a frozen copy. Scroll horizontally on narrow screens. The snapshot's `review.json` lists IDs and digests in display order. Record decisions in another terminal. Stop the preview with Ctrl+C and start a new preview after edits.

## Decide and resume

```sh
pnpm demo:review status PROJECT
pnpm demo:review decide PROJECT product-set approve DIGEST
pnpm demo:review decide PROJECT product-set rework DIGEST "Hold the template longer"
pnpm demo:review decide PROJECT product-set skip DIGEST
pnpm demo:review export PROJECT
```

Choose one decision per user response. Supply the full `DIGEST` from the snapshot actually reviewed. Use `none` to skip a missing take. Each project's `project.json` retains versions, hashes, copy, actions, timestamps and decisions. Preview and review replacements again. For an interrupted `recording`, reconcile the original job first. Use `attach` to recover a completed take or `resume PROJECT ID --resolved "explanation"` to unlock it without automatic retries.

Each new export contains only currently approved media and `release-demos.json`. An empty array keeps the text announcement. Previous exports are historical snapshots. Export again before delivery. Keep projects, previews, raw footage and machine credentials local. The tool does not upload, deploy or edit production announcements.
