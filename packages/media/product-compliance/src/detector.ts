/** Logged visual recognition followed by product-context business-rule assessment. */
import { createHash, randomUUID } from 'node:crypto'
import sharp from 'sharp'
import { z } from 'zod'
import type { FileAttachmentRef } from '@deepseek-ai/dsh-attachment/types'
import { QIANWEN_BASE_URL } from '@deepseek-ai/dsh-util-values/managed-model-routing'
import type { ComplianceMaterialIO } from './materials.ts'
import {
  COMPLIANCE_ASSESSMENT_INSTRUCTION, COMPLIANCE_RECOGNITION_INSTRUCTION,
  COMPLIANCE_RULES, RULES_VERSION,
} from './rules.ts'
import type {
  ComplianceAsset, ComplianceBox, ComplianceFinding, ComplianceLimits, ComplianceProduct, ComplianceRecognition,
} from './types.ts'
import { mapConcurrent } from './concurrency.ts'

const boxSchema = z.object({
  x: z.number().nonnegative(), y: z.number().nonnegative(), width: z.number().positive(), height: z.number().positive(),
})
const OBSERVATION_KINDS = ['brand', 'logo', 'person', 'layout', 'text', 'other'] as const
type ObservationKind = typeof OBSERVATION_KINDS[number]
/** One visible fact; a malformed or null box loses its coordinates, never the observation. */
type Observation = ComplianceRecognition['observations'][number]
const looseBox = z.unknown().optional().transform(value => boxSchema.safeParse(value).data)
const observationSchema = z.object({
  kind: z.string().transform((kind): ObservationKind => OBSERVATION_KINDS.find(item => item === kind) ?? 'other'),
  description: z.string(), box: looseBox,
  scope: z.enum(['product', 'shop', 'platform', 'uncertain']).catch('uncertain'),
})
// Observations are validated one by one: a single malformed entry is dropped, not the whole image.
const recognitionSchema = z.object({
  text: z.string().catch(''),
  observations: z.array(z.unknown()).max(1000),
}).transform((answer) => {
  let uncertain = false
  const observations = answer.observations.flatMap((item): Observation[] => {
    const parsed = observationSchema.safeParse(item)
    if (!parsed.success) { uncertain = true; return [] }
    const { box, ...rest } = parsed.data
    return [box === undefined ? rest : { ...rest, box }]
  })
  return { text: answer.text, observations, uncertain }
})
const findingSchema = z.object({
  ruleId: z.string().refine(id => COMPLIANCE_RULES.some(rule => rule.id === id)),
  status: z.enum(['issue', 'suspected', 'needs-evidence']),
  // Models write null as a string or name the file instead of its id; both are resolved against the product.
  assetId: z.string().nullish().transform(value => value === undefined || value === null || value === 'null' || value === '' ? null : value),
  quote: z.string().catch(''), location: z.string().catch(''), summary: z.string(), suggestion: z.string().catch(''), box: looseBox,
  scope: z.enum(['product', 'shop', 'platform', 'uncertain']),
  comparison: z.object({
    parameter: z.string().trim().min(1),
    left: z.object({ assetId: z.string(), quote: z.string().min(1), variant: z.string().nullable(), value: z.string().min(1) }),
    right: z.object({ assetId: z.string(), quote: z.string().min(1), variant: z.string().nullable(), value: z.string().min(1) }),
  }).optional(),
}).refine(item => item.status === 'needs-evidence' || item.quote.trim() !== '', '问题缺少可定位证据')
// Findings are validated one by one so a single malformed item cannot void the others.
// Extra keys a model adds (such as a closing note) are stripped rather than voiding the answer.
const assessmentSchema = z.object({ findings: z.array(z.unknown()).max(1000) })
const choiceSchema = z.object({
  message: z.object({ content: z.union([z.string(), z.array(z.object({ type: z.literal('text'), text: z.string() }))]) }),
  finish_reason: z.string().nullish(),
})
const envelopeSchema = z.object({ choices: z.tuple([choiceSchema]).rest(choiceSchema) })

/** A reused recognition has no product identity or policy verdict. */
export interface ComplianceCachedRecognition {
  readonly key: string
  readonly text: string
  readonly observations: readonly Observation[]
  readonly uncertain: boolean
}

