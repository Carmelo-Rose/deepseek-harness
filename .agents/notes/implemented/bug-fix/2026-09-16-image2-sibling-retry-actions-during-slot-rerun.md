# Agent Note: Image2 keeps sibling slot actions during an in-place retry

Status: implemented

English | [中文](2026-09-16-image2-sibling-retry-actions-during-slot-rerun.zh.md)

## Problem

After a multi-slot Image2 job settled with at least one failure, clicking **重试** on one tile hid the retry/regenerate controls on every sibling tile for the duration of that in-place `retrySlot`. The buttons came back only when the regenerating slot finished. Readers who wanted to queue the next failure had to wait, and the UI looked like the other slots had lost their actions.

## Decision

**Fold a sticky `settledOnce` flag on the `image2-job` Conversation Node.** It becomes true on the first `image2/job-end` and stays true through later `image2/job-progress` updates that flip `ended` back to false for an in-place slot re-run.

**Gate per-slot gallery actions on `settledOnce`, not on `status === 'completed'`.** Header whole-batch actions (re-roll, save template) still require the current status to be settled, so a live first run and an in-flight whole-card wait do not offer them. Slot retry, regenerate, and downgrade stay available once the job has settled at least once, including while one sibling slot is regenerating.

## Alternatives considered

**Disable only the regenerating tile and leave siblings on `status === 'completed'`.** Rejected: `retrySlot` emits job-progress for the whole job, so `status` leaves `completed` for every tile; siblings cannot stay gated on that flag without a second latch.

**Open a second job card for each slot retry.** Rejected earlier for downgrade and re-run ([error classification](../feature/2026-09-11-image2-error-classification-and-downgrade.md), [re-roll](../feature/2026-09-14-image2-reroll-saved-templates-and-history.md)): in-place fill is the product contract for a hole in the grid.

## Consequences

- Sibling failed (and committed) tiles keep their re-run controls while one slot regenerates.
- The first live run still withholds slot actions until the first `job-end`, so a vendor-owned retry mid-run does not race a reader-owned re-run.
- Whole-batch header actions remain hidden for the duration of an in-place slot retry.

## Testing

`packages/client/ui-image2/tests/composer.client.spec.tsx` pins `settledOnce` sticky through progress-after-end, first-run withholding of slot retry, and sibling retry availability while `status` is `running` with `settledOnce: true`.
