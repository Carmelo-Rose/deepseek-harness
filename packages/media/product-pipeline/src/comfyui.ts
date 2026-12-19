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
import { z } from 'zod'
import { ProductPipelineStateFailure } from './job-state-error.ts'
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

const comfyResultSchema = z.object({
  promptId: z.string().min(1),
  outputs: z.array(z.object({ nodeId: z.string(), filename: z.string(), subfolder: z.string(), type: z.string() })),
  nodeOutputs: z.record(z.string(), z.record(z.string(), z.unknown())),
})

/** Durable Comfy submission and collection state, owned by one product job. */
export const comfyCheckpointSchema = z.object({
  state: z.enum(['submitting', 'accepted', 'completed', 'unknown', 'failed']),
  deadline: z.number().int().positive(),
  promptId: z.string().min(1).optional(),
  result: comfyResultSchema.optional(),
  reason: z.string().optional(),
}).strict().superRefine((value, context) => {
  if ((value.state === 'accepted' || value.state === 'completed') && value.promptId === undefined) {
    context.addIssue({ code: 'custom', message: 'accepted Comfy checkpoint requires promptId' })
  }
  if (value.state === 'completed' && value.result === undefined) {
    context.addIssue({ code: 'custom', message: 'completed Comfy checkpoint requires result' })
  }
})

/** Stable-key state saved before submission, polling and downstream output handling. */
export type ComfyCheckpoint = z.infer<typeof comfyCheckpointSchema>

/** Product-owned persistence; writes must commit before resolving. */
export interface ComfyCheckpointStore {
  /** @param key - workflow kind and original hash. @returns the previous execution state. */
  read(key: string): Promise<ComfyCheckpoint | undefined>
  /** @param key - stable execution identity. @param checkpoint - replacement state. @returns after durable commit. */
  save(key: string, checkpoint: ComfyCheckpoint): Promise<void>
}

/** Expected Comfy failure; accepted/unknown submissions must not be retried as new workflows. */
export class ComfyWorkflowFailure extends /* plain-error: package-local error class; no coded public contract. */ Error {
  /**
   * @param code - machine-readable failure.
   * @param message - affected operation and safe next action.
   * @param retryable - whether a new submit is known safe.
   */
  constructor(
    readonly code: 'submission-outcome-unknown' | 'accepted-outcome-unknown' | 'workflow-failed' | 'workflow-rejected' | 'deadline-exceeded' | 'checkpoint-failed',
    message: string,
    readonly retryable = false,
  ) {
    super(message)
    this.name = 'ComfyWorkflowFailure'
  }
}

/** Resolved ComfyUI HTTP client. Missing `comfyUrl` fails here, not at plugin load. */
export interface ComfyClient {
  readonly baseUrl: string
  readonly timeoutMs: number
  readonly pollIntervalMs: number
  readonly deadline?: number
  readonly checkpoint?: ComfyCheckpointStore
}

/** Caller-supplied ComfyUI HTTP settings before URL stripping. */
export interface ComfyClientRequest {
  readonly comfyUrl: string | undefined
  readonly timeoutMs: number
  readonly pollIntervalMs?: number
  readonly deadline?: number
  readonly checkpoint?: ComfyCheckpointStore
}

/**
 * Strip a trailing slash and reject an empty ComfyUI base URL.
 * @param request - Config-derived URL, per-job budget, and optional poll interval.
 * @returns a client ready for upload/submit/poll/download.
 */
