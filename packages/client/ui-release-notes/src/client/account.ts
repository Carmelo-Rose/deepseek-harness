/** Gateway account scope for the seen release-note id. */
import type { ReleaseNoteScope } from '../types.ts'
import { isReleaseDate } from './notes.ts'
import { readSeen } from './seen.ts'

const WHOAMI = '__gw/whoami'

/**
 * Whether a JSON value names a gateway login.
 * @param value - response JSON.
 * @returns the login name when the body carries one.
 */
function readLoginName(value: unknown): string | undefined {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined
  const name: unknown = Object.getOwnPropertyDescriptor(value, 'name')?.value
  if (typeof name !== 'string' || name.trim() === '') return undefined
  return name
}

/**
 * Whether a failure is the caller's abort.
 * @param error - rejection from fetch or JSON parsing.
 * @param signal - abort signal for this read.
 * @returns true when the read was aborted.
 */
function isAbort(error: unknown, signal: AbortSignal): boolean {
  return signal.aborted || (error instanceof Error && error.name === 'AbortError')
}

/**
 * Read the signed-in gateway account.
 * @param fetchImpl - page fetch.
 * @param signal - abort signal for this read.
 * @returns the account scope, or browser scope when the gateway route is absent.
 * @throws When the gateway lookup fails or returns a response without a valid login.
 */
export async function readAccountScope(fetchImpl: typeof fetch, signal: AbortSignal): Promise<ReleaseNoteScope> {
  const response = await fetchImpl(WHOAMI, { credentials: 'same-origin', cache: 'no-store', signal })
  if (response.status === 404) return { kind: 'browser' }
  if (!response.ok) throw /* plain-error: readAccountScope throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error(`release notes: gateway account lookup failed (${response.status})`)
  const type = response.headers.get('content-type') ?? ''
  if (!type.includes('application/json')) throw /* plain-error: readAccountScope throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('release notes: invalid gateway account response')
  const body: unknown = await response.json()
  const name = readLoginName(body)
  if (name === undefined) throw /* plain-error: readAccountScope throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('release notes: invalid gateway account response')
  return { kind: 'account', name }
}

/**
 * Decide whether the latest confirmed note should open.
 * @param fetchImpl - page fetch.
 * @param signal - abort signal for this read.
 * @param latestId - newest confirmed version id, when the file has one.
 * @param storage - page storage.
 * @returns undefined when the read was aborted or the account lookup failed.
 */
export async function decideReleasePrompt(
  fetchImpl: typeof fetch,
  signal: AbortSignal,
  latestId: string | undefined,
  storage: Storage,
): Promise<{ scope: ReleaseNoteScope; prompt: boolean } | undefined> {
  try {
    const scope = await readAccountScope(fetchImpl, signal)
    if (signal.aborted) return undefined
    const seen = readSeen(storage, scope)
    return { scope, prompt: latestId !== undefined && (seen === undefined || !isReleaseDate(seen) || seen < latestId) }
  } catch (error) {
    if (isAbort(error, signal)) return undefined
    if (!(error instanceof Error)) throw error
    return undefined
  }
}
