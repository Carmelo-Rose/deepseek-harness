/**
 * Multi-view SKU grouping from original photographs, with replayable vision inputs.
 * Unresolved product differences reject the SKU branch without choosing a colour-only fallback.
 * @module @deepseek-ai/dsh-product-pipeline/sku-variants
 */
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import sharp from 'sharp'
import { z } from 'zod'
import type { AttachmentStore, ImageAttachmentRef } from '@deepseek-ai/dsh-attachment'
import { requestClassifierCompletion } from './classifier-completion.ts'
import type { SourceImage } from './prepare.ts'
import type { AngleVisionConfig } from './vision-angle.ts'

/** Persisted SKU grouping instruction revision. */
export const SKU_VARIANT_CLASSIFICATION_VERSION = 'visual-v1' as const

const explanationSchema = z.string().trim().min(1)
const confidenceSchema = z.number().min(0).max(1)
const ungroupedSourceSchema = z.object({
  stem: z.string().min(1), reason: explanationSchema, confidence: confidenceSchema,
}).strict()
const groupSchema = z.object({
  representativeStem: z.string().min(1), memberStems: z.array(z.string().min(1)).min(1),
  label: explanationSchema, evidence: explanationSchema, confidence: confidenceSchema,
}).strict()

/** Validated JSON fields returned by the multi-image SKU classifier. */
export const skuVariantDecisionSchema = z.object({
  groups: z.array(groupSchema).min(1),
  nonIdentifying: z.array(ungroupedSourceSchema),
  excludedDetails: z.array(ungroupedSourceSchema),
  unresolved: z.array(ungroupedSourceSchema),
}).strict()

/** Complete SKU plan stored before rendering any of its representatives. */
export const skuVariantPlanSchema = z.object({
  version: z.literal(SKU_VARIANT_CLASSIFICATION_VERSION),
  groups: z.array(groupSchema.extend({ rank: z.number().int().nonnegative() })).min(1),
  nonIdentifying: z.array(ungroupedSourceSchema),
  excludedDetails: z.array(ungroupedSourceSchema),
}).strict().superRefine((plan, context) => {
  const used = new Set<string>()
  for (const [rank, group] of plan.groups.entries()) {
    if (group.rank !== rank) context.addIssue({ code: 'custom', message: 'SKU group ranks must be contiguous and ordered' })
    if (!group.memberStems.includes(group.representativeStem)) {
      context.addIssue({ code: 'custom', message: 'SKU representative must belong to its group: ' + group.representativeStem })
    }
  }
  for (const stem of planStems(plan)) {
    if (used.has(stem)) context.addIssue({ code: 'custom', message: 'SKU original occurs more than once: ' + stem })
    used.add(stem)
  }
})

/** Source assignments, visible distinguishing evidence, and stable render order. */
export type SkuVariantPlan = z.infer<typeof skuVariantPlanSchema>

/** Exact ordered vision references and text, committed before their HTTP request. */
export interface SkuVariantModelInput {
  readonly model: string
  /** System instruction followed by every user text segment in sent order, separated by blank lines. */
  readonly prompt: string
  readonly classificationVersion: typeof SKU_VARIANT_CLASSIFICATION_VERSION
  readonly sources: readonly {
    readonly stem: string
    readonly sourceHash: string
    readonly referenceImage: ImageAttachmentRef
  }[]
}

/** Frozen classifier settings, original inventory, and durable input admission. */
export interface SkuVariantClassifierOptions {
  readonly sources: readonly SourceImage[]
  readonly config: AngleVisionConfig
  /** Resolved credential; undefined rejects without reading the environment. */
  readonly apiKey: string | undefined
  readonly maxTokens: number
  readonly maxSources: number
  readonly referenceMaxEdge: number
  readonly referenceJpegQuality: number
  readonly attachments: Pick<AttachmentStore, 'saveImage' | 'readImage'>
  readonly signal: AbortSignal
  readonly assertOwnerActive?: () => void
  /** Must resolve only after the input event and every referenced image are durable. */
  readonly onModelInput: (input: SkuVariantModelInput) => Promise<void>
}

/** SKU grouping could not establish a complete set of distinguishable variants. */
export class SkuVariantClassificationFailure extends /* plain-error: package-local error class; no coded public contract. */ Error {
  /** Stable failure requiring a reliable SKU decision before publication. */
  readonly code = 'sku-classification-required' as const

  /**
   * @param reason - failed classification or incomplete source assignment.
   * @param affectedStems - originals requiring a clearer view or explicit review.
   * @param options - underlying read or JSON parsing failure.
   */
  constructor(reason: string, readonly affectedStems: readonly string[], options?: ErrorOptions) {
    super('product-pipeline: SKU variants unavailable: ' + reason
      + '; provide clear whole-product photographs showing each variant\'s colour, logo, pattern and lettering', options)
    this.name = 'SkuVariantClassificationFailure'
  }
}

