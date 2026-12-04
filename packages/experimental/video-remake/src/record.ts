/** Session records for manually fulfilled video remake requests. */
export const remakeRecordType = 'plugin:video-remake/status-v1'

/** Replacement requested by the submitter. */
export type RemakeMode = 'product' | 'both'

/** User-visible status, excluding operator workflow and source media. */
export type RemakeRecord = {
  readonly jobId: string
  readonly mode: RemakeMode
} & ({ readonly stage: 'submitted' } | {
  readonly stage: 'delivered'
  readonly filename: string
  readonly directory: string
})

declare module '@deepseek-ai/dsh-session/types' {
  interface PluginRecordMap {
    /** A manually fulfilled video remake status or delivery location. */
    'plugin:video-remake/status-v1': RemakeRecord
  }
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** Check a callback or previously stored record before displaying its data.
 * @param value - JSON received from the gateway or session log.
 * @returns recognized status, or undefined for unsupported or invalid data.
 */
export function readRemakeRecord(value: unknown): RemakeRecord | undefined {
  if (!isObject(value)) return undefined
  const { jobId, mode, stage, filename, directory } = value
  if (typeof jobId !== 'string' || !/^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/iu.test(jobId)
    || (mode !== 'product' && mode !== 'both')) return undefined
  if (stage === 'submitted') return { jobId, mode, stage }
  if (stage !== 'delivered' || typeof filename !== 'string' || filename.length > 240
    || /[\\/:*?"<>|]/u.test(filename) || !/^.+\.mp4$/iu.test(filename)
    || typeof directory !== 'string' || directory.length > 512 || !/^[a-z]:\\[^\\]/iu.test(directory)
    || [...filename, ...directory].some(character => character.charCodeAt(0) < 32)) return undefined
  return { jobId, mode, stage, filename, directory }
}
