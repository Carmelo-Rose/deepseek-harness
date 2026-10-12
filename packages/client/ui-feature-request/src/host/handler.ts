/** Bounded single-operator admission and same-content deduplication for GitHub writes. */
import { createHash } from 'node:crypto'
import type { Config } from '../index.ts'
import type { FeatureRequestId, FeatureRequestSubmission, FeatureRequestResult } from '../types.ts'

interface RecordEntry {
  readonly fingerprint: string
  readonly ids: Set<string>
  readonly result: Promise<FeatureRequestResult>
  settledAt: number | null
  uncertain: boolean
}

const ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
const MAX_BODY_BYTES = 128 * 1024

function json(payload: object, status = 200): Response {
  return Response.json(payload, { status, headers: { 'cache-control': 'no-store' } })
}

function parse(text: string, config: Config): FeatureRequestSubmission | undefined {
  let value: unknown
  try { value = JSON.parse(text) } catch (_invalidJson) { return undefined }
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined
  const row = value as Record<string, unknown>
  if (Object.keys(row).length !== 3 || typeof row.id !== 'string' || !ID_PATTERN.test(row.id)
    || typeof row.title !== 'string' || typeof row.description !== 'string'
    || !row.title.trim() || !row.description.trim()
    || row.title.length > config.titleLimit || row.description.length > config.descriptionLimit
    || /[\r\n\x00]/.test(row.title) || row.description.includes('\x00')) return undefined
  return { id: row.id as FeatureRequestId, title: row.title, description: row.description }
}

async function readBody(body: ReadableStream<Uint8Array> | null, signal: AbortSignal): Promise<string | undefined> {
  const isAborted = (): boolean => signal.aborted
  if (isAborted()) return undefined
  const reader = body?.getReader()
  if (reader === undefined) return undefined
  const abort = (): void => { void reader.cancel().catch((_closedReader: unknown) => {}) }
  signal.addEventListener('abort', abort, { once: true })
  const chunks: Uint8Array[] = []
  let size = 0
  try {
    for (;;) {
      const chunk = await reader.read()
      if (isAborted()) return undefined
      if (chunk.done) break
      size += chunk.value.byteLength
      if (size > MAX_BODY_BYTES) { await reader.cancel(); return undefined }
      chunks.push(chunk.value)
    }
    return new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks))
  } catch (_unreadableBody) {
    return undefined
  } finally {
    signal.removeEventListener('abort', abort)
    reader.releaseLock()
  }
}

/** Owns writes until settlement; duplicate content shares one upstream operation. */
export class RequestHandler {
  private readonly records = new Map<string, RecordEntry>()
  private readonly ids = new Map<string, RecordEntry>()
  private starts: number[] = []
  private readonly operations = new Map<AbortController, Promise<FeatureRequestResult>>()
  private closed = false

  constructor(
    private readonly config: Config,
    private readonly credential: () => Promise<string | undefined>,
    private readonly fetcher: typeof fetch = fetch,
    private readonly now: () => number = Date.now,
  ) {}

  /**
   * Return presence and limits only; resolution errors fail closed without logging secrets.
   * @returns a no-store availability response.
   */
  async availability(): Promise<Response> {
    return json({ enabled: !this.closed && this.config.enabled && (await this.token()) !== undefined,
      titleLimit: this.config.titleLimit, descriptionLimit: this.config.descriptionLimit, timeoutMs: this.config.timeoutMs })
  }

  private async token(): Promise<string | undefined> {
    try { return await this.credential() } catch (_credentialUnavailable) { return undefined }
  }

  private accepting(): boolean { return !this.closed && this.config.enabled }

