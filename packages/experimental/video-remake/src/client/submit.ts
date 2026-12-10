/** Browser transport for a video remake submission staged in the gateway. */
import type { RemakeMode } from '../record.ts'

/** Files selected for a single operator job, with explicit material roles. */
export interface RemakeSubmission {
  jobId: string
  mode: RemakeMode
  notes: string
  files: readonly { role: 'source' | 'product' | 'person'; file: File }[]
}

/** Query whether this signed-in tenant may request a remake.
 * The video entry does not use this result to choose its menu. Staging and submit still go through the jobs API.
 * @param signal - cancels when the Client plugin is disposed.
 * @returns true for authorized submitters.
 */
export async function canSubmitRemake(signal: AbortSignal): Promise<boolean> {
  const response = await fetch('api/video-remake/access', { signal, credentials: 'same-origin' })
  if (!response.ok) return false
  const value: unknown = await response.json()
  return typeof value === 'object' && value !== null && 'submit' in value && value.submit === true
}

/** Stage selected files and publish the fixed Session's request after all uploads finish.
 * @param sessionId - the original conversation.
 * @param submission - stable id, selected materials and operator notes.
 * @param signal - aborts browser requests on cancellation.
 */
export async function submitRemake(sessionId: string, submission: RemakeSubmission, signal: AbortSignal): Promise<void> {
  const { jobId, mode, notes, files } = submission
  const jobs = 'api/video-remake/jobs'
  const job = `${jobs}/${encodeURIComponent(jobId)}`
  const json = { 'content-type': 'application/json' }
  const stage = await fetch(jobs, {
    method: 'POST', signal, headers: json, body: JSON.stringify({
      jobId, sessionId, mode, notes,
      files: files.map(({ role, file }) => ({ role, name: file.name, size: file.size, mediaType: file.type })),
    }),
  })
  if (!stage.ok) throw new Error('video remake staging failed')
  const staged: unknown = await stage.json()
  if (typeof staged !== 'object' || staged === null || !('stage' in staged)) throw new Error('invalid video remake staging result')
  switch (staged.stage) {
    case 'pending': case 'claimed': case 'delivering': case 'delivered': case 'rejected': return
    case 'submitting': break
    case 'staging': {
      for (const [index, { file }] of files.entries()) {
        const uploaded = await fetch(`${job}/files/${String(index)}`, { method: 'PUT', signal, body: file })
        if (!uploaded.ok) throw new Error('video remake upload failed')
      }
      break
    }
    default: throw new Error('unknown video remake stage')
  }
  const published = await fetch(`${job}/submit`, { method: 'POST', signal, headers: json, body: '{}' })
  if (!published.ok) throw new Error('video remake submission failed')
}
