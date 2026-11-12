/** Viewing state for the release-note dialog and the settings changelog. */
import { defineStore, type EngineStoreHandle } from '@deepseek-ai/dsh-client-store'
import type { ReleaseNoteScope } from '../types.ts'

/** Account lookup still running, or the scope it resolved. */
export type ReleaseNotesPhase =
  | { readonly kind: 'pending' }
  | { readonly kind: 'ready'; readonly scope: ReleaseNoteScope }

/** Which release-note surfaces are open. */
export interface ReleaseNotesDraft {
  /** Account lookup progress. */
  phase: ReleaseNotesPhase
  /** Whether the latest-note dialog is open. */
  prompt: boolean
  /** Whether the settings changelog is open. */
  history: boolean
}

const actions = {
  /** Record the account scope. A second call leaves the first result in place. */
  ready: (draft: ReleaseNotesDraft, scope: ReleaseNoteScope, prompt: boolean) => {
    if (draft.phase.kind !== 'pending') return
    draft.phase = { kind: 'ready', scope }
    draft.prompt = prompt && !draft.history
  },
  /** Close the latest-note dialog. */
  acknowledge: (draft: ReleaseNotesDraft) => { draft.prompt = false },
  /** Open the settings changelog. */
  openHistory: (draft: ReleaseNotesDraft) => { draft.history = true },
  /** Close the settings changelog. */
  closeHistory: (draft: ReleaseNotesDraft) => { draft.history = false },
}

/**
 * Declare the dialog and changelog mutation API.
 * @returns a root-scoped store handle shared by the settings row and shell overlay.
 */
export function createReleaseNotesStore(): EngineStoreHandle<ReleaseNotesDraft, typeof actions> {
  return defineStore({
    init: (): ReleaseNotesDraft => ({ phase: { kind: 'pending' }, prompt: false, history: false }),
    actions,
  })
}
