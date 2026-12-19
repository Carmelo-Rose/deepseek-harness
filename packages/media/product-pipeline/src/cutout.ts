/**
 * Toolbox `product_cutout` HTTP client: raw upload, create job, poll, download PNG.
 * Sends `x-toolbox-token` plus the Workbench tenant headers
 * (`x-workbench-workspace-id`, `x-workbench-user-id`) the gateway requires on
 * every request. No in-process scheduler — later slices wrap this call.
 * @module @deepseek-ai/dsh-product-pipeline/cutout
 */

import { Buffer } from 'node:buffer'
import { callerAbortError, wait } from './abort.ts'
import { emitPipelineTiming, timeStage } from './timing.ts'

/** Default interval between job polls, matching Workbench. */
const DEFAULT_POLL_INTERVAL_MS = 1_000
/** Default cutout budget: Workbench's 900 one-second polls. */
const DEFAULT_TIMEOUT_MS = 900_000

/** Resolved Toolbox cutout HTTP client. Missing URL or token fails here, not at plugin load. */
export interface CutoutClient {
  readonly gatewayUrl: string
  readonly token: string
  readonly workspaceId: string
  readonly userId: string
  readonly timeoutMs: number
  readonly pollIntervalMs: number
}

/** Caller-supplied cutout HTTP settings before URL stripping. */
export interface CutoutClientRequest {
  readonly gatewayUrl: string | undefined
  readonly token: string | undefined
  readonly workspaceId?: string
  readonly userId?: string
  readonly timeoutMs?: number
  readonly pollIntervalMs?: number
}

/**
 * Read the Toolbox gateway token from an environment map.
 * @param envName - Config `gatewayTokenEnv` (defaults to `TOOLBOX_TOKEN` on the service).
 * @param env - environment map; tests pass a stub instead of mutating `process.env`.
 * @returns the non-empty token.
 */