/** Exact serializable request data; image bytes are reconstructed from immutable file refs. */
export interface ComplianceModelInput {
  readonly id: string
  readonly phase: 'recognize' | 'assess'
  readonly rulesVersion: string
  readonly model: {
    readonly baseUrl: string
    readonly model: string
    readonly timeoutMs: number
    readonly maxTokens: number
    readonly disableThinking?: boolean
  }
  /** Earlier audit records omit this field; absence does not imply a response mode. */
  readonly responseFormat?: { readonly type: 'json_object' } | undefined
  /** Earlier audit records omit this field; absence preserves the provider default. */
  readonly thinking?: { readonly type: 'disabled' } | undefined
  readonly system: string
  readonly userText: string
  readonly images: readonly { readonly file: FileAttachmentRef; readonly mediaType: string; readonly box: ComplianceBox }[]
}

/** Deployment settings and operation-owned resources for one product. */
export interface ComplianceDetectorOptions {
  readonly io: ComplianceMaterialIO
  readonly limits: ComplianceLimits
  readonly signal: AbortSignal
  readonly model: {
    readonly baseUrl: string
    readonly apiKey: string
    readonly model: string
    readonly timeoutMs: number
    readonly maxTokens: number
    /** Send thinking:{type:'disabled'} so a reasoning model cannot spend the whole answer budget thinking. */
    readonly disableThinking?: boolean | undefined
  }
  readonly cache: Map<string, ComplianceCachedRecognition>
  /** Maximum images recognized together for one product; direct callers default to one. */
  readonly imageConcurrency?: number
  /** Report-owned limiter shared by products in the same inspection. */
  readonly runRecognition?: <T>(operation: () => Promise<T>) => Promise<T>
  /** Report-owned in-flight cache shared by products that reference the same image. */
  readonly recognitionFlights?: Map<string, Promise<ComplianceCachedRecognition>>
  /**
   * Persist successful image recognitions in asset order before assessment begins.
   * @param recognition - Successful current and retained image observations.
   * @returns Completion of the durable write; rejection stops inspection.
   */
  readonly onRecognition?: (recognition: readonly ComplianceRecognition[]) => Promise<void>
  /**
   * @param input - Exact input excluding credentials.
   * @returns Completion of its durable write.
   */
  readonly beforeModel: (input: ComplianceModelInput) => Promise<void>
  /**
   * @param output - Raw provider response associated with the recorded input.
   * @returns Completion of its durable write.
   */
  readonly afterModel?: (output: { readonly inputId: string; readonly raw: string }) => Promise<void>
  /**
   * Diagnostic sink for recognition and assessment failures that are otherwise reported only as unchecked items.
   * @param stage - which step failed.
   * @param error - original failure.
   */
  readonly onError?: (stage: 'recognize' | 'assess' | 'finding', error: unknown) => void
}

/**
 * Reconstruct the provider's thinking fields from the stored audit input.
 * @param input - recorded model input, including its thinking control.
 * @returns the matching provider thinking field, or no field.
 */
export function complianceThinkingFields(input: ComplianceModelInput): { thinking?: { type: 'disabled' }; enable_thinking?: false } {
  if (input.thinking !== undefined) return { thinking: input.thinking }
  if (input.model.disableThinking === true && input.model.baseUrl.replace(/\/+$/u, '') === QIANWEN_BASE_URL) {
    return { enable_thinking: false }
  }
  return {}
}

class AuditFailure extends Error {}
class RecognitionMaterialFailure extends Error {}

function unchecked(asset: ComplianceAsset | undefined, summary: string): ComplianceFinding {
  return { id: randomUUID(), ruleId: 'source-coverage', status: 'unchecked', summary,
    suggestion: '补充清晰完整的素材或修复模型配置后补查',
    evidence: { ...(asset === undefined ? {} : { assetId: asset.id }), quote: '', location: asset?.relativePath ?? '商品图文' } }
}

/**
 * Clip a model-reported box to the tile it describes; a box that falls entirely outside is dropped.
 * @param box - reported rectangle in tile pixels.
 * @param width - tile width.
 * @param height - tile height.
 * @returns the clipped rectangle, or undefined.
 */
function clipBox(box: ComplianceBox, width: number, height: number): ComplianceBox | undefined {
  const x = Math.max(0, Math.min(box.x, width))
  const y = Math.max(0, Math.min(box.y, height))
  const right = Math.min(width, box.x + box.width)
  const bottom = Math.min(height, box.y + box.height)
  return right - x >= 1 && bottom - y >= 1 ? { x, y, width: right - x, height: bottom - y } : undefined
}

