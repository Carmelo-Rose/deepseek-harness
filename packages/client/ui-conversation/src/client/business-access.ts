/** Gateway business-role visibility for developer-only Conversation controls. */
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'

type Fetch = (input: string, init: RequestInit) => Promise<Response>

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/**
 * Fail closed until the authenticated Gateway identifies the business admin.
 * A standalone Web app has no Gateway identity routes and keeps its controls.
 */
export class BusinessDeveloperAccess {
  /** Whether developer-only Conversation controls may render; false until an admin or standalone answer arrives. */
  readonly allowed = createSnapshotStore<boolean>(false)
  private pending: AbortController | undefined

  constructor(private readonly fetcher: Fetch = (input, init) => fetch(input, init)) {}

  /** Re-read after a page boot or connection reset; an older response cannot restore access. */
  async refresh(): Promise<void> {
    this.pending?.abort()
    const controller = new AbortController()
    this.pending = controller
    this.allowed.set(false)
    const options: RequestInit = { credentials: 'same-origin', cache: 'no-store', signal: controller.signal }
    try {
      await this.readAccess(options, controller)
    } catch (_identityReadFailed) {
      // A missing or failed identity read has no administrator privileges.
    } finally {
      if (this.pending === controller) this.pending = undefined
    }
  }

  /**
   * Resolve one identity response into the current developer-access snapshot.
   * @param options - request options with the current refresh abort signal.
   * @param controller - controller whose signal fences stale responses.
   */
  private async readAccess(options: RequestInit, controller: AbortController): Promise<void> {
    const response = await this.fetcher('__gw/whoami', options)
    if (response.ok && (response.headers.get('content-type') ?? '').includes('application/json')) {
      const account: unknown = await response.json()
      if (!controller.signal.aborted) this.allowed.set(isRecord(account) && account['role'] === 'admin')
      return
    }
    if (response.status !== 404
      && !(response.ok && (response.headers.get('content-type') ?? '').includes('text/html'))) return
    const status = await this.fetcher('__gw/status', options)
    const standalone = status.status === 404
      || (status.ok && !(status.headers.get('content-type') ?? '').includes('application/json'))
    if (!controller.signal.aborted) this.allowed.set(standalone)
  }

  /** Stop an in-flight read before the owning plugin unloads. */
  dispose(): void {
    this.pending?.abort()
    this.pending = undefined
    this.allowed.set(false)
  }
}