  /**
   * Accept only three explicit fields. Never automatically retry a GitHub write.
   * @param request - Request already authenticated and source-checked by Connection.
   * @returns confirmed creation, rejection, or a retained unknown outcome.
   */
  async submit(request: Request): Promise<Response> {
    if (!this.accepting()) return json({ ok: false, code: 'unavailable' }, 503)
    if (request.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase() !== 'application/json') {
      return json({ ok: false, code: 'invalid' }, 415)
    }
    const body = await readBody(request.body, AbortSignal.any([request.signal, AbortSignal.timeout(this.config.timeoutMs)]))
    const input = body === undefined ? undefined : parse(body, this.config)
    if (input === undefined) return json({ ok: false, code: 'invalid' }, 400)
    if (!this.accepting()) return json({ ok: false, code: 'unavailable' }, 503)
    const fingerprint = createHash('sha256').update(JSON.stringify([input.title, input.description])).digest('hex')
    this.prune()
    const byId = this.ids.get(input.id)
    if (byId !== undefined && byId.fingerprint !== fingerprint) return json({ ok: false, code: 'conflict' }, 409)
    const existing = byId ?? this.records.get(fingerprint)
    if (existing !== undefined) {
      if (byId === undefined) {
        if (this.ids.size >= this.config.maxRecords) return json({ ok: false, code: 'limited' }, 429)
        existing.ids.add(input.id)
        this.ids.set(input.id, existing)
      }
      return json(await existing.result)
    }
    // Reserve before credential resolution, so async credential reads cannot race admissions.
    const time = this.now()
    this.starts = this.starts.filter(start => time - start < this.config.rateWindowMs)
    if (this.starts.length >= this.config.maxSubmissions || this.ids.size >= this.config.maxRecords) {
      return json({ ok: false, code: 'limited' }, 429)
    }
    this.starts.push(time)
    const controller = new AbortController()
    const result = this.create(input, controller)
    const entry: RecordEntry = { fingerprint, ids: new Set([input.id]), result, settledAt: null, uncertain: false }
    this.records.set(fingerprint, entry)
    this.ids.set(input.id, entry)
    this.operations.set(controller, result)
    const outcome = await result
    this.operations.delete(controller)
    entry.settledAt = this.now()
    entry.uncertain = !outcome.ok && outcome.code === 'unknown'
    // Known rejections may be retried with the same id; uncertain writes stay reserved.
    if (!outcome.ok && !entry.uncertain) this.remove(entry)
    return json(outcome, outcome.ok ? 201 : outcome.code === 'unavailable' ? 503 : 502)
  }

  private remove(entry: RecordEntry): void {
    this.records.delete(entry.fingerprint)
    for (const id of entry.ids) this.ids.delete(id)
  }

  private prune(): void {
    for (const entry of this.records.values()) {
      if (!entry.uncertain && entry.settledAt !== null && this.now() - entry.settledAt >= this.config.dedupeMs) {
        this.records.delete(entry.fingerprint)
      }
    }
  }

  private async create(input: FeatureRequestSubmission, controller: AbortController): Promise<FeatureRequestResult> {
    const token = await this.token()
    if (this.closed || controller.signal.aborted || !token) return { ok: false, code: 'unavailable' }
    const timer = setTimeout(() => { controller.abort() }, this.config.timeoutMs)
    try {
      const response = await this.fetcher(`https://api.github.com/repos/${this.config.repository}/issues`, {
        method: 'POST', redirect: 'error', signal: controller.signal,
        headers: { authorization: `Bearer ${token}`, accept: 'application/vnd.github+json',
          'content-type': 'application/json', 'x-github-api-version': '2022-11-28' },
        body: JSON.stringify({ title: input.title, body: input.description, labels: [this.config.issueLabel] }),
      })
      // 5xx may follow a committed write; do not replay it as a known rejection.
      if (response.status !== 201) {
        await response.body?.cancel()
        return { ok: false, code: response.status >= 400 && response.status < 500 ? 'upstream' : 'unknown' }
      }
      const text = await readBody(response.body, controller.signal)
      if (text === undefined) return { ok: false, code: 'unknown' }
      const raw: unknown = JSON.parse(text)
      if (typeof raw !== 'object' || raw === null) return { ok: false, code: 'unknown' }
      const data = raw as Record<string, unknown>
      if (typeof data.number !== 'number' || !Number.isSafeInteger(data.number) || data.number < 1) {
        return { ok: false, code: 'unknown' }
      }
      return { ok: true, number: data.number, url: `https://github.com/${this.config.repository}/issues/${String(data.number)}` }
    } catch (_upstreamWriteUncertain) {
      return { ok: false, code: 'unknown' }
    } finally {
      clearTimeout(timer)
    }
  }

  /**
   * Stop admission and abort active writes.
   * @returns after every owned write has settled.
   */
  async dispose(): Promise<void> {
    this.closed = true
    for (const controller of this.operations.keys()) controller.abort()
    await Promise.all(this.operations.values())
  }
}
