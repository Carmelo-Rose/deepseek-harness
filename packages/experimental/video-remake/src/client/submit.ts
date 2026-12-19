/** Browser transport for a video remake submission staged in the gateway. */
import { z } from 'zod'
import type { RemakeMode } from '../record.ts'

const jobs = 'api/video-remake/jobs'
const json = { 'content-type': 'application/json' }
const materialSchema = z.object({
  role: z.enum(['source', 'product', 'person']),
  name: z.string(),
  size: z.number().int().positive(),
  mediaType: z.string(),
})
const editViewSchema = z.object({
  jobId: z.string(),
  revision: z.number().int().positive().nullish(),
  stage: z.enum(['staging', 'submitting', 'pending', 'claimed', 'delivering', 'delivered', 'rejected', 'cancelled']),
  editable: z.boolean(),
  mode: z.enum(['product', 'person', 'both']),
  notes: z.string(),
  files: z.array(materialSchema),
})
const stagedEditSchema = z.discriminatedUnion('committed', [
  z.object({ editId: z.string(), committed: z.literal(false) }),
  z.object({ editId: z.string(), committed: z.literal(true), view: editViewSchema }),
])
const jobActionSchema = z.object({ id: z.string(), stage: z.enum(['pending', 'claimed', 'delivering', 'delivered', 'rejected', 'cancelled']) })
const feedbackActionSchema = jobActionSchema.extend({ revision: z.number().int().positive() })

function defaultActionFailure(kind: 'conflict' | 'unavailable' | 'failed'): string {
  if (kind === 'conflict') return 'video remake task state changed'
  if (kind === 'unavailable') return 'video remake task is unavailable'
  return 'video remake action failed'
}

/** A tenant action rejected by the current task state. */
export class RemakeActionError extends /* plain-error: package-local error class; no coded public contract. */ Error {
  constructor(readonly kind: 'conflict' | 'unavailable' | 'failed', readonly detail?: string) {
    super(detail ?? defaultActionFailure(kind))
  }
}

async function actionFailure(response: Response): Promise<RemakeActionError> {
  let detail: string | undefined
  try {
    const body: unknown = await response.json()
    if (typeof body === 'object' && body !== null && 'error' in body && typeof body.error === 'string') {
      const value = body.error.trim()
      if (value !== '') detail = value.slice(0, 240)
    }
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error
  }
  let kind: 'conflict' | 'unavailable' | 'failed'
  if (response.status === 409) kind = 'conflict'
  else if (response.status === 401 || response.status === 403 || response.status === 404) kind = 'unavailable'
  else kind = 'failed'
  return new RemakeActionError(kind, detail)
}

/** A newly staged follow-up request based on a delivered remake. */
export interface RemakeRepairRequest {
  readonly baseJobId: string
  readonly jobId: string
  readonly deliveryVersion: number
  readonly feedback: string
}

/** Save the full set of changes on a pending repair.
 * @param jobId - current repair job.
 * @param revision - revision the submitter edited.
 * @param feedback - full instructions, including any additions.
 * @param signal - cancels the browser request.
 * @returns confirmed job state and revision.
 */