export function readGatewayToken(envName: string, env: NodeJS.ProcessEnv = process.env): string {
  const token = env[envName]
  if (token === undefined || token.length === 0) {
    throw /* plain-error: readGatewayToken throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error(`product-pipeline: ${envName} is not set`)
  }
  return token
}

/** Default Workbench tenant ids sent to the gateway. */
export const DEFAULT_GATEWAY_WORKSPACE_ID = 'deepseek-harness'
/** Default Workbench tenant user id sent to the gateway. */
export const DEFAULT_GATEWAY_USER_ID = 'product-pipeline'

/**
 * Strip a trailing slash and reject a missing gateway URL or token. Workspace
 * and user ids default to the pipeline's own tenant; the gateway matches each
 * against `^[a-zA-Z0-9_.:@-]{1,160}$` and answers `400` otherwise.
 * @param request - Config-derived URL, resolved token, tenant ids, and optional poll/timeout budgets.
 * @returns a client ready for upload/create/poll/download.
 */
export function resolveCutoutClient(request: CutoutClientRequest): CutoutClient {
  if (request.gatewayUrl === undefined || request.gatewayUrl.length === 0) {
    throw /* plain-error: resolveCutoutClient throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-pipeline: gatewayUrl is not configured')
  }
  if (request.token === undefined || request.token.length === 0) {
    throw /* plain-error: resolveCutoutClient throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-pipeline: Toolbox gateway token is empty')
  }
  return {
    gatewayUrl: request.gatewayUrl.replace(/\/+$/u, ''),
    token: request.token,
    workspaceId: request.workspaceId ?? DEFAULT_GATEWAY_WORKSPACE_ID,
    userId: request.userId ?? DEFAULT_GATEWAY_USER_ID,
    timeoutMs: request.timeoutMs ?? DEFAULT_TIMEOUT_MS,
    pollIntervalMs: request.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS,
  }
}

/**
 * Cut out one image through Toolbox `product_cutout`.
 * @param client - resolved gateway client.
 * @param bytes - source image bytes; copied into a Uint8Array for fetch.
 * @param name - original filename for `/files/raw?name=`.
 * @param folderKey - opaque queue label sent as `params.productFolderKey`; not a filesystem path.
 * @param signal - caller cancellation forwarded to fetch and the poll wait.
 * @returns PNG artifact bytes.
 */
export async function requestCutoutBytes(
  client: CutoutClient,
  bytes: Uint8Array,
  name: string,
  folderKey: string,
  signal: AbortSignal,
): Promise<Buffer> {
  return await timeStage('cutout', { folderKey, detail: name }, async () => {
    const headers = {
      'x-toolbox-token': client.token,
      'x-workbench-workspace-id': client.workspaceId,
      'x-workbench-user-id': client.userId,
    }
    const file = await timeStage('cutout.upload', { folderKey, detail: name }, async () => {
      const uploaded = await fetch(`${client.gatewayUrl}/files/raw?name=${encodeURIComponent(name)}`, {
        method: 'POST',
        headers: { ...headers, 'content-type': 'application/octet-stream' },
        body: new Uint8Array(bytes),
        signal,
      })
      if (!uploaded.ok) throw /* plain-error: requestCutoutBytes throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error(`product-pipeline: product_cutout upload failed: ${uploaded.status}`)
      const body = await uploaded.json() as { file_id?: string }
      if (body.file_id === undefined) throw /* plain-error: requestCutoutBytes throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-pipeline: product_cutout returned no input file id')
      return body
    })
    const gatewayJobId = await timeStage('cutout.create', { folderKey, detail: name }, async () => {
      const created = await fetch(`${client.gatewayUrl}/jobs`, {
        method: 'POST',
        headers: { ...headers, 'content-type': 'application/json' },
        body: JSON.stringify({
          capability: 'product_cutout',
          params: { productFolderKey: folderKey },
          inputs: { image: file.file_id },
        }),
        signal,
      })
      if (!created.ok) throw /* plain-error: requestCutoutBytes throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error(`product-pipeline: product_cutout create failed: ${created.status}`)
      const body = await created.json() as { id?: string }
      if (body.id === undefined) throw /* plain-error: requestCutoutBytes throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-pipeline: product_cutout returned no job id')
      return body.id
    })
    const pollStarted = performance.now()
    let polls = 0
    const deadline = Date.now() + client.timeoutMs
    while (Date.now() < deadline) {
      if (signal.aborted) throw callerAbortError(signal)
      polls += 1
      const current = await fetch(`${client.gatewayUrl}/jobs/${encodeURIComponent(gatewayJobId)}`, { headers, signal })
      if (!current.ok) throw /* plain-error: requestCutoutBytes throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error(`product-pipeline: product_cutout query failed: ${current.status}`)
      const info = await current.json() as { status?: string; error?: string; artifacts?: { path: string }[] }
      if (info.status === 'failed' || info.status === 'canceled') {
        emitPipelineTiming('cutout.poll', performance.now() - pollStarted, false, {
          folderKey,
          jobId: gatewayJobId,
          polls,
          detail: name,
          error: info.error ?? 'product-pipeline: product_cutout failed',
        })
        throw /* plain-error: requestCutoutBytes throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error(info.error ?? 'product-pipeline: product_cutout failed')
      }
      if (info.status === 'succeeded') {
        emitPipelineTiming('cutout.poll', performance.now() - pollStarted, true, {
          folderKey,
          jobId: gatewayJobId,
          polls,
          detail: name,
        })
        const artifact = info.artifacts?.find(item => item.path.toLowerCase().endsWith('.png'))
        if (artifact === undefined) throw /* plain-error: requestCutoutBytes throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-pipeline: product_cutout returned no PNG artifact')
        const artifactPath = artifact.path.split('/').map(encodeURIComponent).join('/')
        return await timeStage('cutout.download', {
          folderKey,
          jobId: gatewayJobId,
          detail: name,
        }, async () => {
          const response = await fetch(
            `${client.gatewayUrl}/jobs/${encodeURIComponent(gatewayJobId)}/artifacts/${artifactPath}`,
            { headers, signal },
          )
          if (!response.ok) throw /* plain-error: requestCutoutBytes throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error(`product-pipeline: product_cutout download failed: ${response.status}`)
          return Buffer.from(await response.arrayBuffer())
        })
      }
      await wait(client.pollIntervalMs, signal)
    }
    emitPipelineTiming('cutout.poll', performance.now() - pollStarted, false, {
      folderKey,
      jobId: gatewayJobId,
      polls,
      detail: name,
      error: 'product-pipeline: product_cutout timed out',
    })
    throw /* plain-error: requestCutoutBytes throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-pipeline: product_cutout timed out')
  })
}
