/** Resolve source-bound colour choices independently of output filenames and classifier ranks. */
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { writeFileAtomic } from '@deepseek-ai/dsh-atomic-write'
import sharp from 'sharp'
import { z } from 'zod'
import type { PrepareResult, PreparedArticleSource, SourceImage } from './prepare.ts'
import { isFullArticleShot } from './classify.ts'
import type { ColorGroup } from './classify.ts'
import type { ProductColors } from './types.ts'

const digest = z.string().regex(/^[a-f0-9]{32}$/u)
/** Validated tool and queue data. A target may have only one override. */
export const productColorsSchema = z.object({
  version: digest, primary: digest.optional(),
  overrides: z.array(z.object({
    target: z.string().regex(/^(?:main:.+|sku:[1-9]\d*|images:\d{2})$/u), color: digest,
  }).strict()).readonly(),
}).strict().refine(value => (value.primary !== undefined || value.overrides.length > 0)
  && new Set(value.overrides.map(item => item.target)).size === value.overrides.length)

function identity(value: object): string {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex').slice(0, 32)
}

/**
 * Compute an order-independent identity for one source inventory.
 * @param sources - exact source manifest.
 * @returns order-independent inventory identity.
 */
export function colorVersion(sources: readonly Pick<SourceImage, 'name' | 'hash'>[]): string {
  return identity(sources.map(source => JSON.stringify([source.name, source.hash])).sort())
}

/** Independent output position, same-view photograph and optional target colour photograph. */
export interface MainColorFrame {
  readonly target: SourceImage
  readonly structure: SourceImage
  readonly color?: SourceImage
}

async function signature(item: PreparedArticleSource) {
  const { box } = item.metric
  const pixels = await sharp(item.foreground).trim({ threshold: 8 }).resize(48, 48, { fit: 'fill' }).ensureAlpha().raw().toBuffer()
  const edges = new Set<number>()
  const mask = new Set<number>()
  for (let i = 0; i < pixels.length; i += 4) {
    if ((pixels[i + 3] ?? 0) < 128) continue
    mask.add(i)
    for (const step of [4, 192]) {
      if (step === 4 && (i + 4) % 192 === 0) continue
      if ((pixels[i + step + 3] ?? 0) < 128) continue
      const delta = (pixels[i + step + 1] ?? 0) - (pixels[i + 1] ?? 0)
      if (Math.abs(delta) >= 16) edges.add(i * 10 + (step === 4 ? 2 : 0) + Number(delta > 0))
    }
  }
  return { mask, edges, ratio: box.width / box.height, item }
}

type Signature = Awaited<ReturnType<typeof signature>>

function overlap(a: Set<number>, b: Set<number>): number {
  let common = 0
  for (const key of a) if (b.has(key)) common++
  return common / Math.max(1, a.size + b.size - common)
}

function viewLabel(stem: string): string | undefined {
  if (/斜|oblique|diagonal|quarter|45°/iu.test(stem)) return 'uncertain:' + stem
  const label = /(?:^|[_ .-])(front|back|rear|left|right|side|top|bottom|angle-?\d+|slot-?\d+)$/iu.exec(stem)?.[1]
    ?? /(左斜侧面|右斜侧面|斜侧面|左侧面|右侧面|正面|背面|侧面|俯视|仰视|左斜视角|右斜视角)$/u.exec(stem)?.[1]
  return label?.toLowerCase()
}

function sameView(a: Signature, b: Signature): boolean {
  const first = viewLabel(a.item.source.stem)
  const second = viewLabel(b.item.source.stem)
  if (first?.startsWith('uncertain:') || second?.startsWith('uncertain:')) return false
  if (first && second && first !== second) return false
  if (a.item.source.hash === b.item.source.hash) return true
  if (first && first === second && Math.abs(Math.log(a.ratio / b.ratio)) < 0.08 && overlap(a.mask, b.mask) > 0.93) return true
  // A symmetric outline alone cannot distinguish a front from a back.
  return Math.abs(Math.log(a.ratio / b.ratio)) < 0.04 && overlap(a.mask, b.mask) > 0.965
    && Math.min(a.edges.size, b.edges.size) >= 24 && overlap(a.edges, b.edges) > 0.65
}

/** One matched colour group with its representative and member photographs. */
interface ColorCatalogGroup {
  readonly id: string
  readonly group: ColorGroup
  readonly representative: PreparedArticleSource
  readonly members: readonly PreparedArticleSource[]
}

/** Colour groups, view clusters and selection resolvers for one prepared product. */
interface ColorCatalog {
  readonly version: string
  readonly groups: readonly ColorCatalogGroup[]
  readonly views: readonly (readonly PreparedArticleSource[])[]
  readonly plan: (selection: ProductColors, onlyMain?: readonly string[]) => MainColorFrame[]
  readonly resolve: (id: string) => ColorCatalogGroup
}

/**
 * Group only mutually matching views, across categories. Uncertain views remain separate.
 * @param prepared - complete local preparation.
 * @returns colour groups, view groups and selection resolvers for this source set.
 */
