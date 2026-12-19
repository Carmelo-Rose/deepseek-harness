/**
 * Gateway workbench sharing.
 * The browser reads `GET /__gw/directory` itself. This module sends one report
 * and the local files that report references, then accepts the copy the gateway
 * posts back to this Host. `DSH_GATEWAY_SHARE_TOKEN` stays in the process environment.
 * Limits and `reason` values match the gateway share protocol.
 */
import { createHash, randomUUID, timingSafeEqual } from 'node:crypto'
import { readFile, rm } from 'node:fs/promises'
import type { IncomingMessage, OutgoingHttpHeaders, ServerResponse } from 'node:http'
import { isAbsolute, join, resolve } from 'node:path'
import type { FileAttachmentRef } from '@deepseek-ai/dsh-attachment/types'
import { writeFileAtomic } from '@deepseek-ai/dsh-atomic-write'
import { z } from 'zod'
import { complianceReportSchema } from './schema.ts'
import type { ComplianceReport, ComplianceReportId, ShareFailureReason } from './types.ts'

/** Recipient backend route. The gateway posts here with the recipient's share token. */
export const SHARE_DELIVERIES_PATH = '/__share/internal/deliveries'
/** Gateway route that copies one report into each named tenant. */
export const REPORT_SHARES_PATH = '/__gw/internal/report-shares'
/** Browser route for the tenant directory. The dialog requests it; this process does not. */
export const GATEWAY_DIRECTORY_PATH = '__gw/directory'
/** Protocol generation shared with the gateway. */
export const SHARE_PROTOCOL = 2 as const
/**
 * One HTTP body, in bytes. The gateway entry and this receiver both use 2 MiB.
 * This receiver previously allowed 8 MiB; that value is not part of the protocol.
 */
export const SHARE_MAX_BODY_BYTES = 2 * 1024 * 1024
/** Raw bytes in one attachment chunk, before base64. The encoded request stays under {@link SHARE_MAX_BODY_BYTES}. */
export const SHARE_MAX_CHUNK_BYTES = 1 * 1024 * 1024
/** File references copied with one report. */
export const SHARE_MAX_ATTACHMENTS = 20
/** Total raw bytes of the file references copied with one report. */
export const SHARE_MAX_ATTACHMENT_BYTES = 20 * 1024 * 1024
/** Staged chunks older than this are deleted and cannot complete a report. */
export const SHARE_STAGING_TTL_MS = 10 * 60 * 1000
/**
 * Bytes reserved so the gateway can replace `recipients` with `from` and stay within
 * {@link SHARE_MAX_BODY_BYTES}. `from` holds two login fields of at most 128 characters each.
 */
export const SHARE_REENCODE_MARGIN_BYTES = 512
/** Failure reasons the gateway may return. Any other value is {@link normalizeShareReason}'s `internal`. */
export const SHARE_FAILURE_REASONS = [
  'unknown_user', 'self', 'recipient_unavailable', 'rejected', 'too_large', 'incomplete', 'internal',
] as const satisfies readonly ShareFailureReason[]

const USER_ENV = 'DSH_GATEWAY_USER'
const TOKEN_ENV = 'DSH_GATEWAY_SHARE_TOKEN'
const URL_ENV = 'DSH_GATEWAY_INTERNAL_URL'
const LOGIN_NAME = /^[^\s\p{C}]{1,128}$/u
const ATTACHMENT_ID = /^sha256:[a-f0-9]{64}$/u
const SHA256_HEX = /^[a-f0-9]{64}$/u
const MEDIA_TYPE = /^[\w.+-]+\/[\w.+-]+$/u
const MAX_CHUNKS = SHARE_MAX_ATTACHMENT_BYTES / SHARE_MAX_CHUNK_BYTES
const CHUNK_B64 = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/u

/** One gateway login and the loopback call that can spend its share token. */
export interface GatewayShareTarget {
  readonly user: string
  readonly token: string
  readonly endpoint: string
}

/** One file the gateway listed for the report being delivered. */
export interface ShareManifestItem {
  readonly attachmentId: string
  readonly bytes: number
  readonly mediaType: string
  readonly sha256: string
}

/** One chunk of a file referenced by the report being delivered. */
export interface ShareChunk {
  readonly from: { readonly name: string; readonly displayName: string }
  readonly shareId: string
  readonly reportId: string
  readonly attachmentId: string
  readonly index: number
  readonly total: number
  readonly data: Uint8Array
}

/** A report the gateway asked this Host to keep for its own login. */
export interface AcceptedShare {
  /** Empty for a body that has no `kind`. Protocol 2 sends a UUID. */
  readonly shareId: string
  readonly from: { readonly name: string; readonly displayName: string }
  readonly report: ComplianceReport
  readonly recipient: string
  readonly manifest: readonly ShareManifestItem[]
}

/** Outcome of publishing one delivered report. `aborted` and `incomplete` publish nothing. */
export type ShareCommitResult = 'stored' | 'duplicate' | 'conflict' | 'incomplete' | 'aborted'

/** Staged bytes for one share. {@link ShareStaging} is the home-backed implementation. */
export interface ShareStage {
  /** Delete staged chunks for one sender and share. An empty share id has no directory. */
  discard(fromName: string, shareId: string): Promise<void>
  /**
   * Read chunks that match the manifest.
   * @returns the bytes, or absence when the share cannot be published.
   */
  take(fromName: string, shareId: string, manifest: readonly ShareManifestItem[]): Promise<Map<string, Uint8Array> | undefined>
}

/** Fields this Host can read and write while publishing one delivery. */
export interface ShareCommitPorts {
  readonly delivery: AcceptedShare
  readonly signal: AbortSignal
  /** When true, a commit that has not started writing publishes nothing. */
  readonly draining: () => boolean
  readonly staging: ShareStage
  readonly now: () => number
  readonly saveFile: (data: Uint8Array, name: string) => Promise<FileAttachmentRef>
  readonly getReport: (id: ComplianceReportId) => ComplianceReport | undefined
  readonly getDelivery: (id: string) => unknown
  readonly putReport: (report: ComplianceReport) => Promise<unknown>
  readonly deleteReport: (id: ComplianceReportId) => Promise<unknown>
  readonly putDelivery: (record: {
    readonly reportId: string
    readonly recipient: string
    readonly fromName: string
    readonly fromDisplayName: string
    readonly receivedAt: number
  }) => Promise<void>
}

/**
 * A share post failed before or instead of a per-login result.
 * The message is fixed and does not include the gateway body or the share token.
 */