export async function appendRemakeFeedback(
  jobId: string,
  revision: number,
  feedback: string,
  signal: AbortSignal,
): Promise<{ readonly id: string; readonly stage: string; readonly revision: number }> {
  const response = await fetch(`${jobs}/${encodeURIComponent(jobId)}/feedback`, {
    method: 'POST', signal, headers: json, body: JSON.stringify({ revision, feedback }),
  })
  if (!response.ok) throw await actionFailure(response)
  const result = feedbackActionSchema.parse(await response.json())
  if (result.id !== jobId) throw /* plain-error: appendRemakeFeedback throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('video remake response has a different job ID')
  return result
}

/** Create a distinct repair round linked to one delivered version.
 * @param request - selected delivery and instructions with a stable ID for retries.
 * @param signal - cancels the browser request.
 * @returns the Gateway's current state for this round.
 */
export async function requestRemakeRepair(
  request: RemakeRepairRequest,
  signal: AbortSignal,
): Promise<{ readonly id: string; readonly stage: string }> {
  const { baseJobId, jobId, deliveryVersion, feedback } = request
  const response = await fetch(`${jobs}/${encodeURIComponent(baseJobId)}/repair`, {
    method: 'POST', signal, headers: json, body: JSON.stringify({ jobId, deliveryVersion, feedback }),
  })
  if (!response.ok) throw await actionFailure(response)
  const result = jobActionSchema.parse(await response.json())
  if (result.id !== jobId) throw /* plain-error: requestRemakeRepair throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('video remake response has a different job ID')
  return result
}

/** Cancel an order or withdraw a repair before the operator starts.
 * @param jobId - current order or repair ID.
 * @param revision - displayed revision, absent for legacy orders.
 * @param signal - cancels the browser request.
 * @returns the confirmed cancellation.
 */
export async function cancelRemake(jobId: string, revision: number | undefined, signal: AbortSignal): Promise<{ readonly id: string; readonly stage: 'cancelled' }> {
  const response = await fetch(`${jobs}/${encodeURIComponent(jobId)}/cancel`, {
    method: 'POST', signal, headers: json, body: JSON.stringify(revision === undefined ? {} : { revision }),
  })
  if (!response.ok) throw await actionFailure(response)
  const result = z.object({ id: z.string(), stage: z.literal('cancelled') }).parse(await response.json())
  if (result.id !== jobId) throw /* plain-error: module throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('video remake response has a different job ID')
  return result
}

/** Original material metadata or a replacement selected for the current revision. */
export type EditableMaterial = (z.infer<typeof materialSchema> & { readonly previousIndex: number; readonly file?: never })
  | { readonly role: z.infer<typeof materialSchema>['role']; readonly file: File; readonly previousIndex?: never }

/** The submitter's authoritative edit view, including the current revision and editability. */
export type RemakeEditView = z.infer<typeof editViewSchema>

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
  const job = `${jobs}/${encodeURIComponent(jobId)}`
  const stage = await fetch(jobs, {
    method: 'POST', signal, headers: json, body: JSON.stringify({
      jobId, sessionId, mode, notes, revision: 1,
      files: files.map(({ role, file }) => ({ role, name: file.name, size: file.size, mediaType: file.type })),
    }),
  })
  if (!stage.ok) throw /* plain-error: submitRemake throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('video remake staging failed')
  const staged: unknown = await stage.json()
  if (typeof staged !== 'object' || staged === null || !('stage' in staged)) throw /* plain-error: submitRemake throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('invalid video remake staging result')
  switch (staged.stage) {
    case 'pending': case 'claimed': case 'delivering': case 'delivered': case 'rejected': return
    case 'cancelled': throw new RemakeActionError('conflict')
    case 'submitting': break
    case 'staging': {
      for (const [index, { file }] of files.entries()) {
        const uploaded = await fetch(`${job}/files/${String(index)}`, { method: 'PUT', signal, body: file })
        if (!uploaded.ok) throw /* plain-error: submitRemake throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('video remake upload failed')
      }
      break
    }
    default: throw /* plain-error: module throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('unknown video remake stage')
  }
  const published = await fetch(`${job}/submit`, { method: 'POST', signal, headers: json, body: '{}' })
  if (!published.ok) throw /* plain-error: loadRemakeEdit throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('video remake submission failed')
}

/** Read the revision and materials available to the authenticated submitter.
 * @param jobId - the task in the original conversation.
 * @param signal - cancels the request when the editor closes.
 * @returns the Gateway's current edit view, or undefined when the user cannot access the job.
 */
export async function loadRemakeEdit(jobId: string, signal: AbortSignal): Promise<RemakeEditView | undefined> {
  const response = await fetch(`${jobs}/${encodeURIComponent(jobId)}/edit`, { signal })
  if (response.status === 401 || response.status === 403 || response.status === 404) return undefined
  if (!response.ok) throw /* plain-error: module throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('video remake edit view failed')
  return readEditView(response, jobId)
}

async function readEditView(response: Response, jobId: string): Promise<RemakeEditView> {
  return matchingEditView(editViewSchema.parse(await response.json()), jobId)
}

function matchingEditView(view: RemakeEditView, jobId: string): RemakeEditView {
  if (view.jobId !== jobId) throw /* plain-error: saveRemakeEdit throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('video remake response has a different job ID')
  return view
}

/** Stage replacements and publish one revision after all new files arrive.
 * @param edit - job, base revision, final material set, and retry ID for the same payload.
 * @param signal - cancels the editor's outstanding requests.
 * @returns the saved view or an outcome requiring the caller to refresh the current revision.
 */
export async function saveRemakeEdit(edit: {
  readonly jobId: string
  readonly revision: number
  readonly editId: string
  readonly mode: RemakeMode
  readonly notes: string
  readonly materials: readonly EditableMaterial[]
}, signal: AbortSignal): Promise<{ kind: 'saved'; view: RemakeEditView }
  | { kind: 'conflict' | 'expired' | 'unavailable' }> {
  const { jobId, revision, editId, mode, notes, materials } = edit
  const endpoint = `${jobs}/${encodeURIComponent(jobId)}/edit`
  const attempt = `${endpoint}/${encodeURIComponent(editId)}`
  const files = materials.map((material) => {
    if (material.file === undefined) {
      const { role, name, size, mediaType, previousIndex } = material
      return { role, name, size, mediaType, previousIndex }
    }
    const { name, size, type: mediaType } = material.file
    return { role: material.role, name, size, mediaType }
  })
  function failure(response: Response, staged: boolean): { kind: 'conflict' | 'expired' | 'unavailable' } {
    if (response.status === 409 || response.status === 423) return { kind: 'conflict' }
    if (response.status === 404) return { kind: staged ? 'expired' : 'unavailable' }
    if (response.status === 401 || response.status === 403) return { kind: 'unavailable' }
    throw /* plain-error: saveRemakeEdit throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('video remake edit save failed')
  }
  const staged = await fetch(endpoint, {
    method: 'POST', signal, headers: json, body: JSON.stringify({ revision, editId, mode, notes, files }),
  })
  if (!staged.ok) return failure(staged, false)
  const stagedEdit = stagedEditSchema.parse(await staged.json())
  if (stagedEdit.editId !== editId) throw /* plain-error: module throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('video remake response has a different edit ID')
  if (stagedEdit.committed) return { kind: 'saved', view: matchingEditView(stagedEdit.view, jobId) }
  for (const [index, material] of materials.entries()) {
    if (material.file === undefined) continue
    const uploaded = await fetch(`${attempt}/files/${index}`, { method: 'PUT', signal, body: material.file })
    if (!uploaded.ok) return failure(uploaded, true)
  }
  const published = await fetch(`${attempt}/commit`, { method: 'POST', signal })
  return published.ok ? { kind: 'saved', view: await readEditView(published, jobId) } : failure(published, true)
}

/** Link to a stored material from the exact revision loaded by the editor.
 * @param jobId - the task in the original conversation.
 * @param revision - the owner's loaded revision.
 * @param index - the position in that revision's material list.
 * @returns a relative same-origin URL.
 */
export function remakeMaterialUrl(jobId: string, revision: number, index: number): string {
  return `${jobs}/${encodeURIComponent(jobId)}/files/${index}?revision=${revision}&inline=1`
}
