/** Selects the Nano Banana 3 provider and validates the returned PNGs. */
import { Buffer } from 'node:buffer'
import { randomUUID } from 'node:crypto'
import { GoogleAuth } from 'google-auth-library'
import sharp from 'sharp'

/** Nano Banana 3 routing for one native operation. */
export type NanoNativeProvider = 'auto' | 'grsai' | 'google'

/** Maximum number of PNG layers admitted for one Nano Banana 3 stack. */
export const MAX_NANO_RASTER_LAYERS = 10

/** One native request and the references already encoded by attachment admission. */
export interface NanoNativeRequest {
  readonly operation: 'transparent' | 'layers'
  readonly prompt: string
  readonly images: readonly string[]
  readonly aspectRatio?: string
  readonly imageSize: '1K' | '2K' | '4K'
}

/** The configured routes and only the credentials that belong to them. */
export interface NanoNativeRoutes {
  readonly provider: NanoNativeProvider
  readonly grsaiModel: string
  readonly grsai?: {
    readonly baseUrl: string
    readonly apiKey: string
    readonly splitLayers: () => Promise<readonly Buffer[]>
  }
  readonly googleProject?: string
  readonly googleOutputBucket?: string
}

/** The original PNG bytes, in render order, and the provider that returned them. */
export interface NanoNativeResult {
  readonly images: readonly Buffer[]
  readonly provider: 'grsai' | 'google'
}

/** Native request failures for which upstream work may have started. */
export class NanoNativeFailure extends /* plain-error: package-local error class; no coded public contract. */ Error {
  constructor(
    message: string,
    readonly kind: 'unsupported' | 'unknown' | 'rejected' | 'result',
  ) {
    super(message)
  }
}

const MODEL = 'gemini-nano-banana-3'
const GOOGLE_HOST = 'https://aiplatform.googleapis.com'
const STORAGE_HOST = 'https://storage.googleapis.com'
const GOOGLE_AUTH = new GoogleAuth({ scopes: ['https://www.googleapis.com/auth/cloud-platform'] })

function record(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined
}

