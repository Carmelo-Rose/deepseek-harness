/** Session-owned organizer intent and admission uncertainty. */
import { createSnapshotStore, type SnapshotStore } from '@deepseek-ai/dsh-client-store'

/** A start with an unknown outcome remains blocked across composer remounts. */
export interface ComplianceIntakeState { readonly uncertain: boolean }

interface ComplianceIntakeControls {
  readonly state: SnapshotStore<ComplianceIntakeState>
  readonly requestReview: () => void
  readonly takeReview: () => boolean
  readonly setUncertain: (uncertain: boolean) => void
}

/**
 * Create one Session's transient inspection controls.
 * @returns the observable uncertainty and one-shot organizer actions.
 */
export function createComplianceIntakeState(): ComplianceIntakeControls {
  const state = createSnapshotStore<ComplianceIntakeState>({ uncertain: false })
  let review = false
  return {
    state,
    requestReview: () => { review = true },
    takeReview: () => { const requested = review; review = false; return requested },
    setUncertain: (uncertain: boolean) => { if (state.getSnapshot().uncertain !== uncertain) state.set({ uncertain }) },
  }
}