export function resolveComfyClient(request: ComfyClientRequest): ComfyClient {
  if (request.comfyUrl === undefined || request.comfyUrl.length === 0) {
    throw /* plain-error: resolveComfyClient throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-pipeline: comfyUrl is not configured')
  }
  return {
    baseUrl: request.comfyUrl.replace(/\/+$/u, ''),
    timeoutMs: request.timeoutMs,
    pollIntervalMs: request.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS,
    ...(request.deadline === undefined ? {} : { deadline: request.deadline }),
    ...(request.checkpoint === undefined ? {} : { checkpoint: request.checkpoint }),
  }
}

function boundedComfySignal(client: ComfyClient, signal: AbortSignal, deadline = client.deadline): AbortSignal {
  signal.throwIfAborted()
  const remaining = deadline === undefined ? client.timeoutMs : Math.min(client.timeoutMs, deadline - Date.now())
  if (remaining <= 0) throw new ComfyWorkflowFailure('deadline-exceeded', 'product-pipeline: ComfyUI job timed out')
  return AbortSignal.any([signal, AbortSignal.timeout(Math.ceil(remaining))])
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
    throw /* plain-error: loadComfyWorkflow throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-pipeline: workflowsDir is not configured')
  }
  if (kind.trim().length === 0 || isUnsafeWorkflowKind(kind.trim())) {
    throw /* plain-error: loadComfyWorkflow throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-pipeline: workflow kind must be a single non-empty path segment')
  }
  const filePath = path.join(workflowsDir, `${kind.trim()}.json`)
  let raw: string
  try {
    raw = await readFile(filePath, 'utf8')
  } catch {
    throw /* plain-error: loadComfyWorkflow throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error(`product-pipeline: ComfyUI workflow ${kind} is missing at ${filePath}`)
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
  if (leftover) throw /* plain-error: module throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error(`product-pipeline: workflow placeholder {{${leftover[1]}}} has no value`)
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
    const response = await fetch(`${client.baseUrl}/upload/image`, { method: 'POST', body: form, signal: boundedComfySignal(client, signal) })
    const data = await response.json().catch(() => null) as { name?: string; subfolder?: string } | null
    if (!response.ok || data?.name === undefined) {
      throw /* plain-error: module throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error(`product-pipeline: ComfyUI input upload failed: HTTP ${response.status}`)
    }
    return data.subfolder ? `${data.subfolder}/${data.name}` : data.name
  })
}

/**
 * Persist a stable submission, then collect its original prompt within the original deadline.
 * Known prompt IDs resume without another submit. A saved intent without an ID requires
 * operator verification. Process suspension preserves accepted prompts; cancellation stops them.
 * @param client - resolved ComfyUI HTTP client.
 * @param workflow - API-format prompt graph after placeholder substitution.
 * @param signal - caller cancellation forwarded to fetch and the poll wait.
 * @param stableKey - optional product-owned workflow identity for durable execution.
 * @returns prompt id, flattened output files, and raw node outputs.
 */
export async function runComfyWorkflow(
  client: ComfyClient,
  workflow: Record<string, unknown>,
  signal: AbortSignal,
  stableKey?: string,
): Promise<ComfyWorkflowResult> {
  const checkpointStore = stableKey === undefined ? undefined : client.checkpoint
  let saved: ComfyCheckpoint | undefined
  if (checkpointStore !== undefined && stableKey !== undefined) {
    try {
      saved = await checkpointStore.read(stableKey)
    } catch (error: unknown) {
      if (error instanceof ProductPipelineStateFailure) throw error
      throw new ProductPipelineStateFailure('ComfyUI checkpoint read for ' + stableKey, error)
    }
  }
  const previous = saved === undefined ? undefined : comfyCheckpointSchema.parse(saved)
  if (previous?.state === 'completed' && previous.result !== undefined) return previous.result
  if (previous?.state === 'unknown' || previous?.state === 'submitting') {
    throw new ComfyWorkflowFailure(previous.promptId === undefined ? 'submission-outcome-unknown' : 'accepted-outcome-unknown',
      previous.reason ?? 'product-pipeline: ComfyUI acceptance is unknown; verify the original prompt before a manual SKU retry')
  }
  if (previous?.state === 'failed') {
    throw new ComfyWorkflowFailure('workflow-failed', previous.reason ?? 'product-pipeline: previous ComfyUI workflow failed; retry the affected SKU explicitly')
  }
  const deadline = previous?.deadline ?? Math.min(Date.now() + client.timeoutMs, client.deadline ?? Number.POSITIVE_INFINITY)
  const save = async (checkpoint: ComfyCheckpoint): Promise<void> => {
    if (checkpointStore === undefined || stableKey === undefined) return
    try {
      await checkpointStore.save(stableKey, checkpoint)
    } catch (error: unknown) {
      if (error instanceof ProductPipelineStateFailure) throw error
      throw new ProductPipelineStateFailure('ComfyUI ' + checkpoint.state + ' checkpoint for '
        + stableKey + (checkpoint.promptId === undefined ? '' : ', prompt ' + checkpoint.promptId), error)
    }
  }
  let promptId = previous?.promptId
  if (promptId === undefined) {
    if (Date.now() >= deadline) throw new ComfyWorkflowFailure('deadline-exceeded', 'product-pipeline: ComfyUI job timed out')
    await save({ state: 'submitting', deadline })
    try {
      promptId = await timeStage('comfy.submit', {}, () => submitComfyWorkflow(client, workflow, boundedComfySignal(client, signal, deadline)))
    } catch (error: unknown) {
      if (signal.aborted) throw callerAbortError(signal)
      const reason = error instanceof Error ? error.message : String(error)
      await save({ state: error instanceof ComfyWorkflowFailure && error.code === 'workflow-rejected' ? 'failed' : 'unknown', deadline, reason })
      throw error
    }
    await save({ state: 'accepted', deadline, promptId })
  }
  const pollStarted = performance.now()
  let leftQueueAt: number | undefined
  let polls = 0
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
      await wait(Math.min(client.pollIntervalMs, Math.max(0, deadline - Date.now())), signal)
      polls += 1
      let result: Awaited<ReturnType<typeof pollComfyWorkflow>>
      try {
        result = await pollComfyWorkflow(client, promptId, boundedComfySignal(client, signal, deadline))
        if (checkpointStore !== undefined && result.status === 'queued') {
          const queued = await locateComfyPrompt(client, promptId, boundedComfySignal(client, signal, deadline))
          if (queued === 'missing') {
            result = await pollComfyWorkflow(client, promptId, boundedComfySignal(client, signal, deadline))
            if (result.status === 'queued') {
              const reason = 'product-pipeline: ComfyUI accepted prompt is absent from queue and history; its output is unknown; verify it before a manual retry'
              await save({ state: 'unknown', deadline, promptId, reason })
              throw new ComfyWorkflowFailure('accepted-outcome-unknown', reason)
            }
          }
        }
      } catch (error: unknown) {
        signal.throwIfAborted()
        if (error instanceof ProductPipelineStateFailure) throw error
        if (error instanceof ComfyWorkflowFailure) throw error
        // Transport recovery queries only this accepted ID, within its original budget.
        continue
      }
      if (result.status === 'queued') {
        // Still absent from history.
      } else if (result.status === 'running') {
        leftQueueAt ??= performance.now()
      } else if (result.status === 'failed') {
        const reason = 'product-pipeline: ComfyUI workflow failed'
        await save({ state: 'failed', deadline, promptId, reason })
        throw new ComfyWorkflowFailure('workflow-failed', reason)
      } else {
        leftQueueAt ??= performance.now()
        const completed = { promptId, outputs: result.outputs, nodeOutputs: result.nodeOutputs }
        await save({ state: 'completed', deadline, promptId, result: completed })
        emitPoll(true)
        return completed
      }
    }
    throw new ComfyWorkflowFailure('deadline-exceeded', 'product-pipeline: ComfyUI job timed out')
  } catch (error: unknown) {
    emitPoll(false, error instanceof Error ? error.message : String(error))
    const suspended = signal.aborted && signal.reason instanceof Error && signal.reason.name === 'ProductPipelineSuspended'
    if (!suspended && !(error instanceof ProductPipelineStateFailure)
      && !(error instanceof ComfyWorkflowFailure && error.code === 'accepted-outcome-unknown')) {
      await cancelComfyPrompt(client, promptId)
    }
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
  const sendCancel = async (): Promise<void> => {
    await post('/queue', { delete: [promptId] })
    const response = await fetch(`${client.baseUrl}/queue`, { signal: AbortSignal.timeout(CANCEL_REQUEST_TIMEOUT_MS) })
    if (!response.ok) return
    const queue = await response.json().catch(() => null) as { queue_running?: unknown[] } | null
    const running = (queue?.queue_running ?? []).some(entry => Array.isArray(entry) && entry[1] === promptId)
    if (running) await post('/interrupt', { prompt_id: promptId })
  }
  try {
    await sendCancel()
  } catch (_cancelFailed) {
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
    const response = await fetch(`${client.baseUrl}/view?${query}`, { signal: boundedComfySignal(client, signal) })
    if (!response.ok) throw /* plain-error: submitComfyWorkflow throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error(`product-pipeline: ComfyUI output download failed: HTTP ${response.status}`)
    return Buffer.from(await response.arrayBuffer())
  })
}

async function submitComfyWorkflow(
  client: ComfyClient,
  workflow: Record<string, unknown>,
  signal: AbortSignal,
): Promise<string> {
  let response: Response
  try {
    response = await fetch(`${client.baseUrl}/prompt`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ prompt: workflow, client_id: `dsh-product-pipeline-${randomUUID()}` }),
      signal,
    })
  } catch (error: unknown) {
    throw new ComfyWorkflowFailure('submission-outcome-unknown', 'product-pipeline: ComfyUI submission response was lost; acceptance is unknown: ' + (error instanceof Error ? error.message : String(error)))
  }
  const submitted = await response.json().catch(() => null) as
    | { prompt_id?: string; error?: { message?: string } }
    | null
  if (!response.ok) {
    const detail = submitted?.error?.message ?? `HTTP ${response.status}`
    throw new ComfyWorkflowFailure(response.status >= 500 ? 'submission-outcome-unknown' : 'workflow-rejected',
      `product-pipeline: ComfyUI rejected the workflow: ${detail}`)
  }
  if (submitted?.prompt_id === undefined) throw new ComfyWorkflowFailure('submission-outcome-unknown', 'product-pipeline: ComfyUI returned no prompt ID; acceptance is unknown')
  return submitted.prompt_id
}

async function locateComfyPrompt(client: ComfyClient, promptId: string, signal: AbortSignal): Promise<'present' | 'missing'> {
  const response = await fetch(`${client.baseUrl}/queue`, { signal })
  if (!response.ok) {
    const message = 'product-pipeline: ComfyUI queue query failed: HTTP ' + String(response.status)
    if (response.status >= 400 && response.status < 500) throw new ComfyWorkflowFailure('workflow-rejected', message)
    throw /* plain-error: local failure; no coded HarnessError contract. */ new Error(message)
  }
  const parsed = z.object({ queue_running: z.array(z.unknown()), queue_pending: z.array(z.unknown()) }).safeParse(await response.json())
  if (!parsed.success) throw /* plain-error: pollComfyWorkflow throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-pipeline: ComfyUI queue response is unreadable')
  return [...parsed.data.queue_running, ...parsed.data.queue_pending]
    .some(entry => Array.isArray(entry) && entry[1] === promptId) ? 'present' : 'missing'
}

async function pollComfyWorkflow(client: ComfyClient, promptId: string, signal: AbortSignal): Promise<
  | { status: 'queued' }
  | { status: 'running' }
  | { status: 'failed' }
  | { status: 'succeeded'; outputs: ComfyOutputFile[]; nodeOutputs: ComfyNodeOutputs }
> {
  const response = await fetch(`${client.baseUrl}/history/${encodeURIComponent(promptId)}`, { signal })
  if (!response.ok) {
    const message = `product-pipeline: ComfyUI history query failed: HTTP ${response.status}`
    if (response.status >= 400 && response.status < 500) throw new ComfyWorkflowFailure('workflow-rejected', message)
    throw /* plain-error: local failure; no coded HarnessError contract. */ new Error(message)
  }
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
  if (outputs.length === 0) throw new ComfyWorkflowFailure('workflow-failed', 'product-pipeline: ComfyUI job completed with no output files')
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

/** Workflow file stem for the logo-crop LaMa graph. */
export const LOGO_INPAINT_WORKFLOW_KIND = 'logo-inpaint'

/**
 * API-format graph for one logo crop.
 * InpaintCrop grows the mask by 3× (`context_expand_factor` 3 adds twice the
 * mask size, half on each side). LaMaInpaint fills that crop with `big-lama.pt`.
 * InpaintStitch writes the crop back with blend 0 so unmasked pixels stay put.
 * The caller still copies only the original box onto the source raster.
 *
 * Requires `LoadLaMaModel(model_name)` and `LaMaInpaint(image, mask, lama_model)`.
 * @returns the workflow template. `{{INPUT_IMAGE}}` and `{{MASK_IMAGE}}` are filled by {@link loadComfyWorkflow}.
 */
export function logoInpaintWorkflowTemplate(): Record<string, unknown> {
  return {
    '1': { class_type: 'LoadImage', inputs: { image: '{{INPUT_IMAGE}}' } },
    '2': { class_type: 'LoadImage', inputs: { image: '{{MASK_IMAGE}}' } },
    '3': { class_type: 'ImageToMask', inputs: { image: ['2', 0], channel: 'red' } },
    '4': {
      class_type: 'InpaintCrop',
      inputs: {
        image: ['1', 0],
        mask: ['3', 0],
        context_expand_pixels: 0,
        context_expand_factor: 3,
        fill_mask_holes: false,
        blur_mask_pixels: 0,
        invert_mask: false,
        blend_pixels: 0,
        rescale_algorithm: 'bicubic',
        mode: 'free size',
        force_width: 512,
        force_height: 512,
        rescale_factor: 1,
        min_width: 64,
        min_height: 64,
        max_width: 2048,
        max_height: 2048,
        padding: 8,
      },
    },
    '5': {
      class_type: 'LaMaInpaint',
      inputs: { image: ['4', 1], mask: ['4', 2], lama_model: ['8', 0] },
    },
    '8': { class_type: 'LoadLaMaModel', inputs: { model_name: 'big-lama.pt' } },
    '6': {
      class_type: 'InpaintStitch',
      inputs: { stitch: ['4', 0], inpainted_image: ['5', 0], rescale_algorithm: 'bicubic' },
    },
    '7': { class_type: 'SaveImage', inputs: { images: ['6', 0], filename_prefix: 'logo-inpaint' } },
  }
}

/**
 * Upload one crop and its red mask, run {@link LOGO_INPAINT_WORKFLOW_KIND}, and return the stitched bytes.
 * @param client - resolved ComfyUI HTTP client.
 * @param workflowsDir - directory containing `logo-inpaint.json`.
 * @param image - PNG bytes of the crop.
 * @param mask - PNG bytes whose red channel marks the box.
 * @param signal - caller cancellation.
 * @returns the saved image bytes. The caller checks the size before pasting.
 */
export async function runLogoInpaint(
  client: ComfyClient,
  workflowsDir: string,
  image: Uint8Array,
  mask: Uint8Array,
  signal: AbortSignal,
): Promise<Buffer> {
  const stamp = randomUUID()
  const imageName = await uploadComfyInput(client, image, `logo-crop-${stamp}.png`, 'image/png', signal)
  const maskName = await uploadComfyInput(client, mask, `logo-mask-${stamp}.png`, 'image/png', signal)
  const workflow = await loadComfyWorkflow(workflowsDir, LOGO_INPAINT_WORKFLOW_KIND, {
    INPUT_IMAGE: imageName,
    MASK_IMAGE: maskName,
  })
  const result = await runComfyWorkflow(client, workflow, signal)
  const file = result.outputs[0]
  /* v8 ignore next -- a succeeded Comfy workflow always includes a saved image */
  if (file === undefined) throw /* plain-error: module throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-pipeline: logo inpaint returned no image')
  return await downloadComfyOutput(client, file, signal)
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