async function referencePart(url: string) {
  const inline = /^data:(image\/(?:png|jpeg|webp|gif));base64,([A-Za-z0-9+/=]+)$/u.exec(url)
  if (inline !== null) {
    const payload = inline[2]
    if (payload === undefined) {
      throw /* plain-error: referencePart throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('Nano Banana 3 requires an admitted image or public HTTPS reference')
    }
    const mimeType = inline[1] === 'image/gif' ? 'image/png' : inline[1]
    if (inline[1] === 'image/gif') {
      const data = await sharp(Buffer.from(payload, 'base64'), { failOn: 'error' }).png().toBuffer()
      return { inlineData: { mimeType, data: data.toString('base64') } }
    }
    return { inlineData: { mimeType, data: payload } }
  }
  const location = new URL(url)
  if (location.protocol !== 'https:' || location.username !== '' || location.password !== '') {
    throw /* plain-error: referencePart throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('Nano Banana 3 requires an admitted image or public HTTPS reference')
  }
  let mimeType = 'image/png'
  if (/\.jpe?g$/iu.test(location.pathname)) mimeType = 'image/jpeg'
  else if (/\.webp$/iu.test(location.pathname)) mimeType = 'image/webp'
  return { fileData: { mimeType, fileUri: location.href } }
}

async function readResultPart(
  value: unknown,
  outputPrefix: string | undefined,
  token: string,
  signal: AbortSignal,
): Promise<Buffer | undefined> {
  const part = record(value)
  if (part === undefined || part.thought === true) return undefined
  const inline = record(part.inlineData)
  if (inline !== undefined) {
    if (inline.mimeType !== 'image/png' || typeof inline.data !== 'string' || inline.data.length === 0) {
      throw new NanoNativeFailure('供应商返回了无法读取的 PNG', 'result')
    }
    return Buffer.from(inline.data, 'base64')
  }
  const file = record(part.fileData)
  if (file === undefined) return undefined
  if (file.mimeType !== 'image/png' || typeof file.fileUri !== 'string'
    || outputPrefix === undefined || !file.fileUri.startsWith(outputPrefix)) {
    throw new NanoNativeFailure('供应商返回了无法读取的图层文件', 'result')
  }
  const objectPath = file.fileUri.slice('gs://'.length)
  const slash = objectPath.indexOf('/')
  if (slash === -1) throw new NanoNativeFailure('供应商返回了无法读取的图层文件', 'result')
  const bucket = objectPath.slice(0, slash)
  const objectName = objectPath.slice(slash + 1)
  const url = `${STORAGE_HOST}/storage/v1/b/${encodeURIComponent(bucket)}/o/${encodeURIComponent(objectName)}?alt=media`
  const response = await fetch(url, { headers: { authorization: `Bearer ${token}` }, redirect: 'error', signal })
  if (!response.ok) throw new NanoNativeFailure(`图层文件无法读取（HTTP ${response.status}）`, 'result')
  return Buffer.from(await response.arrayBuffer())
}

function rejectRequest(provider: NanoNativeResult['provider'], status: number, data: unknown): never {
  const label = provider === 'grsai' ? 'Grsai' : 'Google Vertex AI'
  const error = record(record(data)?.error)
  const detail = typeof error?.message === 'string' ? error.message.slice(0, 180) : undefined
  if (isNanoRouteUnsupported(status, detail)) {
    throw new NanoNativeFailure(`${label} 不支持 Nano Banana 3 原生接口（HTTP ${status}）`, 'unsupported')
  }
  if (status === 408 || status >= 500) {
    throw new NanoNativeFailure(`Nano Banana 3 接单状态未知（HTTP ${status}）`, 'unknown')
  }
  throw new NanoNativeFailure(`${label} 拒绝 Nano Banana 3 请求（HTTP ${status}）${detail === undefined ? '' : `：${detail}`}`, 'rejected')
}

/**
 * Identify an explicit route rejection eligible for provider fallback.
 * @param status - HTTP status of the rejected submission.
 * @param detail - provider detail, when supplied.
 * @returns Whether the provider explicitly rejected the endpoint or model.
 */
export function isNanoRouteUnsupported(status: number, detail?: string): boolean {
  return status === 404 || status === 405 || status === 501
    || (status === 400 && detail !== undefined
      && /unknown name|unknown field|unrecognized field|\bmodel\s+not\s+found\b|model.+not supported/iu.test(detail))
}

async function validatePngs(images: readonly Buffer[], layers: boolean): Promise<readonly Buffer[]> {
  if (layers ? images.length < 2 || images.length > MAX_NANO_RASTER_LAYERS : images.length !== 1) {
    throw new NanoNativeFailure(layers ? '供应商未返回完整图层' : '供应商未返回一张透明 PNG', 'result')
  }
  let dimensions: string | undefined
  let background: Buffer | undefined
  const foregrounds: Buffer[] = []
  for (const data of images) {
    const png = sharp(data, { failOn: 'error', limitInputPixels: 24_000_000 })
    const metadata = await png.metadata()
    const nextDimensions = `${metadata.width}:${metadata.height}`
    if (metadata.format !== 'png' || (metadata.pages !== undefined && metadata.pages !== 1)
      || (dimensions !== undefined && dimensions !== nextDimensions)) {
      throw new NanoNativeFailure('供应商返回的 PNG 图层尺寸或格式不一致', 'result')
    }
    dimensions = nextDimensions
    const { isOpaque, channels } = await png.stats()
    if (layers && isOpaque) {
      if (background !== undefined) throw new NanoNativeFailure('供应商返回了多个不透明背景图层', 'result')
      background = data
      continue
    }
    if (isOpaque || !metadata.hasAlpha || channels.at(-1)?.max === 0) {
      throw new NanoNativeFailure('供应商返回的图片透明度不符合请求', 'result')
    }
    foregrounds.push(data)
  }
  if (!layers) return foregrounds
  if (background === undefined) throw new NanoNativeFailure('供应商未返回不透明背景图层', 'result')
  return [background, ...foregrounds]
}

async function submit(
  request: NanoNativeRequest,
  provider: NanoNativeResult['provider'],
  endpoint: URL,
  token: string,
  signal: AbortSignal,
  outputPrefix?: string,
): Promise<readonly Buffer[]> {
  const layers = request.operation === 'layers'
  const parts = await Promise.all(request.images.map(referencePart))
  signal.throwIfAborted()
  let response: Response
  try {
    response = await fetch(endpoint, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
      body: JSON.stringify({
        contents: [{ role: 'user', parts: [...parts, { text: request.prompt }] }],
        generationConfig: {
          responseModalities: layers ? ['TEXT', 'IMAGE'] : ['IMAGE'],
          thinkingConfig: { thinkingLevel: layers ? 'HIGH' : 'MEDIUM', includeThoughts: false },
          imageConfig: {
            imageSize: request.imageSize,
            background: layers ? 'AUTO' : 'TRANSPARENT',
            imageOutputOptions: { mimeType: 'image/png' },
            ...request.aspectRatio === undefined ? {} : { aspectRatio: request.aspectRatio },
          },
        },
        ...outputPrefix === undefined ? {} : { outputConfig: { outputUriPrefix: outputPrefix } },
      }),
      redirect: 'error',
      signal,
    })
  } catch {
    throw new NanoNativeFailure('Nano Banana 3 接单状态未知，请确认用量后再重试', 'unknown')
  }
  const data: unknown = await response.json().catch(() => undefined)
  if (!response.ok) rejectRequest(provider, response.status, data)
  if (data === undefined) throw new NanoNativeFailure('Nano Banana 3 接单状态未知，响应无法读取', 'unknown')
  const candidates = record(data)?.candidates
  const candidate = Array.isArray(candidates) ? record(candidates[0]) : undefined
  const finishReason = candidate?.finishReason
  if (finishReason !== undefined && finishReason !== 'STOP') {
    const label = typeof finishReason === 'string' ? finishReason : 'unexpected finish reason'
    throw new NanoNativeFailure(`Nano Banana 3 未完成图片输出（${label}）`, 'rejected')
  }
  const resultParts = record(candidate?.content)?.parts
  const images: Buffer[] = []
  if (Array.isArray(resultParts)) {
    for (const part of resultParts) {
      const image = await readResultPart(part, outputPrefix, token, signal)
      if (image !== undefined) images.push(image)
    }
  }
  return validatePngs(images, layers)
}

/**
 * Call the selected native route. Automatic fallback requires an explicit unsupported response.
 * @param routes - provider and credential configuration for this operation.
 * @param request - native operation and inputs.
 * @param signal - caller and run deadline cancellation.
 * @param admit - apply the vendor admission waterfall to the selected route before submitting.
 * @returns the validated PNG output in back-to-front order.
 */
export async function generateNanoNative(
  routes: NanoNativeRoutes,
  request: NanoNativeRequest,
  signal: AbortSignal,
  admit: (baseUrl: string) => Promise<void>,
): Promise<NanoNativeResult> {
  const { grsai, googleProject, googleOutputBucket } = routes
  if (routes.provider !== 'google' && grsai !== undefined) {
    await admit(grsai.baseUrl)
    try {
      if (request.operation === 'layers') {
        const images = await validatePngs(await grsai.splitLayers(), true)
        return { images, provider: 'grsai' }
      }
      const endpoint = new URL(`/v1beta/models/${encodeURIComponent(routes.grsaiModel)}:generateContent`, grsai.baseUrl)
      const images = await submit(request, 'grsai', endpoint, grsai.apiKey, signal)
      return { images, provider: 'grsai' }
    } catch (error: unknown) {
      if (routes.provider !== 'auto' || googleProject === undefined
        || !(error instanceof NanoNativeFailure && error.kind === 'unsupported')) throw error
    }
  }
  if (routes.provider === 'grsai' || googleProject === undefined) {
    throw /* plain-error: generateNanoNative throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('Nano Banana 3 缺少 Grsai 凭据或 Google Cloud 项目配置')
  }
  signal.throwIfAborted()
  await admit(GOOGLE_HOST)
  const token = await GOOGLE_AUTH.getAccessToken().catch((error: unknown) => {
    throw /* plain-error: generateNanoNative throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('Nano Banana 3 无法取得 Google Cloud 应用默认凭据', { cause: error })
  })
  if (!token) throw /* plain-error: generateNanoNative throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('Nano Banana 3 无法取得 Google Cloud 应用默认凭据')
  const endpoint = new URL(`/v1/projects/${encodeURIComponent(googleProject)}/locations/global/publishers/google/models/${MODEL}:generateContent`, GOOGLE_HOST)
  const outputPrefix = request.operation === 'layers' && googleOutputBucket !== undefined
    ? `gs://${googleOutputBucket}/dsh-image2-layers/${randomUUID()}/`
    : undefined
  const images = await submit(request, 'google', endpoint, token, signal, outputPrefix)
  return { images, provider: 'google' }
}
