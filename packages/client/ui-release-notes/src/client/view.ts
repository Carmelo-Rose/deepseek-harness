/** Which latest note the startup dialog may show, and how a release date is read for display. */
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

/**
 * Year, month, and day of a release id, without leading zeros on the month and day.
 * @param id - version id, `YYYY-MM-DD` when it came from the notes file.
 * @returns the three fields, or undefined when `id` is not that form.
 */
export function releaseDateFields(id: string): { readonly year: string; readonly month: string; readonly day: string } | undefined {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(id)
  if (match === null) return undefined
  const year = match[1]
  const month = match[2]
  const day = match[3]
  /* v8 ignore next -- a successful date pattern always provides year, month, and day. */
  if (year === undefined || month === undefined || day === undefined) return undefined
  return { year, month: String(Number(month)), day: String(Number(day)) }
}