/**
 * Cover the orientation-corrected raster with overlapping original-pixel rectangles.
 * @param width - Original width.
 * @param height - Original height.
 * @param limits - Tile dimensions and overlap.
 * @returns Every pixel covered without a duplicate final tile.
 */
export function complianceImageTiles(width: number, height: number, limits: ComplianceLimits): ComplianceBox[] {
  const positions = (size: number, extent: number): number[] => {
    const step = extent - limits.tileOverlap
    if (step <= 0) throw new Error('图片分块重叠必须小于分块尺寸')
    const result: number[] = []
    for (let position = 0; ; position = Math.min(position + step, size - extent)) {
      result.push(position)
      if (position + extent >= size) return result
    }
  }
  return positions(height, limits.tileHeight).flatMap(y => positions(width, limits.tileWidth).map(x => ({
    x, y, width: Math.min(width, limits.tileWidth), height: Math.min(height, limits.tileHeight),
  })))
}

async function boundedResponse(response: Response, maximum: number, signal: AbortSignal): Promise<string> {
  if (response.body === null) throw new Error('模型返回空响应')
  const reader = response.body.getReader()
  const chunks: Uint8Array[] = []
  let size = 0
  try {
    for (;;) {
      signal.throwIfAborted()
      const chunk = await reader.read()
      if (chunk.done) break
      size += chunk.value.length
      if (size > maximum) throw new Error('模型响应超限')
      chunks.push(chunk.value)
    }
  } finally {
    await reader.cancel()
    reader.releaseLock()
  }
  const bytes = new Uint8Array(size)
  let offset = 0
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length }
  return new TextDecoder('utf-8', { fatal: true }).decode(bytes)
}

async function completion(
  phase: ComplianceModelInput['phase'], system: string, userText: string,
  images: readonly {
    readonly file: FileAttachmentRef
    readonly mediaType: string
    readonly box: ComplianceBox
    readonly data: Uint8Array
  }[],
  options: ComplianceDetectorOptions,
): Promise<unknown> {
  options.signal.throwIfAborted()
  const { baseUrl, model, timeoutMs, maxTokens, disableThinking } = options.model
  const thinking = disableThinking === true && baseUrl.replace(/\/+$/u, '') !== QIANWEN_BASE_URL ? { type: 'disabled' as const } : undefined
  const input = {
    id: randomUUID(), phase, rulesVersion: RULES_VERSION,
    model: { baseUrl, model, timeoutMs, maxTokens, ...(disableThinking === true ? { disableThinking } : {}) }, system, userText,
    responseFormat: { type: 'json_object' },
    ...(thinking === undefined ? {} : { thinking }),
    images: images.map(({ file, mediaType, box }) => ({ file, mediaType, box })),
  } satisfies ComplianceModelInput
  try { await options.beforeModel(input) }
  catch (error) { throw new AuditFailure('模型输入未能持久保存，已停止检测', { cause: error }) }
  const signal = AbortSignal.any([options.signal, AbortSignal.timeout(timeoutMs)])
  const response = await fetch(baseUrl.replace(/\/+$/u, '') + '/chat/completions', {
    method: 'POST', redirect: 'error', signal,
    headers: { 'content-type': 'application/json', authorization: 'Bearer ' + options.model.apiKey },
    body: JSON.stringify({ model, max_tokens: maxTokens, response_format: input.responseFormat,
      ...complianceThinkingFields(input), messages: [
        { role: 'system', content: system },
        { role: 'user', content: [
          { type: 'text', text: userText },
          ...images.map(image => ({ type: 'image_url', image_url: { url: `data:${image.mediaType};base64,${Buffer.from(image.data).toString('base64')}` } })),
        ] },
      ] }),
  })
  const raw = await boundedResponse(response, options.limits.maxTextCharacters * 8 + 65_536, signal)
  try { await options.afterModel?.({ inputId: input.id, raw }) }
  catch (error) { throw new AuditFailure('模型答复未能持久保存，已停止检测', { cause: error }) }
  if (!response.ok) throw new Error('模型请求未成功')
  const envelope = envelopeSchema.parse(JSON.parse(raw))
  const choice = envelope.choices[0]
  if (choice.finish_reason === 'length') throw new Error('模型答复不完整')
  const content = (typeof choice.message.content === 'string' ? choice.message.content : choice.message.content.map(part => part.text).join('\n')).trim()
  return JSON.parse(content.replace(/^```(?:json)?\s*/u, '').replace(/\s*```$/u, ''))
}