const INSTRUCTION = `你是商品SKU分款识别器。比较本次全部原图，把同一款商品的不同拍摄角度合并，只输出一个JSON对象，不要Markdown。
SKU按实际商品区别划分：商品底色、Logo颜色、Logo图案、刺绣图案、文字内容或排布、材质纹理或结构有可靠差异就必须分开。底色相同但黄色与蓝色Logo不同也必须是两个SKU。拍摄方向、透视、光照亮暗、折叠和背景变化不是新SKU。不要仅凭平均颜色合并。
每组选择一张完整商品、款式标记清晰可见的正面或斜面图作为representativeStem；不同角度显示相同标记时属于同组。纯色无Logo商品的完整正面可以代表真实素款，不能因为无Logo而排除。
完整背面看不见区分款式的标记、且无法可靠归组时放入nonIdentifying；这种背面本身不能创建新SKU，也不能凭文件名相邻或拍摄顺序强行归组。仅展示局部的特写放入excludedDetails。存在可见款式差异但无法确定是否同款、图像无法辨认、遮挡或其他疑问时放入unresolved，不要猜测或悄悄省略。
每个输入stem必须完整归属且只能归属一次：恰好出现在一个groups.memberStems、nonIdentifying、excludedDetails或unresolved中。同款的重复角度也必须逐张列入该组memberStems，不能因为同款或重复角度省略原图。representativeStem必须在该组memberStems中。所有stem必须逐字使用每张图前紧邻的标识，不要添加扩展名或编造。完成后按完整stem列表逐项核对，全部归属的原图数必须等于输入总数，缺少、重复或无法确定时修正归属或列入unresolved，不能遗漏。
各类confidence都表示当前类别判断与说明正确的把握，取值0到1。groups.confidence表示同款分组及代表图选择正确的把握。nonIdentifying.confidence表示确认该图是缺少可辨区分标记的完整背面或无法归款视角的把握，不是将该图分配给某个SKU的把握；无法归组本身不意味着nonIdentifying类别的置信度低。如果连是否缺少区分标记都看不清，应列入unresolved。excludedDetails.confidence表示确认该图仅为局部特写的把握。unresolved.confidence表示确认该图存在待解决疑问的把握，不能代替解决疑问。
输出字段严格为：{"groups":[{"representativeStem":"原图标识","memberStems":["原图标识"],"label":"款式名称","evidence":"区分本组与其他款的可见特征及同款多角度依据","confidence":0.0}],"nonIdentifying":[{"stem":"原图标识","reason":"背面无法看见区分标记","confidence":0.0}],"excludedDetails":[{"stem":"原图标识","reason":"局部特写","confidence":0.0}],"unresolved":[{"stem":"原图标识","reason":"需要确认的具体区别","confidence":0.0}]}。`

function planStems(plan: Pick<SkuVariantPlan, 'groups' | 'nonIdentifying' | 'excludedDetails'>): string[] {
  return [...plan.groups.flatMap(group => group.memberStems),
    ...plan.nonIdentifying.map(source => source.stem), ...plan.excludedDetails.map(source => source.stem)]
}

/**
 * Verify that a parsed or restored plan accounts for every original exactly once.
 * @param plan - schema-validated plan.
 * @param sources - complete frozen article-original inventory.
 * @throws SkuVariantClassificationFailure when an original is missing, repeated, or unknown.
 */
export function assertSkuVariantPlanSources(plan: SkuVariantPlan, sources: readonly Pick<SourceImage, 'stem'>[]): void {
  const expected = new Set(sources.map(source => source.stem))
  const actual = planStems(plan)
  const seen = new Set<string>()
  const invalid = actual.filter((stem) => {
    const invalid = !expected.has(stem) || seen.has(stem)
    seen.add(stem)
    return invalid
  })
  const missing = [...expected].filter(stem => !seen.has(stem))
  if (invalid.length > 0 || missing.length > 0) {
    throw new SkuVariantClassificationFailure('original assignments are missing, repeated or unknown: '
      + [...new Set([...invalid, ...missing])].join(', '), [...new Set([...invalid, ...missing])])
  }
}

/**
 * Compare all supplied originals in one vision request and produce a complete SKU plan.
 * References are read from admitted attachments; the input callback commits their order and
 * exact prompt before any HTTP request. Disabled or unavailable vision, low confidence,
 * unresolved variants and incomplete assignments reject without a colour-only fallback.
 * Attachment and event persistence failures propagate, and caller cancellation remains aborted.
 * @param input - frozen original inventory, deployment limits, credentials and durable recorder.
 * @returns validated variants ordered by their earliest original, with ranks starting at zero.
 */
