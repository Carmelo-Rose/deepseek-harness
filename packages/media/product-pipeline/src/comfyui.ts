/**
 * ComfyUI HTTP client: fill `{{TOKEN}}` workflow templates, upload inputs,
 * submit/poll a prompt, and download output bytes. URLs and the workflow
 * directory come from Config; the client never reads `process.cwd()`.
 * @module @deepseek-ai/dsh-product-pipeline/comfyui
 */

import { Buffer } from 'node:buffer'
import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { callerAbortError, wait } from './abort.ts'
import { emitPipelineTiming, timeStage } from './timing.ts'

/** Default interval between ComfyUI history polls, matching Workbench. */
const DEFAULT_POLL_INTERVAL_MS = 2_000
/** Budget for each best-effort cancellation request to ComfyUI. */
const CANCEL_REQUEST_TIMEOUT_MS = 10_000

/** One saved file listed in a completed ComfyUI history entry. */
export interface ComfyOutputFile {
  readonly nodeId: string
  readonly filename: string
  readonly subfolder: string
  readonly type: string
}

/** Per-node output map from a completed ComfyUI history entry. */
export type ComfyNodeOutputs = Record<string, Record<string, unknown>>

/** Completed ComfyUI prompt with flattened output files. */
export interface ComfyWorkflowResult {
  readonly promptId: string
  readonly outputs: readonly ComfyOutputFile[]
  readonly nodeOutputs: ComfyNodeOutputs
}

/** Resolved ComfyUI HTTP client. Missing `comfyUrl` fails here, not at plugin load. */
export interface ComfyClient {
  readonly baseUrl: string
  readonly timeoutMs: number
  readonly pollIntervalMs: number
}

/** Caller-supplied ComfyUI HTTP settings before URL stripping. */
export interface ComfyClientRequest {
  readonly comfyUrl: string | undefined
  readonly timeoutMs: number
  readonly pollIntervalMs?: number
}

/**
 * Strip a trailing slash and reject an empty ComfyUI base URL.
 * @param request - Config-derived URL, per-job budget, and optional poll interval.
 * @returns a client ready for upload/submit/poll/download.
 */
export function resolveComfyClient(request: ComfyClientRequest): ComfyClient {
  if (request.comfyUrl === undefined || request.comfyUrl.length === 0) {
    throw new Error('product-pipeline: comfyUrl is not configured')
  }
  return {
    baseUrl: request.comfyUrl.replace(/\/+$/u, ''),
    timeoutMs: request.timeoutMs,
    pollIntervalMs: request.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS,
  }
}

/** True when `kind` cannot be joined under `workflowsDir` as a single segment. */
function isUnsafeWorkflowKind(kind: string): boolean {
  return kind.includes('/') || kind.includes('\\') || kind === '.' || kind === '..' || kind.includes('..')
}

/**
 * Read `workflowsDir/<kind>.json` and replace `"{{TOKEN}}"` / `{{TOKEN}}` with JSON values.
 * @param workflowsDir - directory of API-format workflow JSON files; required.
 * @param kind - workflow file stem; must be a single path segment.
 * @param values - placeholder name to JSON-serializable value.
 * @returns the parsed workflow object after substitution.
 */
export async function loadComfyWorkflow(
  workflowsDir: string | undefined,
  kind: string,
  values: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  if (workflowsDir === undefined || workflowsDir.length === 0) {
    throw new Error('product-pipeline: workflowsDir is not configured')
  }
  if (kind.trim().length === 0 || isUnsafeWorkflowKind(kind.trim())) {
    throw new Error('product-pipeline: workflow kind must be a single non-empty path segment')
  }
  const filePath = path.join(workflowsDir, `${kind.trim()}.json`)
  let raw: string
  try {
    raw = await readFile(filePath, 'utf8')
  } catch {
    throw new Error(`product-pipeline: ComfyUI workflow ${kind} is missing at ${filePath}`)
  }
  const filled = raw.replace(
    /"\{\{([A-Z0-9_]+)\}\}"|\{\{([A-Z0-9_]+)\}\}/gu,
    (token, quotedName: string | undefined, bareName: string | undefined) => {
      const name = quotedName ?? bareName
      if (name === undefined) return token
      return name in values ? JSON.stringify(values[name]) : token
    },
  )
  const leftover = filled.match(/\{\{([A-Z0-9_]+)\}\}/u)
  if (leftover) throw new Error(`product-pipeline: workflow placeholder {{${leftover[1]}}} has no value`)
  return JSON.parse(filled) as Record<string, unknown>
}