/**
 * Tell a note that something is absent ("页面中未见可辨识人像") from a region the model could not read.
 * @param description - the model's uncertain observation.
 * @returns whether it only states an absence, so no region needs a human look.
 */
function reportsAbsence(description: string): boolean {
  return /未见|未发现|未出现|没有|没见|不存在|并无|看不到/u.test(description)
    && !/无法|不确定|难以|模糊|看不清|不清晰|遮挡|截断/u.test(description)
}

async function recognize(asset: ComplianceAsset, options: ComplianceDetectorOptions,
  inFlight: Map<string, Promise<ComplianceCachedRecognition>>): Promise<ComplianceCachedRecognition> {
  if (asset.file === undefined || asset.width === undefined || asset.height === undefined) throw new RecognitionMaterialFailure('图片引用或尺寸缺失')
  // `absence` versions the uncertainty rule: results cached under an older rule still carry the old flag.
  const key = createHash('sha256').update(JSON.stringify({ file: asset.file.attachmentId, model: options.model.model,
    baseUrl: options.model.baseUrl, width: options.limits.tileWidth, height: options.limits.tileHeight,
    overlap: options.limits.tileOverlap, prompt: COMPLIANCE_RECOGNITION_INSTRUCTION, absence: 2 })).digest('hex')
  const cached = options.cache.get(key)
  if (cached !== undefined) return cached
  const pending = inFlight.get(key)
  if (pending !== undefined) return pending
  const operation = (): Promise<ComplianceCachedRecognition> => recognizeUncached(asset, options, key)
  const promise = options.runRecognition === undefined ? operation() : options.runRecognition(operation)
  inFlight.set(key, promise)
  try { return await promise }
  finally { inFlight.delete(key) }
}

async function recognizeUncached(
  asset: ComplianceAsset, options: ComplianceDetectorOptions, key: string,
): Promise<ComplianceCachedRecognition> {
  if (asset.file === undefined || asset.width === undefined || asset.height === undefined) throw new RecognitionMaterialFailure('图片引用或尺寸缺失')
  let original: Buffer
  try {
    const bytes = await options.io.readFile(asset.file, options.signal)
    original = await sharp(bytes, { limitInputPixels: options.limits.maxImagePixels }).rotate().toBuffer()
  } catch (error) {
    options.signal.throwIfAborted()
    throw new RecognitionMaterialFailure('原始图片无法读取，请重新上传素材', { cause: error })
  }
  const observations: Observation[] = []
  let uncertain = false
  let textLength = 0
  for (const box of complianceImageTiles(asset.width, asset.height, options.limits)) {
    options.signal.throwIfAborted()
    const data = await sharp(original, { limitInputPixels: options.limits.maxImagePixels })
      .extract({ left: box.x, top: box.y, width: box.width, height: box.height }).png().toBuffer()
    const file = await options.io.saveFile(data, `inspection-${key.slice(0, 12)}-${box.x}-${box.y}.png`)
    const answer = recognitionSchema.parse(await completion('recognize', COMPLIANCE_RECOGNITION_INSTRUCTION,
      `识别这张${box.width}×${box.height}像素图片的可见内容。若提供box，必须满足x+width<=${box.width}、y+height<=${box.height}；无法确定坐标时省略box。`, [{ file, mediaType: 'image/png', box, data }], options))
    textLength += answer.text.length + answer.observations.reduce((sum, observation) => sum + observation.description.length, 0)
    if (textLength > options.limits.maxTextCharacters) throw new Error('图片识别文字超限')
    uncertain ||= answer.uncertain || answer.observations.length === 0 && answer.text.trim() !== ''
    for (const { box: reported, ...observation } of answer.observations) {
      if (observation.scope === 'uncertain' && reportsAbsence(observation.description)) continue
      // A slightly oversized box still locates the observation; only the coordinates are clipped.
      const clipped = reported === undefined ? undefined : clipBox(reported, box.width, box.height)
      observations.push({
        ...observation,
        ...(clipped === undefined ? {} : { box: { ...clipped, x: clipped.x + box.x, y: clipped.y + box.y } }),
      })
    }
  }
  const productObservations = observations.filter(observation => observation.scope === 'product')
  // Fragments of unclear ownership only matter when nothing on the image was read as product content;
  // otherwise they are listed in the report details and the read content stands.
  const value = { key, text: [...new Set(productObservations.filter(observation => observation.kind === 'text').map(observation => observation.description))].join('\n'), observations,
    uncertain: uncertain || productObservations.length === 0 && observations.some(observation => observation.scope === 'uncertain') }
  options.cache.set(key, value)
  return value
}

