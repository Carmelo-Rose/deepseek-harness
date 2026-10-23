/** Logged visual recognition followed by product-context business-rule assessment. */
import { createHash, randomUUID } from 'node:crypto'
import sharp from 'sharp'
import { z } from 'zod'
import type { FileAttachmentRef } from '@deepseek-ai/dsh-attachment/types'
import type { ComplianceMaterialIO } from './materials.ts'
import {
  COMPLIANCE_ASSESSMENT_INSTRUCTION, COMPLIANCE_RECOGNITION_INSTRUCTION,
  COMPLIANCE_RULES, RULES_VERSION,
} from './rules.ts'
import type {
  ComplianceAsset, ComplianceBox, ComplianceFinding, ComplianceLimits, ComplianceProduct,
} from './types.ts'

const boxSchema = z.object({
  x: z.number().nonnegative(), y: z.number().nonnegative(), width: z.number().positive(), height: z.number().positive(),
})
const OBSERVATION_KINDS = ['brand', 'logo', 'person', 'layout', 'text', 'other'] as const
type ObservationKind = typeof OBSERVATION_KINDS[number]
/** One visible fact; a malformed or null box loses its coordinates, never the observation. */
interface Observation { readonly kind: ObservationKind; readonly description: string; readonly box?: ComplianceBox }
const looseBox = z.unknown().optional().transform(value => boxSchema.safeParse(value).data)
const observationSchema = z.object({
  kind: z.string().transform((kind): ObservationKind => OBSERVATION_KINDS.find(item => item === kind) ?? 'other'),
  description: z.string(), box: looseBox,
})
// Observations are validated one by one: a single malformed entry is dropped, not the whole image.
const recognitionSchema = z.object({
  text: z.string().catch(''),
  observations: z.array(z.unknown()).max(1000).transform(items => items.flatMap((item): Observation[] => {
    const parsed = observationSchema.safeParse(item)
    if (!parsed.success) return []
    const { box, ...rest } = parsed.data
    return [box === undefined ? rest : { ...rest, box }]
  })),
})
const findingSchema = z.object({
  ruleId: z.string().refine(id => COMPLIANCE_RULES.some(rule => rule.id === id)),
  status: z.enum(['issue', 'suspected', 'needs-evidence']),
  // Models write null as a string or name the file instead of its id; both are resolved against the product.
  assetId: z.string().nullish().transform(value => value === undefined || value === null || value === 'null' || value === '' ? null : value),
  quote: z.string().catch(''), location: z.string().catch(''), summary: z.string(), suggestion: z.string().catch(''), box: looseBox,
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
  readonly text: string
  readonly observations: readonly Observation[]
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

class AuditFailure extends Error {}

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
  const thinking = disableThinking === true ? { type: 'disabled' as const } : undefined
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
      ...(input.thinking === undefined ? {} : { thinking: input.thinking }), messages: [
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

async function recognize(asset: ComplianceAsset, options: ComplianceDetectorOptions): Promise<ComplianceCachedRecognition> {
  if (asset.file === undefined || asset.width === undefined || asset.height === undefined) throw new Error('图片引用或尺寸缺失')
  const key = createHash('sha256').update(JSON.stringify({ file: asset.file.attachmentId, model: options.model.model,
    baseUrl: options.model.baseUrl, width: options.limits.tileWidth, height: options.limits.tileHeight,
    overlap: options.limits.tileOverlap, prompt: COMPLIANCE_RECOGNITION_INSTRUCTION })).digest('hex')
  const cached = options.cache.get(key)
  if (cached !== undefined) return cached
  const bytes = await options.io.readFile(asset.file, options.signal)
  const rotated = sharp(bytes, { limitInputPixels: options.limits.maxImagePixels }).rotate()
  const original = await rotated.toBuffer()
  const text: string[] = []
  const observations: Observation[] = []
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
    text.push(answer.text)
    for (const { box: reported, ...observation } of answer.observations) {
      // A slightly oversized box still locates the observation; only the coordinates are clipped.
      const clipped = reported === undefined ? undefined : clipBox(reported, box.width, box.height)
      observations.push({
        ...observation,
        ...(clipped === undefined ? {} : { box: { ...clipped, x: clipped.x + box.x, y: clipped.y + box.y } }),
      })
    }
  }
  const value = { text: [...new Set(text)].join('\n'), observations }
  options.cache.set(key, value)
  return value
}

/**
 * Accept a quote when it, or one of its quoted or punctuation-separated fragments of four or more characters,
 * appears in the source; models paraphrase around the words they cite.
 * @param quote - text the model cites as evidence.
 * @param sources - recognized or captured text it must come from.
 * @returns whether the cited words exist in the material.
 */
function grounded(quote: string, sources: readonly string[]): boolean {
  const normalize = (value: string): string => value.replace(/[\s\p{P}\p{S}]/gu, '').toLowerCase()
  const haystack = normalize(sources.join('\n'))
  const whole = normalize(quote)
  if (whole !== '' && haystack.includes(whole)) return true
  return quote.split(/[\s\p{P}\p{S}]+/u).map(normalize).some(fragment => fragment.length >= 4 && haystack.includes(fragment))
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
  if (candidate.ruleId === 'other-brand' && candidate.quote.trim() !== '' && ownedBrandOnly(candidate.quote)) return undefined
  const asset = product.assets.find(item => item.id === candidate.assetId || item.relativePath === candidate.assetId)
  if (candidate.assetId !== null && asset === undefined) throw new Error('问题引用了不存在的素材')
  if (asset === undefined && (candidate.status !== 'needs-evidence' || candidate.quote !== '')) throw new Error('问题没有可定位的素材')
  if (asset?.kind === 'unsupported') throw new Error('问题引用了未检查的素材')
  const textLocation = asset?.kind === 'text' && candidate.quote !== ''
    ? textEvidenceLocation(asset, candidate.quote, maxTextCharacters) : undefined
  if (asset?.kind === 'text' && candidate.quote !== '' && textLocation === undefined) throw new Error('问题原文未在素材中找到')
  const known = asset === undefined ? undefined : recognition.get(asset.id)
  if (asset?.kind === 'image' && (known === undefined || (candidate.quote !== ''
    && !grounded(candidate.quote, [known.text, ...known.observations.map(item => item.description)])))) throw new Error('图片问题未在识别观察中找到')
  // Only coordinates that came from a recorded observation are kept; any other box is dropped, not the finding.
  const box = candidate.box !== undefined && asset?.kind === 'image' && known?.observations.some(item =>
    item.box !== undefined && JSON.stringify(item.box) === JSON.stringify(candidate.box)) ? candidate.box : undefined
  const rule = COMPLIANCE_RULES.find(item => item.id === candidate.ruleId)
  const status = rule?.requiredEvidence === 'business-record' ? 'needs-evidence'
    : rule?.requiredEvidence === 'logo-standard' ? 'suspected'
      : asset?.part === 'unclassified' && ['logo-presence-position', 'page-code'].includes(candidate.ruleId) ? 'suspected' : candidate.status
  const location = asset?.kind === 'text'
    ? `${asset.relativePath} · ${textLocation ?? candidate.location}`
    : asset?.relativePath ?? '商品资料'
  return {
    id: randomUUID(), ruleId: candidate.ruleId, status, summary: candidate.summary, suggestion: candidate.suggestion,
    evidence: { ...(asset === undefined ? {} : { assetId: asset.id }), quote: candidate.quote, location,
      ...(box === undefined ? {} : { box }) },
  }
}

/**
 * Inspect retained material with reusable visual recognition and fresh product-context decisions.
 * @param product - One product and the exact selected evidence.
 * @param options - Model configuration, audit commits, operation limits and cancellation.
 * @returns The completed or visibly failed product, retaining unchecked observations.
 */
export async function inspectProduct(product: ComplianceProduct, options: ComplianceDetectorOptions): Promise<ComplianceProduct> {
  options.signal.throwIfAborted()
  const findings: ComplianceFinding[] = product.findings.filter(finding => finding.status === 'unchecked'
    && product.assets.some(asset => asset.id === finding.evidence.assetId && asset.unavailableReason !== undefined))
  const recognition = new Map<string, ComplianceCachedRecognition>()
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
      const visual = asset.kind === 'image' ? await recognize(asset, options) : undefined
      if (visual !== undefined) recognition.set(asset.id, visual)
      admitted.push({ assetId: asset.id, relativePath: asset.relativePath, part: asset.part,
        ...(asset.width === undefined ? {} : { width: asset.width }), ...(asset.height === undefined ? {} : { height: asset.height }),
        texts: visual === undefined ? asset.texts ?? [] : [{ text: visual.text, location: asset.relativePath }],
        observations: visual?.observations ?? [],
      })
    } catch (error) {
      options.signal.throwIfAborted()
      if (error instanceof AuditFailure) throw error
      options.onError?.('recognize', error)
      findings.push(unchecked(asset, '图片识别失败或返回内容无法校验，该图片未完成检查'))
    }
  }
  // One unreadable image is reported as unchecked; the product still gets a verdict from everything else.
  let failed = admitted.length === 0
  if (admitted.length > 0) {
    try {
      const userText = JSON.stringify({ product: product.name, coverage: product.coverage, assets: admitted })
      if (userText.length > options.limits.maxTextCharacters) throw new Error('商品文字总量超限')
      const result = assessmentSchema.parse(await completion('assess', COMPLIANCE_ASSESSMENT_INSTRUCTION + '\n规则：' + JSON.stringify(COMPLIANCE_RULES), userText, [], options))
      let dropped = 0
      for (const item of result.findings) {
        try {
          const finding = constrainedFinding(findingSchema.parse(item), product, recognition, options.limits.maxTextCharacters)
          if (finding !== undefined) findings.push(finding)
        } catch (error) {
          // One unverifiable observation is discarded; the verified ones still stand.
          options.onError?.('finding', error)
          dropped += 1
        }
      }
      if (dropped > 0) findings.push(unchecked(undefined, `有 ${dropped} 条模型结论在素材中找不到对应原文或位置，已丢弃，相关内容请人工复核`))
    } catch (error) {
      options.signal.throwIfAborted()
      if (error instanceof AuditFailure) throw error
      options.onError?.('assess', error)
      findings.push(unchecked(undefined, '模型检查未完成或证据无法定位，不能据此判断无问题'))
      failed = true
    }
  }
  for (const rule of COMPLIANCE_RULES.filter(item => ['price-floor', 'approval-status', 'parameter-accuracy'].includes(item.id))) {
    if (!findings.some(finding => finding.ruleId === rule.id)) findings.push({
      id: randomUUID(), ruleId: rule.id, status: 'needs-evidence', summary: `${rule.label}缺少核验依据`,
      suggestion: rule.description, evidence: { quote: '', location: '商品资料' },
    })
  }
  for (const coverage of product.coverage.filter(item => item.status !== 'complete')) {
    const part = { title: '标题', main: '主图', sku: 'SKU', detail: '详情' }[coverage.part]
    findings.push(unchecked(undefined, `${part}未完整取得：${coverage.reason ?? '来源内容缺失'}`))
  }
  const unique = new Map(findings.map(finding => [`${finding.ruleId}:${finding.evidence.assetId ?? ''}:${finding.evidence.quote}:${finding.summary}`, finding]))
  const previous = { ...product }
  delete previous.error
  return { ...previous, state: failed ? 'failed' : 'completed', findings: [...unique.values()],
    ...(failed ? { error: '商品检查未完成，请查看未检测项后补查' } : {}) }
}