/**
 * Upload an input image to ComfyUI and return the filename the workflow can reference.
 * @param client - resolved ComfyUI HTTP client.
 * @param bytes - file bytes; copied into a Blob for fetch.
 * @param filename - original filename sent with the multipart field.
 * @param mimeType - Blob type, or `application/octet-stream` when omitted.
 * @param signal - caller cancellation forwarded to fetch.
 * @returns `subfolder/name` when ComfyUI returns a subfolder, otherwise `name`.
 */
export async function uploadComfyInput(
  client: ComfyClient,
  bytes: Uint8Array,
  filename: string,
  mimeType: string | undefined,
  signal: AbortSignal,
): Promise<string> {
  return await timeStage('comfy.upload', { detail: filename }, async () => {
    const form = new FormData()
    form.append('image', new Blob([new Uint8Array(bytes)], { type: mimeType ?? 'application/octet-stream' }), filename)
    form.append('overwrite', 'true')
    const response = await fetch(`${client.baseUrl}/upload/image`, { method: 'POST', body: form, signal })
    const data = await response.json().catch(() => null) as { name?: string; subfolder?: string } | null
    if (!response.ok || data?.name === undefined) {
      throw new Error(`product-pipeline: ComfyUI input upload failed: HTTP ${response.status}`)
    }
    return data.subfolder ? `${data.subfolder}/${data.name}` : data.name
  })
}

/**
 * Submit a filled workflow and poll history until outputs exist or the per-job budget expires.
 * @param client - resolved ComfyUI HTTP client.
 * @param workflow - API-format prompt graph after placeholder substitution.
 * @param signal - caller cancellation forwarded to fetch and the poll wait.
 * @returns prompt id, flattened output files, and raw node outputs.
 */
export async function runComfyWorkflow(
  client: ComfyClient,
  workflow: Record<string, unknown>,
  signal: AbortSignal,
): Promise<ComfyWorkflowResult> {
  const promptId = await timeStage('comfy.submit', {}, () => submitComfyWorkflow(client, workflow, signal))
  const pollStarted = performance.now()
  let leftQueueAt: number | undefined
  let polls = 0
  const deadline = Date.now() + client.timeoutMs
  const emitPoll = (ok: boolean, error?: string): void => {
    const pollMs = performance.now() - pollStarted
    emitPipelineTiming('comfy.poll', pollMs, ok, {
      promptId,
      polls,
      queueMs: Math.max(0, Math.round((leftQueueAt ?? performance.now()) - pollStarted)),
      runMs: leftQueueAt === undefined ? 0 : Math.max(0, Math.round(performance.now() - leftQueueAt)),
      ...error === undefined ? {} : { error },
    })
  }
  try {
    while (Date.now() < deadline) {
      if (signal.aborted) throw callerAbortError(signal)
      await wait(client.pollIntervalMs, signal)
      polls += 1
      const result = await pollComfyWorkflow(client, promptId, signal)
      if (result.status === 'queued') {
        // Still absent from history.
      } else if (result.status === 'running') {
        leftQueueAt ??= performance.now()
      } else if (result.status === 'failed') {
        throw new Error('product-pipeline: ComfyUI workflow failed')
      } else {
        leftQueueAt ??= performance.now()
        emitPoll(true)
        return { promptId, outputs: result.outputs, nodeOutputs: result.nodeOutputs }
      }
    }
    throw new Error('product-pipeline: ComfyUI job timed out')
  } catch (error: unknown) {
    emitPoll(false, error instanceof Error ? error.message : String(error))
    // Abandoning the wait does not stop ComfyUI: without this the prompt keeps
    // the GPU after the exclusive lock is released, and a retry stacks on it.
    await cancelComfyPrompt(client, promptId)
    throw error
  }
}

/**
 * Best-effort removal of one abandoned prompt: drop it from the pending queue,
 * and interrupt it only when it is the prompt ComfyUI is executing, so another
 * caller's running prompt is never interrupted. Never throws.
 * @param client - resolved ComfyUI HTTP client.
 * @param promptId - prompt this caller submitted and no longer waits for.
 */
