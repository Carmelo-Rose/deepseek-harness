/** Authenticated image classification for the video remake composer. */
import type { Context } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import type Schema from '@deepseek-ai/schemastery'
import { z as zod } from 'zod'
import { SessionId } from '@deepseek-ai/dsh-session'
import { appendPluginRecord } from '@deepseek-ai/dsh-session-store'
import type { FileAttachmentRef } from '@deepseek-ai/dsh-attachment/types'
import { managedBaseUrl, readManagedKey, readManagedModelRoute } from '@deepseek-ai/dsh-util-values/managed-model-routing'

/** Deployment settings for image classification. */
export interface Config {
  /** OpenAI-compatible vision API base URL. */
  visionBaseUrl?: string
  /** Image-capable model identifier. */
  visionModel?: string
  /** Environment variable containing the vision API credential. */
  visionApiKeyEnv: string
  /** Deadline for one classification request. */
  visionTimeoutMs: number
  /** Maximum bytes accepted for an image. */
  visionMaxImageBytes: number
}

/** Validated deployment settings for image classification. */
export const Config: Schema<Config> = z.object({
  visionBaseUrl: z.string(),
  visionModel: z.string(),
  visionApiKeyEnv: z.string().default('DEEPSEEK_API_KEY'),
  visionTimeoutMs: z.natural().min(1000).default(30000),
  visionMaxImageBytes: z.natural().min(1).default(10 * 1024 * 1024),
})

const mediaTypes = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/avif'])
const prompt = 'Is any human person visible in this image? Reply with only PERSON or PRODUCT. If any person is visible, choose PERSON; otherwise choose PRODUCT.'

declare module '@deepseek-ai/dsh-session/types' {
  interface PluginRecordMap {
    /** Exact classifier input and the durable original image, without credentials. */
    'plugin:video-remake/classification-input-v1': {
      readonly model: string
      readonly baseUrl: string
      readonly prompt: string
      readonly temperature: number
      readonly maxTokens: number
      readonly mediaType: string
      readonly image: FileAttachmentRef
      readonly thinking: { readonly type: 'disabled' } | false
    }
  }
}

async function readBounded(body: ReadableStream<Uint8Array> | null, limit: number, signal: AbortSignal): Promise<Uint8Array | undefined> {
  if (body === null) return undefined
  signal.throwIfAborted()
  const reader = body.getReader()
  let cancellation: Promise<void> | undefined
  const abort = (): void => { cancellation = reader.cancel().catch(() => { /* Cancellation can race stream closure. */ }) }
  signal.addEventListener('abort', abort, { once: true })
  const chunks: Uint8Array[] = []
  let size = 0
  try {
    while (true) {
      const next = await reader.read()
      signal.throwIfAborted()
      if (next.done) break
      size += next.value.byteLength
      if (size > limit) { await reader.cancel(); return undefined }
      chunks.push(next.value)
    }
  } finally { signal.removeEventListener('abort', abort); await cancellation; reader.releaseLock() }
  return size === 0 ? undefined : Buffer.concat(chunks, size)
}

/** Register an owner-authenticated classifier with durable model inputs.
 * @param ctx - host context providing the authenticated connection.
 * @param config - vision endpoint and request bounds.
 */