/**
 * Accept the whole cited fact after ignoring whitespace and punctuation.
 * @param quote - text the model cites as evidence.
 * @param sources - recognized or captured text it must come from.
 * @returns whether the cited words exist in the material.
 */
function grounded(quote: string, sources: readonly string[]): boolean {
  const normalize = (value: string): string => value.replace(/[\s\p{P}\p{S}]/gu, '').toLowerCase()
  const whole = normalize(quote)
  return whole !== '' && sources.some(source => normalize(source).includes(whole))
}

function ownedBrandOnly(value: string): boolean {
  return value.replace(/miniso|名创优品|名创/giu, '').replace(/[\s\p{P}\p{S}]/gu, '') === ''
}

// Only consecutive TXT/MD line entries can support one exact multi-line quote.
function textEvidenceLocation(asset: ComplianceAsset, quote: string, maxTextCharacters: number): string | undefined {
  const texts = asset.texts ?? []
  const direct = texts.find(item => item.text.includes(quote))
  if (direct !== undefined) return direct.location
  if (texts.length === 0 || !texts.every(item => /^L\d+$/u.test(item.location))) return undefined
  let firstLineNumber = 0
  let previousLine = 0
  for (const item of texts) {
    const line = Number(item.location.slice(1))
    if (!Number.isSafeInteger(line) || line < 1 || line > maxTextCharacters + 1
      || previousLine > 0 && line !== previousLine + 1) return undefined
    if (firstLineNumber === 0) firstLineNumber = line
    previousLine = line
  }
  const source = texts.map(item => item.text).join('\n')
  const start = source.indexOf(quote)
  if (start < 0) return undefined
  const endExclusive = start + quote.length
  const lineAt = (offset: number): number => source.slice(0, offset).split('\n').length
  const firstLine = firstLineNumber + lineAt(start) - 1
  const lastLine = firstLineNumber + lineAt(endExclusive) - 1
  return `L${firstLine}-L${lastLine}`
}

