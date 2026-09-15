# Agent Note: Image2 checkpoints join the retained Session vocabulary

Status: implemented

English | [中文](2026-09-14-image2-retained-session-vocabulary.zh.md)

## Problem

`image2/job-start`, `image2/job-progress`, and `image2/job-end` are ordinary log-only Session events: they record a durable, replayable checkpoint and contribute nothing to the derived surface. The vocabulary-growth mechanism this repository designed for exactly that shape is the per-event `ignorable` marker, and it cannot carry these three. First-party writers do not set `ignorable` through `Session.append`, and the historical refusal ignores the marker in any case — `packages/session/session-format-v0-to-v1/src/validation.ts` throws `format v0 contains unknown historical event type … migration refuses unknown historical events even when ignorable`. A type the frozen inventory does not list is therefore refused outright, not degraded. The marker's place in vocabulary growth belongs to [the versioning decision](2026-08-10-session-log-version-mechanism.md); the refusal of an unknown historical type belongs to [the alpha refusal decision](2026-08-31-alpha-historical-unknown-event-refusal.md).

Image2-mode was added on 2026-08-21 as commit `2fb2e0b4f0`, which is a first-parent ancestor of the current branch's `HEAD` and whose `SESSION_FORMAT_VERSION` value is still `0`. The writer constant then moved to 1 on 2026-08-31 (`d1521ea783`), to 2 on 2026-09-01 (`f99b06eaed`), and to 3 on 2026-09-06 (`f7a6221158`). A single writer lineage therefore emitted these checkpoints across three released generations, and `2fb2e0b4f0` is not an ancestor of `origin/main`, so no published release carries them: the affected Sessions are the ones this branch's own builds wrote between 2026-08-21 and 2026-09-06.

Those Sessions could not be opened at all. The V1→V2 edge derives its `retained` set from `RELEASED_V0_EVENT_DISPOSITIONS`, so the same three refusals applied to v0, v1, and v2 sources, and listing the events on one later edge would have fixed only the newest of them.

## Decision

The three events join `RELEASED_V0_EVENT_DISPOSITIONS` in `packages/session/session-format-v0-to-v1/src/dispositions.ts` — the retained inventory — rather than one adjacent edge, because one writer emitted them while all three generations were current. The V1→V2 edge already derives its `retained` prefix from that table, so the earlier v2-only declarations are deleted instead of restated: one definition now serves v0, v1, and v2, and a future edge keeps inheriting it. Their payload shape is unchanged from what the writer emits, so nothing about the adjacent conversions moves.

Nested payload semantics live with the shared frozen validator `assertReleasedPayloadSemantics`, which every released edge calls with its own version, and mirror the `Image2JobEventData` declaration in `packages/media/image2-mode/src/types.ts`: required job identity and prompt, an optional compiled prompt and model selection, literal aspect-ratio and variant-count vocabularies, and a whole-run snapshot carrying the slot array, the succeeded/failed counts, the stop flag, the vendor model, and an optional high-definition output size. A slot's optional image reference, failure text, failure source, vendor detail, and per-slot model override validate only when present, because a checkpoint records slots in every state.

`packages/session/session-format-v0-to-v1/tests/validation.spec.ts` is the owning test for that validator's payload semantics, and its executable fixture inventory must equal the frozen type list exactly, so one `image2Checkpoint()` builder serves all three types and the nested-mutation sweep now walks every member it carries. That spec also proves the checkpoint survives `restoreV0ToV1` and `restoreV1`, which is the regression this decision exists to prevent. `packages/session/session-format-v1-to-v2/tests/validation.spec.ts` proves admission through `assertReleasedV2Artifact` for both model/quality routes, the `ignorable` envelope the writer does not set, and 20 nested-drift refusals; `packages/session/session-format-v2-to-v3/tests/admission.spec.ts` proves the checkpoint migrates into current format as an ignorable log-only event.

## Alternatives considered

**Leave the events to the `ignorable` marker.** The marker is what the versioning decision names for ordinary vocabulary growth, but it is written by the external-plugin path, not by first-party `Session.append`, and the historical refusal deliberately refuses unknown types whether or not they carry it. It cannot make an unlisted type readable.

**List the events on the V2→V3 edge only, as the first shape of this change did.** It repairs the newest pre-current generation and leaves v0 and v1 Sessions refused even though the same writer produced them, and every later edge would have to restate the identical shape.

**Allocate a new format version.** The writer number describes structure — how rows, envelopes, and the surface are laid out — and an ordinary event addition does not change any of it. Spending a structural edge for a log-only checkpoint would charge every reader for a vocabulary fact.

**Let those Sessions refuse to open.** They are durable user data, and an image2 checkpoint is precisely the kind of unknown that cannot be dangerous: it carries no surface operation, no provenance, and no coordinate that the rest of the log is read through. Refusing it protects nothing that the payload validation below does not already protect.

**Rewrite the historical logs to drop the events.** Committed generations are byte-preserved by policy, and the repository's direction is to migrate the reader rather than the recorded bytes.

## Consequences

The released-v0, v1, and v2 inventories now admit three event types their original writers never emitted. That is the deliberate cost: the lists stop being a literal census of each generation's writer vocabulary and become the vocabulary a reader must interpret for that generation. The alternative — a structural generation edge for a log-only addition — charges every future reader instead. The executable fixture inventory's count assertion moves from 51 to 54, and it should be read as what it is: a census of listed types, not of writer capabilities.

Nothing about released `main` behaviour changes, because Image2 was never part of that lineage. What changes is that this branch's own earlier Sessions — the ones an undeployed feature wrote under three different headers — open again. A future image2 field still needs its own admission path at the edge that first writes it; this table only answers for the checkpoint shape that already exists.

This note refines [the released-format migration decision](2026-08-31-released-session-format-migrations.md), which stays active and keeps owning frozen inventories and adjacent conversion, by naming where an ordinary first-party addition belongs when the writer that emitted it spanned several generations. It supersedes none of that decision's rules, and no archived note covers this mechanism.
