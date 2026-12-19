/**
 * Streaming workspace download URL builders and loopback client-opener bridge.
 * When the lightweight local opener runs on the tenant's own device, clicking
 * open fetches the authorized stream with the browser's session cookies and
 * hands the bytes directly to `http://127.0.0.1:38492` to open locally.
 */

import { createSnapshotStore, type SnapshotStore } from '@deepseek-ai/dsh-client-store'

const WORKSPACE_FILE_DOWNLOAD_PATH = '/api/workspace-files/download'
const WORKSPACE_DIRECTORY_ARCHIVE_PATH = '/api/workspace-files/archive'

/** Loopback endpoint served by the optional lightweight local opener helper. */
export const LOCAL_OPENER_ORIGIN = 'http://127.0.0.1:38492'

const PROBE_TIMEOUT_MS = 250
const PROBE_CACHE_MS = 10_000

/**
 * Extract the trailing file or directory name from a POSIX or Windows path.
 * @param path - workspace-relative or absolute path.
 * @param fallback - name used when the path ends at a root separator.
 * @returns clean leaf segment.
 */
export function pathLeafName(path: string, fallback: string): string {
  const normalized = path.replaceAll('\\', '/').replace(/\/+$/, '')
  const index = normalized.lastIndexOf('/')
  const leaf = index === -1 ? normalized : normalized.slice(index + 1)
  return leaf.length > 0 && leaf !== '.' && leaf !== '..' ? leaf : fallback
}

/**
 * Build a root-relative authenticated streaming file-download URL.
 * @param base - application base URL (`document.baseURI`).
 * @param sessionId - authorizing Session id.
 * @param path - absolute or workspace-relative file path.
 * @returns origin-rooted download URL safe on nested SPA routes.
 */
export function workspaceDownloadUrl(base: string, sessionId: string, path: string): string {
  const url = new URL(WORKSPACE_FILE_DOWNLOAD_PATH, base)
  url.searchParams.set('sessionId', sessionId)
  url.searchParams.set('path', path)
  return url.href
}

/**
 * Build a root-relative authenticated streaming directory ZIP archive URL.
 * @param base - application base URL (`document.baseURI`).
 * @param sessionId - authorizing Session id.
 * @param path - absolute or workspace-relative directory path.
 * @returns origin-rooted archive URL safe on nested SPA routes.
 */
export function workspaceArchiveUrl(base: string, sessionId: string, path: string): string {
  const url = new URL(WORKSPACE_DIRECTORY_ARCHIVE_PATH, base)
  url.searchParams.set('sessionId', sessionId)
  url.searchParams.set('path', path)
  return url.href
}

/**
 * Start a native browser streaming download without buffering bytes in JS memory.
 * @param url - same-origin download URL returning `Content-Disposition: attachment`.
 */
export function triggerStreamingDownload(url: string): void {
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = ''
  anchor.rel = 'noopener'
  document.body.append(anchor)
  anchor.click()
  anchor.remove()
}

/**
 * Tracks whether a local opener helper responds on this browser's device and
 * forwards authorized DSH streams to it for native opening on the tenant's machine.
 */
export class LocalOpenerBridge {
  /** Whether the last health probe detected a running local opener on `127.0.0.1:38492`. */
  readonly available: SnapshotStore<boolean> = createSnapshotStore<boolean>(false)
  private lastProbeAt = 0
  private inflight: Promise<boolean> | undefined

  /**
   * @param fetcher - HTTP client used for health probes, DSH reads, and loopback POSTs.
   * @param origin - loopback helper origin.
   */
  constructor(
    private readonly fetcher: typeof fetch = (input, init) => fetch(input, init),
    private readonly origin: string = LOCAL_OPENER_ORIGIN,
  ) {}

  /**
   * Check whether the lightweight local opener is reachable on the user's device.
   * Results stay cached briefly to avoid repeated loopback probes during menu opens.
   * @param force - bypass the short TTL cache.
   * @returns true when `/health` answers `ok: true`.
   */
  probe(force = false): Promise<boolean> {
    if (!force && this.lastProbeAt > 0 && Date.now() - this.lastProbeAt < PROBE_CACHE_MS) {
      return Promise.resolve(this.available.getSnapshot())
    }
    this.inflight ??= this.runProbe().finally(() => {
      this.inflight = undefined
    })
    return this.inflight
  }

  /**
   * Download one file using the browser's Gateway cookie and hand it to the local opener.
   * @param downloadUrl - authenticated streaming download route.
   * @param name - filename presented to the local opener.
   * @param sessionId - Session namespace used to isolate local cache files.
   * @param action - `'open'` launches the file's default local app; `'reveal'` selects it in Explorer.
   * @param signal - cancellation signal.
   */
  async openFile(
    downloadUrl: string,
    name: string,
    sessionId: string,
    action: 'open' | 'reveal',
    signal: AbortSignal,
  ): Promise<void> {
    const source = await this.fetcher(downloadUrl, { credentials: 'same-origin', signal })
    if (!source.ok) throw new Error(`Download failed: HTTP ${String(source.status)}`)
    const bytes = await source.blob()
    const target = new URL('/open', this.origin)
    target.searchParams.set('name', name)
    target.searchParams.set('session', sessionId)
    target.searchParams.set('action', action)
    const response = await this.fetcher(target.href, {
      method: 'POST',
      headers: { 'content-type': 'application/octet-stream' },
      body: bytes,
      signal,
    })
    if (!response.ok) throw new Error(`Local opener refused: HTTP ${String(response.status)}`)
  }

  /**
   * Download one workspace directory ZIP using the browser's Gateway cookie and open it locally.
   * @param archiveUrl - authenticated streaming directory ZIP route.
   * @param name - folder name presented to the local opener.
   * @param sessionId - Session namespace used to isolate local cache directories.
   * @param signal - cancellation signal.
   */
  async openDirectory(
    archiveUrl: string,
    name: string,
    sessionId: string,
    signal: AbortSignal,
  ): Promise<void> {
    const source = await this.fetcher(archiveUrl, { credentials: 'same-origin', signal })
    if (!source.ok) throw new Error(`Archive download failed: HTTP ${String(source.status)}`)
    const bytes = await source.blob()
    const target = new URL('/open-archive', this.origin)
    target.searchParams.set('name', name)
    target.searchParams.set('session', sessionId)
    const response = await this.fetcher(target.href, {
      method: 'POST',
      headers: { 'content-type': 'application/zip' },
      body: bytes,
      signal,
    })
    if (!response.ok) throw new Error(`Local opener refused: HTTP ${String(response.status)}`)
  }

  private async runProbe(): Promise<boolean> {
    const controller = new AbortController()
    const timer = setTimeout(() => { controller.abort() }, PROBE_TIMEOUT_MS)
    try {
      const response = await this.fetcher(`${this.origin}/health`, {
        method: 'GET',
        cache: 'no-store',
        signal: controller.signal,
      })
      if (!response.ok) {
        this.available.set(false)
        return false
      }
      const payload = await response.json() as { readonly ok?: unknown }
      const ok = payload.ok === true
      this.available.set(ok)
      return ok
    } catch (_unreachable) {
      // No local opener is listening on this device; callers fall back to browser downloads.
      this.available.set(false)
      return false
    } finally {
      clearTimeout(timer)
      this.lastProbeAt = Date.now()
    }
  }
}