function constrainedFinding(
  candidate: z.infer<typeof findingSchema>, product: ComplianceProduct,
  recognition: ReadonlyMap<string, ComplianceCachedRecognition>, maxTextCharacters: number,
): ComplianceFinding | undefined {
  if (candidate.scope !== 'product') throw new Error('结论未确认属于商品内容')
  if (candidate.ruleId === 'other-brand' && candidate.quote.trim() !== '' && ownedBrandOnly(candidate.quote)) return undefined
  const asset = product.assets.find(item => item.id === candidate.assetId || item.relativePath === candidate.assetId)
  if (candidate.assetId !== null && asset === undefined) throw new Error('问题引用了不存在的素材')
  if (asset === undefined && (candidate.status !== 'needs-evidence' || candidate.quote !== '')) throw new Error('问题没有可定位的素材')
  if (asset?.kind === 'unsupported') throw new Error('问题引用了未检查的素材')
  if (asset !== undefined && asset.part !== 'unclassified'
    && (candidate.ruleId === 'page-code' && asset.part !== 'detail'
      || candidate.ruleId === 'logo-presence-position' && asset.part !== 'main'
      || candidate.ruleId === 'model-approval' && asset.part !== 'main' && asset.part !== 'detail')) throw new Error('规则不适用于该商品部位')
  const textLocation = asset?.kind === 'text' && candidate.quote !== ''
    ? textEvidenceLocation(asset, candidate.quote, maxTextCharacters) : undefined
  if (asset?.kind === 'text' && candidate.quote !== '' && textLocation === undefined) throw new Error('问题原文未在素材中找到')
  const known = asset === undefined ? undefined : recognition.get(asset.id)
  const related: Array<{ assetId: ComplianceAsset['id']; quote: string; location: string }> = []
  if (asset?.kind === 'image' && (known === undefined || (candidate.quote !== ''
    && !grounded(candidate.quote, [known.text, ...known.observations.filter(item => item.scope === 'product').map(item => item.description)])))) throw new Error('图片问题未在商品内容观察中找到')
  if (candidate.ruleId === 'parameter-conflict') {
    const comparison = candidate.comparison
    // Equal values for the same variant is no conflict at all; nothing was lost by dropping the claim.
    if (comparison !== undefined && comparison.left.variant === comparison.right.variant
      && comparison.left.value === comparison.right.value) return undefined
    if (comparison === undefined || comparison.left.variant !== comparison.right.variant || comparison.left.value === comparison.right.value) throw new Error('参数冲突缺少同一规格的比较依据')
    for (const evidence of [comparison.left, comparison.right]) {
      const source = product.assets.find(item => item.id === evidence.assetId || item.relativePath === evidence.assetId)
      if (source === undefined || source.kind === 'unsupported' || source.part === 'sku' && evidence.variant === null) throw new Error('参数冲突未确认同一SKU')
      const facts = source.kind === 'text' ? source.texts?.map(item => item.text) ?? []
        : recognition.get(source.id)?.observations.filter(item => item.scope === 'product').map(item => item.description) ?? []
      if (!grounded(evidence.quote, facts) || !grounded(comparison.parameter, [evidence.quote])
        || !grounded(evidence.value, [evidence.quote])
        || evidence.variant !== null && !grounded(evidence.variant, [evidence.quote])) throw new Error('参数冲突缺少对应参数、数值或规格原文')
      const location = source.kind === 'text' ? textEvidenceLocation(source, evidence.quote, maxTextCharacters) : undefined
      if (source.kind === 'text' && location === undefined) throw new Error('参数比较引文没有连续来源')
      related.push({ assetId: source.id, quote: evidence.quote, location: `${source.relativePath}${location === undefined ? '' : ` · ${location}`}` })
    }
  }
  // Only coordinates that came from a recorded observation are kept; any other box is dropped, not the finding.
  const box = candidate.box !== undefined && asset?.kind === 'image' && known?.observations.some(item =>
    item.scope === 'product' && item.box !== undefined && JSON.stringify(item.box) === JSON.stringify(candidate.box)) ? candidate.box : undefined
  const rule = COMPLIANCE_RULES.find(item => item.id === candidate.ruleId)
  const status = rule?.requiredEvidence === 'business-record' ? 'needs-evidence'
    : rule?.requiredEvidence === 'logo-standard' ? 'suspected'
      : asset?.part === 'unclassified' && ['logo-presence-position', 'page-code'].includes(candidate.ruleId) ? 'suspected' : candidate.status
  const location = asset?.kind === 'text'
    ? `${asset.relativePath} · ${textLocation ?? candidate.location}`
    : asset?.relativePath ?? '商品资料'
  return {
    id: randomUUID(), ruleId: candidate.ruleId, status,
    // The quote already shows what was claimed; the fixed copy only says what is missing and what to do.
    summary: rule?.requiredEvidence === 'business-record' ? `${rule.label}缺证明资料` : candidate.summary,
    suggestion: rule?.requiredEvidence === 'business-record' ? rule.action ?? rule.description : candidate.suggestion,
    evidence: { ...(asset === undefined ? {} : { assetId: asset.id }), quote: candidate.quote, location,
      ...(related.length === 0 ? {} : { related }),
      ...(box === undefined ? {} : { box }) },
  }
}

/**
 * Name a discarded model conclusion and why it did not hold.
 * @param item - the raw conclusion the model returned.
 * @param error - the validation failure that discarded it.
 * @returns a short operator-facing note.
 */
function discardNote(item: unknown, error: unknown): string {
  const raw = typeof item === 'object' && item !== null && 'summary' in item ? item.summary : undefined
  const summary = typeof raw === 'string' && raw.trim() !== '' ? raw.trim().slice(0, 20) : '未命名结论'
  const reason = error instanceof Error && !(error instanceof z.ZodError) && /\p{Script=Han}/u.test(error.message) ? error.message : '格式或原文无法核对'
  return `「${summary}」${reason}`
}

/**
 * Inspect retained material with reusable visual recognition and fresh product-context decisions.
 * @param product - One product and the exact selected evidence.
 * @param options - Model configuration, audit commits, operation limits and cancellation.
 * @returns The completed or visibly failed product, retaining unchecked observations.
 */