export class GatewayShareError extends /* plain-error: package-local error class; no coded public contract. */ Error {
  /** `too_large` is a size refusal. `refused` is every other transport or body refusal. */
  readonly reason: 'too_large' | 'refused'

  /**
   * @param reason - stable failure identity.
   */
  constructor(reason: 'too_large' | 'refused') {
    super(reason === 'too_large' ? 'The report or attachment is too large' : 'Gateway share delivery was refused')
    this.name = 'GatewayShareError'
    this.reason = reason
  }
}

const fromSchema = z.object({ name: z.string(), displayName: z.string() }).strict()
const manifestItem = z.object({
  attachmentId: z.string(),
  bytes: z.number().int().nonnegative(),
  mediaType: z.string(),
  sha256: z.string(),
}).strict()
const reportCarrier = z.object({
  id: z.string(), title: z.string(), payload: z.unknown(),
}).strict()
const senderChunk = z.object({
  kind: z.literal('attachment-chunk'),
  protocol: z.literal(SHARE_PROTOCOL),
  shareId: z.uuid(),
  recipients: z.array(z.string()).min(1).max(100),
  reportId: z.uuid(),
  attachmentId: z.string(),
  index: z.number().int().nonnegative(),
  total: z.number().int().min(1).max(MAX_CHUNKS),
  dataB64: z.string(),
}).strict()
const senderReport = z.object({
  kind: z.literal('report'),
  protocol: z.literal(SHARE_PROTOCOL),
  shareId: z.uuid(),
  recipients: z.array(z.string()).min(1).max(100),
  report: reportCarrier,
  manifest: z.array(manifestItem).max(SHARE_MAX_ATTACHMENTS),
}).strict()
const recipientChunk = senderChunk.omit({ recipients: true }).extend({ from: fromSchema }).strict()
const recipientReport = senderReport.omit({ recipients: true }).extend({ from: fromSchema }).strict()
const legacyReport = z.object({
  from: fromSchema,
  report: reportCarrier,
}).strict()
const shareReply = z.object({
  results: z.array(z.object({
    name: z.string(),
    ok: z.boolean(),
    reason: z.string().optional(),
  }).strict()),
}).strict()

interface ShareFile {
  readonly ref: FileAttachmentRef
  readonly mediaType: string
  readonly data: Uint8Array
  readonly sha256: string
}

interface PreparedShare {
  readonly files: readonly ShareFile[]
}

/**
 * Map a gateway `reason` onto the protocol set.
 * A missing or unrecognized value is `internal` and is not returned unchanged.
 * @param value - the `reason` field, when the gateway sent one.
 * @returns a protocol reason.
 */
export function normalizeShareReason(value: string | undefined): ShareFailureReason {
  switch (value) {
    case 'unknown_user':
    case 'self':
    case 'recipient_unavailable':
    case 'rejected':
    case 'too_large':
    case 'incomplete':
    case 'internal':
      return value
    default:
      return 'internal'
  }
}

/**
 * Whether one sender body leaves room for the gateway to add `from`.
 * The count is UTF-8 bytes, not JavaScript string length.
 * @param body - JSON text this Host would post.
 * @returns false when the gateway's re-encoded body could exceed {@link SHARE_MAX_BODY_BYTES}.
 */
export function shareRequestFits(body: string): boolean {
  return Buffer.byteLength(body, 'utf8') + SHARE_REENCODE_MARGIN_BYTES <= SHARE_MAX_BODY_BYTES
}

/**
 * Directory for staged chunks, beside the local attachment root.
 * The attachment root is `<home>/attachments/v1`, so the result is `<home>/share-staging`.
 * @param attachments - the mounted attachment service. Only a local store has `root`.
 * @returns the absolute staging directory.
 * @throws when this Host has no local attachment root. Chunks are not written anywhere else.
 */