export async function colorCatalog(prepared: PrepareResult): Promise<ColorCatalog> {
  if (prepared.warnings.length > 0) throw /* plain-error: colorCatalog throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('部分原图抠图失败，请重试后再指定颜色')
  const version = colorVersion([...prepared.article, ...prepared.namedDetails])
  const frames = prepared.prepared.filter(item => isFullArticleShot(item.metric))
  const groups = prepared.classification.colors.map((group) => {
    const members = frames.filter(item => group.members.some(member => member.path === item.master))
    const representative = members.find(item => item.master === group.representative.path)
    if (!representative) throw /* plain-error: colorCatalog throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('颜色代表图不可用，请重新选择')
    return { id: colorVersion(members.map(item => item.source)), group, representative, members }
  })
  if (!groups.length) throw /* plain-error: colorCatalog throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('未找到整件商品实拍图')
  const views: Signature[][] = []
  for (const frame of frames) {
    const next = await signature(frame)
    const matches = views.filter(view => view.every(member => sameView(member, next)))
    if (matches.length === 1 && matches[0]) matches[0].push(next)
    else views.push([next])
  }
  function resolve(id: string) {
    const group = groups.find(candidate => candidate.id === id)
    if (!group) throw /* plain-error: resolve throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('实拍分组已变化，请重新指定颜色')
    return group
  }
  function plan(selection: ProductColors, onlyMain?: readonly string[]): MainColorFrame[] {
    if (selection.version !== version) throw /* plain-error: plan throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('原图已变化，请重新指定颜色')
    const selected = new Map(selection.overrides.map(entry => [entry.target, entry.color]))
    const result: MainColorFrame[] = []
    for (const view of views) {
      const positions = view.map(entry => entry.item)
      let targets = positions
      if (onlyMain?.length) {
        targets = positions.filter(item => onlyMain.includes(item.source.stem))
      } else if (selection.primary) {
        targets = positions.filter((item, index) => index === 0 || selected.has('main:' + item.source.stem))
      }
      for (const target of targets) {
        const id = selected.get('main:' + target.source.stem) ?? selection.primary
        const group = id ? resolve(id) : undefined
        const exact = group?.members.includes(target) ? target : positions.find(item => group?.members.includes(item))
        result.push({ target: target.source, structure: (exact ?? target).source,
          ...(group && !exact ? { color: group.representative.source } : {}) })
      }
    }
    if (onlyMain?.some(stem => !result.some(item => item.target.stem === stem))) throw /* plain-error: plan throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('指定的主图位置不可用')
    return result
  }
  return { version, groups, views: views.map(view => view.map(({ item }) => item)), plan, resolve }
}

/** Identify an exact photograph separately from legacy colour groups.
 * @param source - entry from the authorized source manifest.
 * @returns opaque per-photo choice identifier.
 */
export function photoColorId(source: SourceImage): string {
  return identity(['photo', source.name, source.hash])
}

/** Bind a main image to its own view and the operator's exact colour reference.
 * @param article - main positions in camera order.
 * @param overrides - selected photo identifiers by output.
 * @param photos - authenticated original photographs.
 * @param onlyMain - optional retry positions.
 * @returns one frame per requested position.
 */
export function photoColorFrames(
  article: readonly SourceImage[], overrides: ReadonlyMap<string, string>,
  photos: ReadonlyMap<string, SourceImage>, onlyMain?: readonly string[],
): MainColorFrame[] {
  const targets = article.filter(item => !onlyMain?.length || onlyMain.includes(item.stem))
  if (onlyMain?.some(stem => !targets.some(item => item.stem === stem))) throw /* plain-error: photoColorFrames throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('指定的主图位置不可用')
  return targets.map((target) => {
    const id = overrides.get('main:' + target.stem)
    if (!id) return { target, structure: target }
    const color = photos.get(id)
    if (!color) throw /* plain-error: photoColorFrames throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('原图已变化，请重新指定颜色')
    return { target, structure: target, color }
  })
}

/** Render a picker preview without calling the cutout service.
 * @param original - bytes hashed for the source inventory.
 * @returns compact JPEG data URL.
 */
export async function colorThumbnail(original: Buffer): Promise<string> {
  const bytes = await sharp(original).rotate().resize(112, 112, { fit: 'contain', background: 'white' }).jpeg().toBuffer()
  return 'data:image/jpeg;base64,' + bytes.toString('base64')
}

const framePlan = z.object({
  version: digest,
  frames: z.array(z.object({ target: z.string(), structure: z.string(), color: z.string().optional() }).strict()).min(1),
}).strict()

/**
 * Freeze output positions before submitting any vendor task. Only current manifest entries can supply paths.
 * @param root - job-owned staging folder.
 * @param sources - currently readable originals.
 * @param version - operator-confirmed source inventory.
 * @param create - resolve angles on first execution.
 * @returns bindings to the original job's output positions, including during recovery.
 */
export async function frozenColorFrames(
  root: string, sources: readonly SourceImage[], version: string, create: () => Promise<MainColorFrame[]>,
): Promise<MainColorFrame[]> {
  if (colorVersion(sources) !== version) throw /* plain-error: frozenColorFrames throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('原图已变化，请重新指定颜色')
  const file = path.join(root, '.color-frames.json')
  let saved: string
  try {
    saved = await readFile(file, 'utf8')
  } catch (error) {
    if (!(error instanceof Error && 'code' in error && error.code === 'ENOENT')) throw error
    const frames = (await create()).map(frame => ({
      target: frame.target.name, structure: frame.structure.name, color: frame.color?.name,
    }))
    saved = JSON.stringify(framePlan.parse({ version, frames }))
    await writeFileAtomic(file, saved, { mode: 0o600 })
  }
  const plan = framePlan.parse(JSON.parse(saved))
  if (plan.version !== version || new Set(plan.frames.map(frame => frame.target)).size !== plan.frames.length) {
    throw /* plain-error: frozenColorFrames throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('主图恢复记录与原图不一致')
  }
  const resolve = (name: string, allowDetail = false) => {
    const source = sources.find(item => item.name === name)
    if (!source || (!allowDetail && /^x_\d+$/iu.test(source.stem))) throw /* plain-error: resolve throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('主图参考素材已失效')
    return source
  }
  return plan.frames.map(item => ({ target: resolve(item.target), structure: resolve(item.structure),
    ...(item.color ? { color: resolve(item.color, true) } : {}) }))
}