export async function inspectProduct(product: ComplianceProduct, options: ComplianceDetectorOptions): Promise<ComplianceProduct> {
  options.signal.throwIfAborted()
  for (const stored of product.recognition ?? []) options.cache.set(stored.key, stored)
  const findings: ComplianceFinding[] = product.findings.filter(finding => finding.status === 'unchecked'
    && product.assets.some(asset => asset.id === finding.evidence.assetId && asset.unavailableReason !== undefined))
  const recognition = new Map<ComplianceAsset['id'], ComplianceCachedRecognition>()
  const retainedRecognition = new Map(product.recognition?.map(value => [value.assetId, value]))
  const unreadable = new Set<string>()
  let retryable = false
  const imageConcurrency = options.imageConcurrency ?? 1
  if (!Number.isSafeInteger(imageConcurrency) || imageConcurrency < 1) throw new RangeError('图片并发数必须为正整数')
  const imageAssets = product.assets.filter(asset => asset.kind === 'image')
  const inFlight = options.recognitionFlights ?? new Map<string, Promise<ComplianceCachedRecognition>>()
  const ready = new Map<number, {
    readonly asset: ComplianceAsset
    readonly visual?: ComplianceCachedRecognition
    readonly error?: unknown
  }>()
  let nextRecognition = 0
  let persistenceFailure: AuditFailure | undefined
  let persistenceQueue = Promise.resolve()
  const recordRecognition = async (
    index: number, result: {
      readonly asset: ComplianceAsset
      readonly visual?: ComplianceCachedRecognition
      readonly error?: unknown
    },
  ): Promise<void> => {
    const persist = persistenceQueue.then(async () => {
      if (persistenceFailure !== undefined) throw persistenceFailure
      ready.set(index, result)
      while (ready.has(nextRecognition)) {
        const completed = ready.get(nextRecognition)
        if (completed === undefined) break
        ready.delete(nextRecognition++)
        if (completed.visual === undefined) continue
        recognition.set(completed.asset.id, completed.visual)
        retainedRecognition.set(completed.asset.id, { ...completed.visual, assetId: completed.asset.id })
        try { await options.onRecognition?.([...retainedRecognition.values()]) }
        catch (error) { throw new AuditFailure('图片识别结果未能持久保存，已停止检测', { cause: error }) }
      }
    })
    persistenceQueue = persist.catch((error: unknown) => {
      persistenceFailure = error instanceof AuditFailure ? error : new AuditFailure('图片识别结果未能持久保存，已停止检测', { cause: error })
    })
    await persist
  }
  const imageResults = await mapConcurrent(imageAssets, imageConcurrency, options.signal, async (asset, index) => {
    try {
      const visual = await recognize(asset, options, inFlight)
      const result = { asset, visual }
      await recordRecognition(index, result)
      return result
    }
    catch (error) {
      options.signal.throwIfAborted()
      const result = { asset, error }
      if (error instanceof AuditFailure) {
        await recordRecognition(index, result)
        throw error
      }
      await recordRecognition(index, result)
      return result
    }
  })
  const byImage = new Map(imageResults.map(result => [result.asset.id, result]))
  const admitted: Array<{
    readonly assetId: string
    readonly relativePath: string
    readonly part: string
    readonly width?: number
    readonly height?: number
    readonly texts: readonly { readonly text: string; readonly location: string }[]
    readonly observations: readonly Observation[]
  }> = []
  for (const asset of product.assets) {
    options.signal.throwIfAborted()
    if ((asset.unavailableReason !== undefined || asset.kind === 'unsupported')
      && !findings.some(finding => finding.status === 'unchecked' && finding.evidence.assetId === asset.id)) {
      findings.push(unchecked(asset, asset.unavailableReason ?? '不支持该素材格式'))
    }
    if (asset.kind === 'unsupported') continue
    try {
      const imageResult = asset.kind === 'image' ? byImage.get(asset.id) : undefined
      if (imageResult !== undefined && 'error' in imageResult) {
        const error = imageResult.error
        retryable ||= !(error instanceof RecognitionMaterialFailure)
        unreadable.add(asset.id)
        options.onError?.('recognize', error)
        findings.push(unchecked(asset, '图片识别失败，未检查'))
        continue
      }
      const visual = imageResult !== undefined && 'visual' in imageResult ? imageResult.visual : undefined
      if (visual !== undefined) {
        if (visual.uncertain) findings.push(unchecked(asset, '部分区域无法确认是商品内容，请人工看一下'))
        if (!visual.observations.some(observation => observation.scope === 'product')) {
          findings.push(unchecked(asset, '图片里没认出商品内容，请补充素材'))
          continue
        }
      }
      admitted.push({ assetId: asset.id, relativePath: asset.relativePath, part: asset.part,
        ...(asset.width === undefined ? {} : { width: asset.width }), ...(asset.height === undefined ? {} : { height: asset.height }),
        texts: visual === undefined ? asset.texts ?? [] : [{ text: visual.text, location: asset.relativePath }],
        observations: visual?.observations.filter(observation => observation.scope === 'product') ?? [],
      })
    } catch (error) {
      options.signal.throwIfAborted()
      if (error instanceof AuditFailure) throw error
      throw error
    }
  }
  // One unreadable image is reported as unchecked; the product still gets a verdict from everything else.
  let failed = admitted.length === 0
  if (admitted.length > 0) {
    try {
      const userText = JSON.stringify({ product: product.name, coverage: product.coverage, assets: admitted })
      if (userText.length > options.limits.maxTextCharacters) throw new Error('商品文字总量超限')
      const result = assessmentSchema.parse(await completion('assess', COMPLIANCE_ASSESSMENT_INSTRUCTION + '\n规则：' + JSON.stringify(COMPLIANCE_RULES), userText, [], options))
      const discarded: string[] = []
      for (const item of result.findings) {
        try {
          const finding = constrainedFinding(findingSchema.parse(item), product, recognition, options.limits.maxTextCharacters)
          if (finding !== undefined) findings.push(finding)
        } catch (error) {
          // One unverifiable observation is discarded; the verified ones still stand.
          options.onError?.('finding', error)
          discarded.push(discardNote(item, error))
        }
      }
      if (discarded.length > 0) {
        const shown = discarded.slice(0, 3).join('；')
        findings.push(unchecked(undefined, `${discarded.length} 条结论已丢弃，请人工复核：${shown}${discarded.length > 3 ? '等' : ''}`))
      }
    } catch (error) {
      options.signal.throwIfAborted()
      if (error instanceof AuditFailure) throw error
      options.onError?.('assess', error)
      findings.push(unchecked(undefined, '检查未完成，不能判定无问题'))
      failed = true
      retryable = true
    }
  }
  for (const rule of COMPLIANCE_RULES.filter(item => ['price-floor', 'approval-status', 'parameter-accuracy'].includes(item.id))) {
    if (!findings.some(finding => finding.ruleId === rule.id)) findings.push({
      id: randomUUID(), ruleId: rule.id, status: 'needs-evidence', summary: `${rule.label}缺少核验依据`,
      suggestion: rule.action ?? rule.description, evidence: { quote: '', location: '商品资料' },
    })
  }
  for (const coverage of product.coverage.filter(item => item.status !== 'complete')) {
    const part = { title: '标题', main: '主图', sku: 'SKU', detail: '详情' }[coverage.part]
    findings.push(unchecked(undefined, `${part}未完整取得：${coverage.reason ?? '来源内容缺失'}`))
  }
  const unique = new Map(findings.map(finding => [`${finding.ruleId}:${finding.evidence.assetId ?? ''}:${finding.evidence.quote}:${finding.summary}`, finding]))
  const previous = { ...product }
  delete previous.error
  const retained = product.findings.filter(finding => finding.status !== 'unchecked'
    && (failed || finding.evidence.assetId !== undefined && unreadable.has(finding.evidence.assetId)
      || finding.evidence.related?.some(evidence => unreadable.has(evidence.assetId)) === true))
  const successfulRecognition = [...retainedRecognition.values()]
  return { ...previous, state: failed ? 'failed' : 'completed', findings: [...new Map([...retained, ...unique.values()].map(finding => [
    `${finding.ruleId}:${finding.evidence.assetId ?? ''}:${finding.evidence.quote}:${finding.summary}`, finding,
  ])).values()], recognition: successfulRecognition, retryable,
  ...(failed ? { error: '商品检查未完成，请查看未检测项后补查' } : {}) }
}