export function shareStagingDirectory(attachments: object): string {
  if (!('root' in attachments)) throw /* plain-error: shareStagingDirectory throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('Share staging requires the local attachment store')
  const root = attachments.root
  if (typeof root !== 'string' || !isAbsolute(root)) throw /* plain-error: shareStagingDirectory throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('Share staging requires the local attachment store')
  return resolve(root, '..', '..', 'share-staging')
}

/**
 * Login name injected for this Host. Empty and whitespace are absent.
 * @param env - process environment. Browser headers are not a source.
 * @returns the gateway login, or absence outside a gateway launch.
 */
export function gatewayLogin(env: NodeJS.ProcessEnv): string | undefined {
  const value = env[USER_ENV]?.trim()
  return value === undefined || value === '' ? undefined : value
}

/**
 * Loopback target for one share post. A missing token or a non-loopback URL is not a target.
 * @param env - process environment.
 * @returns the login, token, and report-shares URL, or absence when the launch is incomplete.
 */
export function gatewayShareTarget(env: NodeJS.ProcessEnv): GatewayShareTarget | undefined {
  const secret = shareSecret(env)
  const endpoint = shareEndpoint(env[URL_ENV])
  if (secret === undefined || endpoint === undefined) return undefined
  return { user: secret.user, token: secret.token, endpoint }
}

/** Login and share token for the receive route. The outbound URL is not required to accept a copy. */
function shareSecret(env: NodeJS.ProcessEnv): { readonly user: string; readonly token: string } | undefined {
  const user = gatewayLogin(env)
  const token = env[TOKEN_ENV]?.trim()
  if (user === undefined || token === undefined || token === '') return undefined
  return { user, token }
}

/**
 * Title stored with the one report being forwarded. The browser does not supply it.
 * @param report - the owned report.
 * @returns product names, or the report title when every product name is blank.
 */
export function gatewayReportTitle(report: ComplianceReport): string {
  const names = report.products.map(product => product.name.trim()).filter(name => name !== '')
  return names.length === 0 ? '商品检测报告' : names.join('、')
}

/**
 * Post one report, then its referenced local files, to the gateway.
 * Files are the `products.assets` references of this report only. External URLs are not read.
 * The token is the Authorization value and is not returned. Gateway `reason` values outside
 * the protocol set become `internal`.
 * @param input - owned report, selected logins, the gateway target, and a reader for this home's files.
 * @returns one result per requested login. People omitted by the gateway are failures.
 * @throws GatewayShareError when the body cannot be sent or the gateway refuses the whole post.
 */
export async function postGatewayReport(input: {
  readonly report: ComplianceReport
  readonly recipients: readonly string[]
  readonly target: GatewayShareTarget
  readonly fetch: typeof fetch
  readonly readFile?: (ref: FileAttachmentRef) => Promise<Uint8Array>
}): Promise<readonly { readonly name: string; readonly ok: boolean; readonly reason?: ShareFailureReason }[]> {
  const requested = uniqueLogins(input.recipients)
  const local = new Map<string, { name: string; ok: false; reason: ShareFailureReason }>()
  const accepted: string[] = []
  for (const name of requested) {
    if (name === input.target.user) local.set(name, { name, ok: false, reason: 'self' })
    else if (!isLoginName(name)) local.set(name, { name, ok: false, reason: 'unknown_user' })
    else accepted.push(name)
  }
  const finish = (remote: ReadonlyMap<string, { ok: boolean; reason?: ShareFailureReason }>) => requested.map((name) => {
    const held = local.get(name)
    if (held !== undefined) return held
    const result = remote.get(name)
    if (result?.ok === true) return { name, ok: true as const }
    return { name, ok: false as const, reason: result?.reason ?? 'internal' }
  })
  if (accepted.length === 0) return finish(new Map())
  const prepared = await prepareShare(input.report, input.readFile)
  const shareId = randomUUID()
  const outcomes = new Map<string, { ok: boolean; reason?: ShareFailureReason }>(accepted.map(name => [name, { ok: true }]))
  for (const file of prepared.files) {
    const parts = chunkBytes(file.data)
    for (const [index, part] of parts.entries()) {
      const pending = accepted.filter(name => outcomes.get(name)?.ok === true)
      if (pending.length === 0) break
      applyOutcomes(outcomes, await postShare(input, {
        kind: 'attachment-chunk', protocol: SHARE_PROTOCOL, shareId, recipients: pending,
        reportId: input.report.id, attachmentId: String(file.ref.attachmentId),
        index, total: parts.length, dataB64: Buffer.from(part).toString('base64'),
      }))
    }
  }
  const pending = accepted.filter(name => outcomes.get(name)?.ok === true)
  if (pending.length > 0) {
    applyOutcomes(outcomes, await postShare(input, {
      kind: 'report', protocol: SHARE_PROTOCOL, shareId, recipients: pending,
      report: { id: input.report.id, title: gatewayReportTitle(input.report), payload: input.report },
      manifest: prepared.files.map(file => ({
        attachmentId: String(file.ref.attachmentId), bytes: file.data.byteLength,
        mediaType: file.mediaType, sha256: file.sha256,
      })),
    }))
  }
  return finish(outcomes)
}

/**
 * Accept or refuse `POST /__share/internal/deliveries`.
 * The route answers 404 when this Host has no share token, matching a disabled internal route.
 * The recipient is `DSH_GATEWAY_USER`. Request headers do not choose it.
 * While `draining` is true, the route answers 503 `{error:"recipient_unavailable", reason:"recipient_unavailable"}` before it checks
 * the method, token, or body, and before it writes. The same answer is used for a chunk or report
 * that has not started writing. A write already started finishes or leaves no partial file.
 * A body of more than {@link SHARE_MAX_BODY_BYTES} answers 413 and closes the connection.
 * A recognized refusal includes a protocol `reason` and a fixed `error` code, not the thrown message.
 * A thrown accept or chunk handler answers 500 `{error:"delivery failed", reason:"internal"}`.
 * The log line names the filesystem step (`mkdir`, `open`, `write`, `fsync`, `rename`, `cleanup`, or `other`)
 * and includes `errno`, `code`, and `syscall` when those values are short filesystem tokens.
 * It does not include the path, the request body, or the token.
 * After the body parses, an aborted signal does not call `accept` or `acceptChunk`.
 * @param req - the gateway's request.
 * @param res - response owned by this handler.
 * @param deps - process environment, drain state, the diagnostic log line, and storage.
 */
export async function handleShareDelivery(
  req: IncomingMessage,
  res: ServerResponse,
  deps: {
    readonly env: NodeJS.ProcessEnv
    readonly log: (message: string) => void
    readonly draining: () => boolean
    readonly acceptChunk: (chunk: ShareChunk, signal: AbortSignal) => Promise<'stored' | 'rejected' | 'too_large' | 'unavailable'>
    readonly accept: (delivery: AcceptedShare, signal: AbortSignal) => Promise<ShareCommitResult>
    readonly signal?: AbortSignal
    readonly maxBytes?: number
  },
): Promise<void> {
  if (deps.draining()) {
    refuseUnavailable(req, res)
    return
  }
  if (req.method !== 'POST') {
    res.writeHead(405, { allow: 'POST' })
    res.end()
    return
  }
  const secret = shareSecret(deps.env)
  if (secret === undefined) {
    sendJson(res, 404, { error: 'not found' })
    return
  }
  const presented = bearer(req.headers.authorization)
  if (presented === undefined || !tokenMatches(secret.token, presented)) {
    sendJson(res, 401, { error: 'unauthorized' })
    return
  }
  const watched = bindShareAbort(req, deps.signal)
  try {
    const raw = await readBody(req, deps.maxBytes ?? SHARE_MAX_BODY_BYTES)
    if (deps.draining()) {
      refuseUnavailable(req, res)
      return
    }
    if (raw === null) {
      sendJson(res, 413, { error: 'payload too large' }, true)
      return
    }
    const inbound = parseInbound(raw, secret.user)
    if (inbound.kind === 'invalid') {
      sendRefusal(res, 400, 'invalid delivery', inbound.reason)
      return
    }
    if (watched.signal.aborted) {
      refuseDelivery(res, deps.log)
      return
    }
    if (inbound.kind === 'chunk') {
      const outcome = await deps.acceptChunk(inbound.chunk, watched.signal)
      if (outcome === 'unavailable') {
        refuseUnavailable(req, res)
        return
      }
      if (outcome !== 'stored') {
        sendRefusal(res, 400, 'invalid delivery', outcome)
        return
      }
      sendJson(res, 200, { ok: true })
      return
    }
    const outcome = await deps.accept(inbound.delivery, watched.signal)
    if (outcome === 'aborted' && deps.draining()) {
      refuseUnavailable(req, res)
      return
    }
    sendCommit(res, outcome, deps.log)
  } catch (error) {
    // The response stays a fixed refusal. The log keeps the step and filesystem fields only.
    refuseDelivery(res, deps.log, error)
  } finally {
    watched.stop()
  }
}

/**
 * Read the abort flag through a call.
 * TypeScript keeps the first `signal.aborted` check narrowed to `false`, so a later direct check looks unreachable.
 * @param signal - caller cancellation.
 * @returns whether the signal is aborted now.
 */
function isAborted(signal: AbortSignal): boolean {
  return signal.aborted
}

/**
 * Publish a parsed delivery into this home.
 * `draining` and the signal are checked after the manifest matches the staged bytes and before any attachment or report write.
 * An abort between the report write and the delivery write deletes the report. A delivery-write failure does too.
 * @param input - parsed delivery, staging, and this home's report and attachment operations.
 * @returns the publish outcome. `stored` is the only outcome that leaves both rows in place.
 */
export async function commitGatewayShare(input: ShareCommitPorts): Promise<ShareCommitResult> {
  const { delivery } = input
  const id = delivery.report.id
  if (input.getDelivery(id) !== undefined) {
    await input.staging.discard(delivery.from.name, delivery.shareId)
    return 'duplicate'
  }
  if (input.getReport(id) !== undefined) {
    await input.staging.discard(delivery.from.name, delivery.shareId)
    return 'conflict'
  }
  const required = referencedFiles(delivery.report)
  if (required === undefined || !manifestMatches(required, delivery.manifest)) {
    await input.staging.discard(delivery.from.name, delivery.shareId)
    return 'incomplete'
  }
  const files = delivery.manifest.length === 0
    ? new Map<string, Uint8Array>()
    : await input.staging.take(delivery.from.name, delivery.shareId, delivery.manifest)
  if (files === undefined) return 'incomplete'
  if (input.signal.aborted || input.draining()) {
    await input.staging.discard(delivery.from.name, delivery.shareId)
    return 'aborted'
  }
  const saved = new Map<string, FileAttachmentRef>()
  for (const item of delivery.manifest) {
    const data = files.get(item.attachmentId)
    const name = required.names.get(item.attachmentId)
    /* v8 ignore next -- a matching manifest always has the staged bytes and the file name */
    if (data === undefined || name === undefined) {
      await input.staging.discard(delivery.from.name, delivery.shareId)
      return 'incomplete'
    }
    saved.set(item.attachmentId, await input.saveFile(data, name))
  }
  if (isAborted(input.signal)) {
    await input.staging.discard(delivery.from.name, delivery.shareId)
    return 'aborted'
  }
  const report = remapReport(delivery.report, saved)
  try {
    await input.putReport(report)
  } catch (error) {
    await input.staging.discard(delivery.from.name, delivery.shareId)
    throw error
  }
  if (isAborted(input.signal)) {
    await input.deleteReport(id)
    await input.staging.discard(delivery.from.name, delivery.shareId)
    return 'aborted'
  }
  try {
    await input.putDelivery({
      reportId: id, recipient: delivery.recipient, fromName: delivery.from.name,
      fromDisplayName: delivery.from.displayName, receivedAt: input.now(),
    })
  } catch (error) {
    await input.deleteReport(id)
    await input.staging.discard(delivery.from.name, delivery.shareId)
    throw error
  }
  await input.staging.discard(delivery.from.name, delivery.shareId)
  return 'stored'
}

interface LedgerAttachment { readonly total: number; readonly bytes: number }
interface Ledger { readonly savedAt: number; readonly attachments: Readonly<Record<string, LedgerAttachment>> }

/**
 * Chunks staged under one home until the report arrives or the TTL passes.
 * Directory names are hashes. Attachment ids and login names are not path segments.
 */
export class ShareStaging {
  private tail: Promise<void> = Promise.resolve()

  /**
   * @param directory - absolute directory owned by this home.
   * @param now - clock used for the staging TTL. Production uses `Date.now`.
   * @param accepting - when this returns false, a chunk write that has not started is refused. The default accepts.
   */
  constructor(
    private readonly directory: string,
    private readonly now: () => number = Date.now,
    private readonly accepting: () => boolean = () => true,
  ) {}

  /**
   * Store one chunk. The same index and bytes may be repeated.
   * A different payload, a new file past the count, or a reserved size past the total deletes the share.
   * @param chunk - parsed chunk for one sender and share.
   * @returns `stored` when the chunk is kept, `unavailable` when a write has not started and this store is not
   * accepting, `too_large` when the chunk exceeds a protocol limit, otherwise `rejected`.
   */
  putChunk(chunk: ShareChunk): Promise<'stored' | 'rejected' | 'too_large' | 'unavailable'> {
    return this.queue(() => this.writeChunk(chunk))
  }

  /**
   * Read and check every manifest entry. A gap, hash mismatch, or size mismatch deletes the share.
   * @param fromName - sender login.
   * @param shareId - protocol share id. An empty id has no staged files.
   * @param manifest - files the report claims.
   * @returns the raw bytes, or absence when the share cannot be published.
   */
  take(
    fromName: string, shareId: string, manifest: readonly ShareManifestItem[],
  ): Promise<Map<string, Uint8Array> | undefined> {
    if (shareId === '') return Promise.resolve(undefined)
    return this.queue(() => this.readShare(fromName, shareId, manifest))
  }

  /**
   * Delete one share's staged chunks. An empty share id is the legacy report body and has nothing to delete.
   * @param fromName - sender login.
   * @param shareId - protocol share id.
   * @returns after the directory is gone.
   */
  discard(fromName: string, shareId: string): Promise<void> {
    if (shareId === '') return Promise.resolve()
    return this.queue(async () => { await rm(this.shareDir(fromName, shareId), { recursive: true, force: true }) })
  }

  private queue<T>(job: () => Promise<T>): Promise<T> {
    const previous = this.tail
    const gate = Promise.withResolvers<void>()
    this.tail = gate.promise
    return previous.then(async () => {
      try { return await job() }
      finally { gate.resolve() }
    })
  }

  private async writeChunk(chunk: ShareChunk): Promise<'stored' | 'rejected' | 'too_large' | 'unavailable'> {
    if (!this.accepting()) return 'unavailable'
    if (chunk.data.byteLength > SHARE_MAX_CHUNK_BYTES || chunk.total > MAX_CHUNKS) return 'too_large'
    if (chunk.index >= chunk.total) return 'rejected'
    const ledger = await this.loadLedger(chunk.from.name, chunk.shareId) ?? { savedAt: this.now(), attachments: {} }
    const current = ledger.attachments[chunk.attachmentId]
    if (current === undefined && Object.keys(ledger.attachments).length >= SHARE_MAX_ATTACHMENTS) {
      await this.remove(chunk.from.name, chunk.shareId)
      return 'too_large'
    }
    if (current !== undefined && current.total !== chunk.total) {
      await this.remove(chunk.from.name, chunk.shareId)
      return 'rejected'
    }
    if (reservedBytes(ledger, chunk) > SHARE_MAX_ATTACHMENT_BYTES) {
      await this.remove(chunk.from.name, chunk.shareId)
      return 'too_large'
    }
    const dir = join(this.shareDir(chunk.from.name, chunk.shareId), stageHash(chunk.attachmentId))
    const file = join(dir, String(chunk.index))
    const previous = await readOptional(file)
    if (previous !== undefined) {
      if (Buffer.compare(previous, chunk.data) !== 0) {
        await this.remove(chunk.from.name, chunk.shareId)
        return 'rejected'
      }
      await this.writeLedger(chunk.from.name, chunk.shareId, { ...ledger, savedAt: this.now() })
      return 'stored'
    }
    const nextBytes = (current?.bytes ?? 0) + chunk.data.byteLength
    await writeFileAtomic(file, chunk.data, { mode: 0o600, dirMode: 0o700 })
    await this.writeLedger(chunk.from.name, chunk.shareId, {
      savedAt: this.now(),
      attachments: { ...ledger.attachments, [chunk.attachmentId]: { total: chunk.total, bytes: nextBytes } },
    })
    return 'stored'
  }

  private async readShare(
    fromName: string, shareId: string, manifest: readonly ShareManifestItem[],
  ): Promise<Map<string, Uint8Array> | undefined> {
    const ledger = await this.loadLedger(fromName, shareId)
    if (ledger === undefined) return undefined
    const files = new Map<string, Uint8Array>()
    for (const item of manifest) {
      const meta = ledger.attachments[item.attachmentId]
      if (meta === undefined) {
        await this.remove(fromName, shareId)
        return undefined
      }
      const parts: Buffer[] = []
      const dir = join(this.shareDir(fromName, shareId), stageHash(item.attachmentId))
      for (let index = 0; index < meta.total; index += 1) {
        const part = await readOptional(join(dir, String(index)))
        if (part === undefined) {
          await this.remove(fromName, shareId)
          return undefined
        }
        parts.push(part)
      }
      const data = Buffer.concat(parts)
      const digest = createHash('sha256').update(data).digest('hex')
      if (data.byteLength !== item.bytes || digest !== item.sha256 || `sha256:${digest}` !== item.attachmentId) {
        await this.remove(fromName, shareId)
        return undefined
      }
      files.set(item.attachmentId, data)
    }
    return files
  }

  private shareDir(fromName: string, shareId: string): string {
    return join(this.directory, stageHash(`${fromName}\0${shareId}`))
  }

  private async loadLedger(fromName: string, shareId: string): Promise<Ledger | undefined> {
    const text = await readOptional(join(this.shareDir(fromName, shareId), 'ledger.json'))
    if (text === undefined) return undefined
    let parsed: unknown
    try {
      parsed = JSON.parse(text.toString('utf8'))
    } catch (error) {
      // A ledger that is not JSON cannot name a complete share.
      void error
      await this.remove(fromName, shareId)
      return undefined
    }
    if (!isLedger(parsed) || this.now() - parsed.savedAt > SHARE_STAGING_TTL_MS) {
      await this.remove(fromName, shareId)
      return undefined
    }
    return parsed
  }

  private async writeLedger(fromName: string, shareId: string, ledger: Ledger): Promise<void> {
    await writeFileAtomic(join(this.shareDir(fromName, shareId), 'ledger.json'), JSON.stringify(ledger), {
      mode: 0o600, dirMode: 0o700,
    })
  }

  private async remove(fromName: string, shareId: string): Promise<void> {
    await rm(this.shareDir(fromName, shareId), { recursive: true, force: true })
  }
}

/** A request abort source. `IncomingMessage` satisfies it. */
export interface ShareAbortSource {
  readonly aborted: boolean
  once(event: 'aborted', listener: () => void): void
  removeListener(event: 'aborted', listener: () => void): void
}

/**
 * Abort when the HTTP request aborts or `extra` aborts.
 * @param req - the delivery request.
 * @param extra - optional signal, such as the Host lifetime.
 * @returns the combined signal and a stop function that removes the listeners.
 */
export function bindShareAbort(req: ShareAbortSource, extra: AbortSignal | undefined): {
  readonly signal: AbortSignal
  readonly stop: () => void
} {
  const controller = new AbortController()
  const abort = (): void => { controller.abort() }
  if (req.aborted) abort()
  else req.once('aborted', abort)
  if (extra?.aborted === true) abort()
  else if (extra !== undefined) extra.addEventListener('abort', abort, { once: true })
  return {
    signal: controller.signal,
    stop: () => {
      req.removeListener('aborted', abort)
      extra?.removeEventListener('abort', abort)
    },
  }
}

/**
 * Read one local file for a share, stopping once the protocol byte limit is passed.
 * @param attachments - this home's attachment store.
 * @param ref - file referenced by the report being sent.
 * @param signal - caller cancellation. It does not change the byte limit.
 * @returns the verbatim file bytes.
 * @throws GatewayShareError when the file is larger than {@link SHARE_MAX_ATTACHMENT_BYTES}.
 */
export async function readShareAttachment(
  attachments: { readFileStream(ref: FileAttachmentRef, signal?: AbortSignal): AsyncIterable<Uint8Array> },
  ref: FileAttachmentRef,
  signal: AbortSignal,
): Promise<Uint8Array> {
  const chunks: Uint8Array[] = []
  let bytes = 0
  for await (const chunk of attachments.readFileStream(ref, signal)) {
    bytes += chunk.byteLength
    if (bytes > SHARE_MAX_ATTACHMENT_BYTES) throw new GatewayShareError('too_large')
    chunks.push(chunk)
  }
  return Buffer.concat(chunks, bytes)
}

/**
 * Run one share commit after the previous commit for the same report id.
 * A rejected commit does not reject the chain, so the next commit still runs.
 * @param previous - the previous commit's settled promise.
 * @param job - the next commit.
 * @returns the commit result and a promise that is fulfilled either way.
 */
export function chainShareCommit<T>(previous: Promise<void>, job: () => Promise<T>): {
  readonly result: Promise<T>
  readonly settled: Promise<void>
} {
  const result = previous.then(job)
  const settled = result.then(() => undefined, () => undefined)
  return { result, settled }
}

/**
 * Drop the recorded commit when it is still the latest one for this report id.
 * @param writes - in-process commits keyed by report id.
 * @param id - report being published.
 * @param settled - the commit being released.
 */
export function releaseShareCommit(writes: Map<string, Promise<void>>, id: string, settled: Promise<void>): void {
  if (writes.get(id) === settled) writes.delete(id)
}

function uniqueLogins(recipients: readonly string[]): string[] {
  const names: string[] = []
  for (const recipient of recipients) {
    const name = recipient.trim()
    if (name !== '' && !names.includes(name)) names.push(name)
  }
  return names
}

function isLoginName(value: string): boolean {
  return LOGIN_NAME.test(value)
}

/**
 * `http://127.0.0.1:<port>` only, so the share token is not sent to another host.
 * @param value - `DSH_GATEWAY_INTERNAL_URL`.
 * @returns the report-shares URL, or absence when the value is not that loopback form.
 */
function shareEndpoint(value: string | undefined): string | undefined {
  if (value === undefined) return undefined
  let url: URL
  try {
    url = new URL(value)
  } catch (error) {
    // A value that is not a URL is not a gateway target.
    void error
    return undefined
  }
  if (url.protocol !== 'http:' || url.hostname !== '127.0.0.1') return undefined
  if (url.username !== '' || url.password !== '' || url.search !== '' || url.hash !== '') return undefined
  if (url.pathname !== '/') return undefined
  if (!/^[1-9]\d{0,4}$/u.test(url.port)) return undefined
  return `http://127.0.0.1:${url.port}${REPORT_SHARES_PATH}`
}

function bearer(header: string | string[] | undefined): string | undefined {
  if (typeof header !== 'string') return undefined
  const match = /^Bearer ([\x21-\x7e]{1,512})$/iu.exec(header.trim())
  return match?.[1]
}

function tokenMatches(expected: string, presented: string): boolean {
  const left = createHash('sha256').update(expected).digest()
  const right = createHash('sha256').update(presented).digest()
  return timingSafeEqual(left, right)
}

async function prepareShare(
  report: ComplianceReport,
  readFile: ((ref: FileAttachmentRef) => Promise<Uint8Array>) | undefined,
): Promise<PreparedShare> {
  const listed = listShareFiles(report)
  if (!listed.ok) throw new GatewayShareError(listed.reason)
  if (listed.files.length === 0) return { files: [] }
  if (readFile === undefined) throw new GatewayShareError('refused')
  const files: ShareFile[] = []
  for (const file of listed.files) {
    const data = await readListedFile(file.ref, readFile)
    if (data.byteLength !== file.ref.bytes) throw new GatewayShareError('refused')
    const sha256 = createHash('sha256').update(data).digest('hex')
    if (`sha256:${sha256}` !== String(file.ref.attachmentId)) throw new GatewayShareError('refused')
    files.push({ ...file, data, sha256 })
  }
  return { files }
}

function listShareFiles(
  report: ComplianceReport,
): { ok: true; files: readonly { ref: FileAttachmentRef; mediaType: string }[] } | { ok: false; reason: 'too_large' | 'refused' } {
  const files: { ref: FileAttachmentRef; mediaType: string }[] = []
  const seen = new Map<string, string>()
  let total = 0
  for (const product of report.products) {
    for (const asset of product.assets) {
      if (asset.file === undefined) continue
      const id = String(asset.file.attachmentId)
      if (!ATTACHMENT_ID.test(id)) return { ok: false, reason: 'refused' }
      const mediaType = asset.mediaType ?? 'application/octet-stream'
      if (mediaType.length > 128 || !MEDIA_TYPE.test(mediaType)) return { ok: false, reason: 'refused' }
      const previous = seen.get(id)
      if (previous === undefined) {
        if (files.length >= SHARE_MAX_ATTACHMENTS) return { ok: false, reason: 'too_large' }
        total += asset.file.bytes
        if (total > SHARE_MAX_ATTACHMENT_BYTES) return { ok: false, reason: 'too_large' }
        seen.set(id, mediaType)
        files.push({ ref: asset.file, mediaType })
      } else if (previous !== mediaType) return { ok: false, reason: 'refused' }
    }
  }
  return { ok: true, files }
}

async function readListedFile(
  ref: FileAttachmentRef,
  readFile: (ref: FileAttachmentRef) => Promise<Uint8Array>,
): Promise<Uint8Array> {
  try {
    return await readFile(ref)
  } catch (error) {
    if (error instanceof GatewayShareError) throw error
    // The reader can include a local path. The share error stays fixed.
    void error
    throw new GatewayShareError('refused')
  }
}

function chunkBytes(data: Uint8Array): Uint8Array[] {
  if (data.byteLength === 0) return [new Uint8Array()]
  const parts: Uint8Array[] = []
  for (let offset = 0; offset < data.byteLength; offset += SHARE_MAX_CHUNK_BYTES) {
    parts.push(data.subarray(offset, Math.min(data.byteLength, offset + SHARE_MAX_CHUNK_BYTES)))
  }
  return parts
}

async function postShare(
  input: { readonly target: GatewayShareTarget; readonly fetch: typeof fetch },
  body: unknown,
): Promise<readonly { readonly name: string; readonly ok: boolean; readonly reason?: ShareFailureReason }[]> {
  const text = JSON.stringify(body)
  if (!shareRequestFits(text)) throw new GatewayShareError('too_large')
  const response = await input.fetch(input.target.endpoint, {
    method: 'POST', redirect: 'error',
    headers: { authorization: `Bearer ${input.target.token}`, 'content-type': 'application/json' },
    body: text,
  })
  if (response.status === 413) {
    if (response.body !== null) await response.body.cancel()
    throw new GatewayShareError('too_large')
  }
  if (!response.ok) throw new GatewayShareError('refused')
  let payload: unknown
  try {
    payload = await response.json()
  } catch (error) {
    // A body that is not JSON is a refusal. Its text is not kept.
    void error
    throw new GatewayShareError('refused')
  }
  const parsed = shareReply.safeParse(payload)
  if (!parsed.success) throw new GatewayShareError('refused')
  return parsed.data.results.map((result) => {
    if (result.ok) return { name: result.name, ok: true as const }
    if (result.reason === undefined) return { name: result.name, ok: false as const }
    return { name: result.name, ok: false as const, reason: normalizeShareReason(result.reason) }
  })
}

function applyOutcomes(
  outcomes: Map<string, { ok: boolean; reason?: ShareFailureReason }>,
  results: readonly { readonly name: string; readonly ok: boolean; readonly reason?: ShareFailureReason }[],
): void {
  for (const [name, outcome] of outcomes) {
    if (!outcome.ok) continue
    const next = results.find(item => item.name === name)
    if (next === undefined || !next.ok) {
      const reason = next?.reason
      outcomes.set(name, reason === undefined ? { ok: false } : { ok: false, reason })
    }
  }
}

type ParsedDelivery =
  | { kind: 'chunk'; chunk: ShareChunk }
  | { kind: 'report'; delivery: AcceptedShare }
  | { kind: 'invalid'; reason: 'rejected' | 'too_large' }

function invalidDelivery(reason: 'rejected' | 'too_large' = 'rejected'): ParsedDelivery {
  return { kind: 'invalid', reason }
}

function parseInbound(text: string, recipient: string): ParsedDelivery {
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch (error) {
    // A body that is not JSON is not a delivery.
    void error
    return invalidDelivery()
  }
  if (!isLoginName(recipient)) return invalidDelivery()
  if (isRecord(parsed) && 'kind' in parsed) {
    if (parsed.kind === 'attachment-chunk') return parseChunk(parsed)
    if (parsed.kind === 'report') return parseReport(parsed, recipient)
    return invalidDelivery()
  }
  return parseLegacy(parsed, recipient)
}

function parseChunk(value: unknown): ParsedDelivery {
  const parsed = recipientChunk.safeParse(value)
  if (!parsed.success || !validFrom(parsed.data.from) || parsed.data.index >= parsed.data.total) return invalidDelivery()
  if (!ATTACHMENT_ID.test(parsed.data.attachmentId)) return invalidDelivery()
  const data = decodeChunk(parsed.data.dataB64)
  if (data === 'too_large') return invalidDelivery('too_large')
  if (data === undefined) return invalidDelivery()
  return {
    kind: 'chunk',
    chunk: {
      from: parsed.data.from, shareId: parsed.data.shareId, reportId: parsed.data.reportId,
      attachmentId: parsed.data.attachmentId, index: parsed.data.index, total: parsed.data.total, data,
    },
  }
}

function parseReport(value: unknown, recipient: string): ParsedDelivery {
  const parsed = recipientReport.safeParse(value)
  if (!parsed.success || !validFrom(parsed.data.from)) return invalidDelivery()
  const manifest = manifestVerdict(parsed.data.manifest)
  if (manifest !== 'ok') return invalidDelivery(manifest)
  const report = reportFromCarrier(parsed.data.report)
  if (report === undefined) return invalidDelivery()
  return {
    kind: 'report',
    delivery: {
      shareId: parsed.data.shareId, from: parsed.data.from, report, recipient,
      manifest: parsed.data.manifest,
    },
  }
}

function parseLegacy(value: unknown, recipient: string): ParsedDelivery {
  const parsed = legacyReport.safeParse(value)
  if (!parsed.success || !validFrom(parsed.data.from)) return invalidDelivery()
  const report = reportFromCarrier(parsed.data.report)
  if (report === undefined) return invalidDelivery()
  return { kind: 'report', delivery: { shareId: '', from: parsed.data.from, report, recipient, manifest: [] } }
}

function reportFromCarrier(carrier: { id: string; title: string; payload: unknown }): ComplianceReport | undefined {
  const report = complianceReportSchema.safeParse(carrier.payload)
  if (!report.success || report.data.id !== carrier.id) return undefined
  return report.data
}

function validFrom(from: { name: string; displayName: string }): boolean {
  return isLoginName(from.name) && from.displayName.length <= 128
}

function manifestVerdict(items: readonly ShareManifestItem[]): 'ok' | 'rejected' | 'too_large' {
  const seen = new Set<string>()
  let total = 0
  for (const item of items) {
    if (!ATTACHMENT_ID.test(item.attachmentId) || !SHA256_HEX.test(item.sha256)) return 'rejected'
    if (item.mediaType.length > 128 || !MEDIA_TYPE.test(item.mediaType)) return 'rejected'
    if (seen.has(item.attachmentId)) return 'rejected'
    seen.add(item.attachmentId)
    total += item.bytes
    if (total > SHARE_MAX_ATTACHMENT_BYTES) return 'too_large'
  }
  return 'ok'
}

function decodeChunk(dataB64: string): Uint8Array | 'too_large' | undefined {
  if (dataB64.length > Math.ceil(SHARE_MAX_CHUNK_BYTES / 3) * 4) return 'too_large'
  if (!CHUNK_B64.test(dataB64)) return undefined
  const data = Buffer.from(dataB64, 'base64')
  if (data.byteLength > SHARE_MAX_CHUNK_BYTES || data.toString('base64') !== dataB64) return undefined
  return data
}

interface RequiredFiles {
  readonly ids: readonly string[]
  readonly names: ReadonlyMap<string, string>
  readonly media: ReadonlyMap<string, string>
}

function referencedFiles(report: ComplianceReport): RequiredFiles | undefined {
  const ids: string[] = []
  const names = new Map<string, string>()
  const media = new Map<string, string>()
  for (const product of report.products) {
    for (const asset of product.assets) {
      if (asset.file === undefined) continue
      const id = String(asset.file.attachmentId)
      if (!ATTACHMENT_ID.test(id)) return undefined
      const mediaType = asset.mediaType ?? 'application/octet-stream'
      const previous = media.get(id)
      if (previous === undefined) {
        ids.push(id)
        names.set(id, asset.file.name)
        media.set(id, mediaType)
      } else if (previous !== mediaType) return undefined
    }
  }
  return { ids, names, media }
}

function manifestMatches(required: RequiredFiles, manifest: readonly ShareManifestItem[]): boolean {
  if (manifest.length !== required.ids.length) return false
  const declared = new Set<string>()
  let total = 0
  for (const item of manifest) {
    if (required.media.get(item.attachmentId) !== item.mediaType) return false
    declared.add(item.attachmentId)
    total += item.bytes
  }
  if (total > SHARE_MAX_ATTACHMENT_BYTES) return false
  return required.ids.every(id => declared.has(id))
}

function remapReport(report: ComplianceReport, saved: ReadonlyMap<string, FileAttachmentRef>): ComplianceReport {
  return {
    ...report,
    products: report.products.map(product => ({
      ...product,
      assets: product.assets.map((asset) => {
        if (asset.file === undefined) return asset
        const local = saved.get(String(asset.file.attachmentId))
        /* v8 ignore next -- every referenced file was saved before the report is published */
        if (local === undefined) return asset
        return { ...asset, file: local }
      }),
    })),
  }
}

function reservedBytes(ledger: Ledger, chunk: ShareChunk): number {
  let sum = chunk.total * SHARE_MAX_CHUNK_BYTES
  for (const [id, item] of Object.entries(ledger.attachments)) {
    if (id !== chunk.attachmentId) sum += item.total * SHARE_MAX_CHUNK_BYTES
  }
  return sum
}

function isLedger(value: unknown): value is Ledger {
  if (typeof value !== 'object' || value === null || !('savedAt' in value) || !('attachments' in value)) return false
  const { savedAt, attachments } = value
  if (typeof savedAt !== 'number' || !Number.isSafeInteger(savedAt)) return false
  if (typeof attachments !== 'object' || attachments === null) return false
  const entries: unknown[] = Object.values(attachments)
  return entries.every((entry) => {
    if (typeof entry !== 'object' || entry === null || !('total' in entry) || !('bytes' in entry)) return false
    return typeof entry.total === 'number' && typeof entry.bytes === 'number'
  })
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

function stageHash(value: string): string {
  return createHash('sha256').update(value).digest('hex')
}

async function readOptional(path: string): Promise<Buffer | undefined> {
  try {
    return await readFile(path)
  } catch (error) {
    // Absence and a raced delete are the same for a chunk that is not complete yet.
    void error
    return undefined
  }
}

async function readBody(req: IncomingMessage, maxBytes: number): Promise<string | null> {
  const chunks: Buffer[] = []
  let size = 0
  const stream: AsyncIterable<Buffer | string> = req
  for await (const chunk of stream) {
    const buffer = Buffer.from(chunk)
    size += buffer.byteLength
    if (size > maxBytes) {
      req.resume()
      return null
    }
    chunks.push(buffer)
  }
  return Buffer.concat(chunks, size).toString('utf8')
}

function sendCommit(res: ServerResponse, outcome: ShareCommitResult, log: (message: string) => void): void {
  switch (outcome) {
    case 'stored':
      sendJson(res, 200, { ok: true })
      return
    case 'duplicate':
      sendJson(res, 200, { ok: true, duplicate: true })
      return
    case 'conflict':
      sendRefusal(res, 409, 'conflict', 'rejected')
      return
    case 'incomplete':
      sendRefusal(res, 400, 'invalid delivery', 'incomplete')
      return
    case 'aborted':
      refuseDelivery(res, log)
      return
    /* v8 ignore next -- sendCommit lists every outcome */
    default: return assertNever(outcome)
  }
}

function refuseUnavailable(req: IncomingMessage, res: ServerResponse): void {
  req.resume()
  sendJson(res, 503, { error: 'recipient_unavailable', reason: 'recipient_unavailable' })
}

/** Non-enumerable property storage-json sets on a failed filesystem call. */
const FS_STEP = 'dshFsStep'

const FS_STEPS: ReadonlySet<string> = new Set(['mkdir', 'open', 'write', 'fsync', 'rename', 'cleanup', 'other'])

/**
 * One diagnostic line for a failed delivery.
 * The step is `other` when the error has no known stamp. `code` and `syscall`
 * are included only as short tokens, and `errno` only as an integer.
 * The message, stack, path, body, and token are omitted.
 * @param error - The rejection from accept or chunk handling, if there is one.
 * @returns The log line.
 */
function shareFailureLog(error: unknown): string {
  const record = typeof error === 'object' && error !== null ? error : undefined
  const parts = [`share delivery failed step=${readStep(record)}`]
  const code = readToken(record, 'code', /^[A-Z][A-Z0-9_]*$/u)
  const errno = readErrno(record)
  const syscall = readToken(record, 'syscall', /^[a-z][a-z0-9_]*$/u)
  if (code !== undefined) parts.push(`code=${code}`)
  if (errno !== undefined) parts.push(`errno=${errno}`)
  if (syscall !== undefined) parts.push(`syscall=${syscall}`)
  return parts.join(' ')
}

/**
 * Read a stamped filesystem step, or `other`.
 * @param record - The error object, when the rejection is an object.
 * @returns The step name.
 */
function readStep(record: object | undefined): string {
  if (record === undefined || !(FS_STEP in record)) return 'other'
  const step: unknown = Reflect.get(record, FS_STEP)
  return typeof step === 'string' && FS_STEPS.has(step) ? step : 'other'
}

/**
 * Read one short filesystem token.
 * @param record - The error object, when the rejection is an object.
 * @param key - `code` or `syscall`.
 * @param pattern - The accepted token spelling.
 * @returns The token, or `undefined` when the field is missing or unsafe.
 */
function readToken(
  record: object | undefined,
  key: 'code' | 'syscall',
  pattern: RegExp,
): string | undefined {
  if (record === undefined || !(key in record)) return undefined
  const value: unknown = Reflect.get(record, key)
  return typeof value === 'string' && value.length <= 16 && pattern.test(value) ? value : undefined
}

/**
 * Read `errno` when it is an integer.
 * @param record - The error object, when the rejection is an object.
 * @returns The decimal errno, or `undefined`.
 */
function readErrno(record: object | undefined): string | undefined {
  if (record === undefined || !('errno' in record)) return undefined
  const value: unknown = Reflect.get(record, 'errno')
  return typeof value === 'number' && Number.isSafeInteger(value) ? String(value) : undefined
}

function refuseDelivery(res: ServerResponse, log: (message: string) => void, error?: unknown): void {
  log(shareFailureLog(error))
  sendRefusal(res, 500, 'delivery failed', 'internal')
}

function sendRefusal(
  res: ServerResponse,
  status: number,
  error: 'invalid delivery' | 'conflict' | 'delivery failed',
  reason: 'incomplete' | 'too_large' | 'internal' | 'rejected',
): void {
  sendJson(res, status, { error, reason })
}

function sendJson(res: ServerResponse, status: number, payload: unknown, close = false): void {
  const body = Buffer.from(JSON.stringify(payload), 'utf8')
  const headers: OutgoingHttpHeaders = {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'content-length': String(body.byteLength),
  }
  if (close) headers.connection = 'close'
  res.writeHead(status, headers)
  res.end(body)
}

/* v8 ignore start -- sendCommit lists every outcome before this fallback */
function assertNever(value: never): never {
  throw /* plain-error: module throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error(`Unexpected share delivery outcome: ${String(value)}`)
}
/* v8 ignore stop */