export function registerImageClassification(ctx: Context, config: Config): void {
  const baseUrl = config.visionBaseUrl ?? (process.env.PRODUCT_ANGLE_VISION_BASE_URL || 'https://api.deepseek.com')
  const endpoint = new URL(baseUrl)
  if (endpoint.protocol !== 'https:' && !(endpoint.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(endpoint.hostname))) {
    throw /* plain-error: registerImageClassification throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('video-remake: vision endpoint must use HTTPS or loopback HTTP')
  }
  if (endpoint.username !== '' || endpoint.password !== '' || endpoint.search !== '' || endpoint.hash !== '') {
    throw /* plain-error: registerImageClassification throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('video-remake: vision endpoint cannot contain credentials, query, or fragment')
  }
  const lifetime = new AbortController()
  ctx.effect(() => {
    const pending = new Set<Promise<Response>>()
    const classify = async (request: Request): Promise<Response> => {
      const signal = AbortSignal.any([request.signal, lifetime.signal, AbortSignal.timeout(config.visionTimeoutMs)])
      const mediaType = request.headers.get('content-type') ?? ''
      if (!mediaTypes.has(mediaType)) return Response.json({ error: 'unsupported image' }, { status: 415 })
      const session = request.headers.get('x-dsh-session-id') ?? ''
      if (!/^[a-z\d][a-z\d._-]{0,127}$/iu.test(session)) return Response.json({ error: 'invalid session' }, { status: 400 })
      try {
        signal.throwIfAborted()
        const route = readManagedModelRoute('productAngle')
        const requestBaseUrl = route === undefined ? baseUrl : managedBaseUrl(route)
        const model = route?.model ?? config.visionModel ?? (process.env.PRODUCT_ANGLE_VISION_MODEL || 'deepseek-flash')
        const apiKey = route === undefined ? process.env[config.visionApiKeyEnv] : readManagedKey(route)
        if (apiKey === undefined || apiKey.trim() === '') return Response.json({ error: 'classifier unavailable' }, { status: 503 })
        const bytes = await readBounded(request.body, config.visionMaxImageBytes, signal)
        if (bytes === undefined) return Response.json({ error: 'invalid image size' }, { status: 413 })
        signal.throwIfAborted()
        const resolved = await ctx.sessionController.resolveAgent(SessionId(session))
        if ('error' in resolved) return Response.json({ error: 'session unavailable' }, { status: 404 })
        signal.throwIfAborted()
        const image = await ctx.attachments.saveFile({ data: bytes })
        signal.throwIfAborted()
        appendPluginRecord(resolved.agent.session, 'plugin:video-remake/classification-input-v1', {
          model, baseUrl: requestBaseUrl, prompt, temperature: 0, maxTokens: 64, mediaType, image,
          thinking: route === undefined ? { type: 'disabled' } : false,
        })
        if (!await ctx.sessions.flush(resolved.agent.session)) return Response.json({ error: 'session persistence unavailable' }, { status: 503 })
        signal.throwIfAborted()
        const response = await fetch(`${requestBaseUrl.replace(/\/+$/u, '')}/chat/completions`, {
          method: 'POST', redirect: 'error', signal,
          headers: { 'content-type': 'application/json', authorization: `Bearer ${apiKey}` },
          body: JSON.stringify({ model, temperature: 0, max_tokens: 64,
            ...(route === undefined ? { thinking: { type: 'disabled' } } : { enable_thinking: false }), messages: [{
              role: 'user', content: [
                { type: 'text', text: prompt },
                { type: 'image_url', image_url: { url: `data:${mediaType};base64,${Buffer.from(bytes).toString('base64')}` } },
              ],
            }] }),
        })
        if (!response.ok) return Response.json({ error: 'classifier unavailable' }, { status: 502 })
        const output = await readBounded(response.body, 32 * 1024, signal)
        if (output === undefined) return Response.json({ error: 'classifier response invalid' }, { status: 502 })
        const body: unknown = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(output))
        const parsed = zodResponse.safeParse(body)
        const result = parsed.success ? parsed.data.choices[0]?.message.content.trim().toUpperCase() : undefined
        if (result !== 'PERSON' && result !== 'PRODUCT') return Response.json({ error: 'classification uncertain' }, { status: 502 })
        return Response.json({ role: result === 'PERSON' ? 'person' : 'product' }, { headers: { 'cache-control': 'no-store' } })
      } catch {
        return Response.json({ error: 'classifier unavailable' }, { status: 502 })
      }
    }
    const unregister = ctx.connection.fetch.register({
      path: '/api/remake-image-classification', methods: ['POST'], requestBody: 'streaming',
      fetch: (request) => {
        const operation = classify(request)
        pending.add(operation)
        return operation.finally(() => { pending.delete(operation) })
      },
    })
    return async () => { lifetime.abort(); await unregister(); await Promise.allSettled(pending) }
  }, 'video-remake: image classification')
}

const zodResponse = zod.object({ choices: zod.array(zod.object({ message: zod.object({ content: zod.string().max(256) }) })).max(1) })