export async function classifySkuVariants(input: SkuVariantClassifierOptions): Promise<SkuVariantPlan> {
  const { sources, config, signal } = input
  const stems = sources.map(source => source.stem)
  signal.throwIfAborted()
  if (!config.enabled) throw new SkuVariantClassificationFailure('enable source vision for SKU classification', stems)
  if (!input.apiKey) throw new SkuVariantClassificationFailure('configure ' + config.apiKeyEnv, stems)
  if (sources.length === 0) throw new SkuVariantClassificationFailure('no article originals were supplied', stems)
  if (sources.length > input.maxSources) {
    throw new SkuVariantClassificationFailure(`original count ${sources.length} exceeds skuVisionMaxImages `
      + `${input.maxSources}; raise that limit or submit a smaller complete set`, stems)
  }
  const references: SkuVariantModelInput['sources'][number][] = []
  const images: {
    readonly label: string
    readonly image: { readonly type: 'image_url'; readonly image_url: { readonly url: string } }
  }[] = []
  for (const [index, source] of sources.entries()) {
    signal.throwIfAborted()
    input.assertOwnerActive?.()
    let original: Buffer
    try { original = await readFile(source.path) }
    catch (error: unknown) {
      signal.throwIfAborted()
      throw new SkuVariantClassificationFailure('cannot read original ' + source.name, [source.stem], { cause: error })
    }
    if (createHash('sha256').update(original).digest('hex') !== source.hash) {
      throw new SkuVariantClassificationFailure('original changed since admission: ' + source.name, [source.stem])
    }
    let jpeg: Buffer
    try {
      jpeg = await sharp(original).rotate().resize(input.referenceMaxEdge, input.referenceMaxEdge, {
        fit: 'inside', withoutEnlargement: true,
      }).flatten({ background: '#ffffff' }).jpeg({ quality: input.referenceJpegQuality }).toBuffer()
    } catch (error: unknown) {
      signal.throwIfAborted()
      throw new SkuVariantClassificationFailure('cannot decode original ' + source.name, [source.stem], { cause: error })
    }
    const ref = await input.attachments.saveImage({ data: jpeg, mediaType: 'image/jpeg', name: source.name })
    const stored = await input.attachments.readImage(ref, signal)
    references.push({ stem: source.stem, sourceHash: source.hash, referenceImage: stored.ref })
    images.push({
      label: `第${index + 1}/${sources.length}张原图，stem=` + JSON.stringify(source.stem)
        + '。紧随本标识的图片仅对应此stem。',
      image: { type: 'image_url', image_url: {
        url: 'data:' + stored.ref.mediaType + ';base64,' + Buffer.from(stored.data).toString('base64'),
      } },
    })
  }
  const userText = `本次输入共${sources.length}张原图，每张图片前紧邻的文字给出其唯一stem。完整stem列表：`
    + JSON.stringify(stems) + '。输出前逐项核对每个stem恰好归属一次；同款的所有角度都必须列出。'
  const content: ({ readonly type: 'text'; readonly text: string } | (typeof images)[number]['image'])[] = [
    { type: 'text', text: userText },
    ...images.flatMap(({ label, image }) => [{ type: 'text' as const, text: label }, image]),
  ]
  const prompt = [INSTRUCTION, userText, ...images.map(image => image.label)].join('\n\n')
  signal.throwIfAborted()
  input.assertOwnerActive?.()
  await input.onModelInput({ model: config.model, prompt,
    classificationVersion: SKU_VARIANT_CLASSIFICATION_VERSION, sources: references })
  signal.throwIfAborted()
  input.assertOwnerActive?.()
  const completion = await requestClassifierCompletion(config, input.apiKey, input.maxTokens, [
    { role: 'system', content: INSTRUCTION },
    { role: 'user', content },
  ], signal)
  if ('failure' in completion) throw new SkuVariantClassificationFailure('vision ' + completion.failure, stems)
  let value: unknown
  try { value = JSON.parse(completion.text) }
  catch (error: unknown) {
    throw new SkuVariantClassificationFailure('vision returned invalid JSON', stems, { cause: error })
  }
  const result = skuVariantDecisionSchema.safeParse(value)
  if (!result.success) throw new SkuVariantClassificationFailure('vision returned invalid SKU fields: ' + result.error.message, stems)
  const decision = result.data
  if (decision.unresolved.length > 0) {
    throw new SkuVariantClassificationFailure(decision.unresolved.map(source => source.stem + ': ' + source.reason).join('; '),
      decision.unresolved.map(source => source.stem))
  }
  const lowConfidence = [...decision.groups.filter(group => group.confidence < config.minConfidence)
    .flatMap(group => group.memberStems), ...[...decision.nonIdentifying, ...decision.excludedDetails]
    .filter(source => source.confidence < config.minConfidence).map(source => source.stem)]
  if (lowConfidence.length > 0) {
    throw new SkuVariantClassificationFailure('vision confidence is below the configured threshold: '
      + lowConfidence.join(', '), lowConfidence)
  }
  const order = new Map(stems.map((stem, index) => [stem, index]))
  const groups = [...decision.groups].sort((first, second) =>
    Math.min(...first.memberStems.map(stem => order.get(stem) ?? Number.POSITIVE_INFINITY))
    - Math.min(...second.memberStems.map(stem => order.get(stem) ?? Number.POSITIVE_INFINITY)))
    .map((group, rank) => ({ ...group, rank }))
  const plan = skuVariantPlanSchema.safeParse({ version: SKU_VARIANT_CLASSIFICATION_VERSION, groups,
    nonIdentifying: decision.nonIdentifying, excludedDetails: decision.excludedDetails })
  if (!plan.success) throw new SkuVariantClassificationFailure('vision returned inconsistent SKU assignments: ' + plan.error.message, stems)
  assertSkuVariantPlanSources(plan.data, sources)
  return plan.data
}
