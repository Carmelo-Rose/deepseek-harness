/** Which latest note the startup dialog may show. */
import type { ReleaseNote, ReleaseNoteScope } from '../types.ts'
import type { ReleaseNotesPhase } from './store.ts'

/**
 * The note and account scope the startup dialog writes when it closes.
 * @param phase - account lookup progress.
 * @param prompt - whether the startup dialog is requested.
 * @param latest - newest confirmed note, when one exists.
 * @returns the dialog target, or undefined when the dialog stays closed.
 */
export function promptTarget(
  phase: ReleaseNotesPhase,
  prompt: boolean,
  latest: ReleaseNote | undefined,
): { note: ReleaseNote; scope: ReleaseNoteScope } | undefined {
  if (!prompt) return undefined
  if (latest === undefined) return undefined
  if (phase.kind !== 'ready') return undefined
  return { note: latest, scope: phase.scope }
}