export async function cancelComfyPrompt(client: ComfyClient, promptId: string): Promise<void> {
  const post = (path: string, body: unknown): Promise<Response> => fetch(`${client.baseUrl}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(CANCEL_REQUEST_TIMEOUT_MS),
  })
  try {
    await post('/queue', { delete: [promptId] })
    const response = await fetch(`${client.baseUrl}/queue`, { signal: AbortSignal.timeout(CANCEL_REQUEST_TIMEOUT_MS) })
    if (!response.ok) return
    const queue = await response.json().catch(() => null) as { queue_running?: unknown[] } | null
    const running = (queue?.queue_running ?? []).some(entry => Array.isArray(entry) && entry[1] === promptId)
    if (running) await post('/interrupt', { prompt_id: promptId })
  } catch {
    // The prompt may already be gone or ComfyUI unreachable; the caller's own
    // failure is what it reports.
  }
}

/**
 * Download one ComfyUI output file.
 * @param client - resolved ComfyUI HTTP client.
 * @param file - filename/subfolder/type from a succeeded history entry.
 * @param signal - caller cancellation forwarded to fetch.
 * @returns the file bytes.
 */
export async function downloadComfyOutput(
  client: ComfyClient,
  file: ComfyOutputFile,
  signal: AbortSignal,
): Promise<Buffer> {
  return await timeStage('comfy.download', { detail: file.filename }, async () => {
    const query = new URLSearchParams({ filename: file.filename, subfolder: file.subfolder, type: file.type })
    const response = await fetch(`${client.baseUrl}/view?${query}`, { signal })
    if (!response.ok) throw new Error(`product-pipeline: ComfyUI output download failed: HTTP ${response.status}`)
    return Buffer.from(await response.arrayBuffer())
  })
}

async function submitComfyWorkflow(
  client: ComfyClient,
  workflow: Record<string, unknown>,
  signal: AbortSignal,
): Promise<string> {
  const response = await fetch(`${client.baseUrl}/prompt`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ prompt: workflow, client_id: `dsh-product-pipeline-${randomUUID()}` }),
    signal,
  })
  const submitted = await response.json().catch(() => null) as
    | { prompt_id?: string; error?: { message?: string } }
    | null
  if (!response.ok || submitted?.prompt_id === undefined) {
    const detail = submitted?.error?.message ?? `HTTP ${response.status}`
    throw new Error(`product-pipeline: ComfyUI rejected the workflow: ${detail}`)
  }
  return submitted.prompt_id
}

async function pollComfyWorkflow(client: ComfyClient, promptId: string, signal: AbortSignal): Promise<
  | { status: 'queued' }
  | { status: 'running' }
  | { status: 'failed' }
  | { status: 'succeeded'; outputs: ComfyOutputFile[]; nodeOutputs: ComfyNodeOutputs }
> {
  const response = await fetch(`${client.baseUrl}/history/${encodeURIComponent(promptId)}`, { signal })
  if (!response.ok) throw new Error(`product-pipeline: ComfyUI history query failed: HTTP ${response.status}`)
  const history = await response.json().catch(() => null) as Record<string, {
    status?: { completed?: boolean; status_str?: string }
    outputs?: Record<string, Record<string, unknown>>
  }> | null
  const entry = history?.[promptId]
  if (entry === undefined) return { status: 'queued' }
  if (entry.status?.status_str === 'error') return { status: 'failed' }
  if (entry.status?.completed !== true) return { status: 'running' }
  const nodeOutputs = entry.outputs ?? {}
  const outputs = collectOutputFiles(nodeOutputs)
  if (outputs.length === 0) throw new Error('product-pipeline: ComfyUI job completed with no output files')
  return { status: 'succeeded', outputs, nodeOutputs }
}

function collectOutputFiles(outputs: Record<string, Record<string, unknown>>): ComfyOutputFile[] {
  const files: ComfyOutputFile[] = []
  for (const [nodeId, nodeOutput] of Object.entries(outputs)) {
    for (const value of Object.values(nodeOutput)) {
      if (!Array.isArray(value)) continue
      for (const item of value as unknown[]) {
        const file = asSavedOutput(item)
        if (file === undefined) continue
        files.push({ nodeId, ...file })
      }
    }
  }
  return files
}

function asSavedOutput(item: unknown): Omit<ComfyOutputFile, 'nodeId'> | undefined {
  if (typeof item !== 'object' || item === null) return undefined
  if (!('filename' in item) || typeof item.filename !== 'string') return undefined
  return {
    filename: item.filename,
    subfolder: 'subfolder' in item && typeof item.subfolder === 'string' ? item.subfolder : '',
    type: 'type' in item && typeof item.type === 'string' ? item.type : 'output',
  }
}
