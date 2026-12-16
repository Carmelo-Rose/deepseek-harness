/** Source identities, cross-colour view selection and ambiguous views. */
import { createHash } from 'node:crypto'
import sharp from 'sharp'
import { expect, it } from 'vitest'
import { classifySources } from '../src/classify.ts'
import { colorCatalog, colorVersion, productColorsSchema } from '../src/colors.ts'
import type { PreparedArticleSource } from '../src/prepare.ts'

async function shoot(extra = false) {
  const prepared: PreparedArticleSource[] = []
  for (const [index, stem] of ['black-front', 'black-side', 'black-back', 'cream-front', 'cream-side', 'gray-front',
    ...(extra ? ['gray-oblique'] : [])].entries()) {
    const lightness = stem.startsWith('black') ? 10 : stem.startsWith('cream') ? 90 : 50
    const foreground = await sharp({ create: { width: 64, height: 64, channels: 4,
      background: { r: lightness, g: lightness, b: lightness, alpha: 1 } } }).png().toBuffer()
    prepared.push({
      source: { name: stem + '.jpg', stem, size: 100, path: stem, mtimeMs: index,
        hash: createHash('sha256').update(stem).digest('hex') },
      foreground, skuForeground: foreground, master: stem,
      metric: { lab: [lightness, 0, 0], coverage: 0.5, edgeRatio: 0, box: { left: 0.1, top: 0.1, width: 0.8, height: 0.8 } },
    })
  }
  const classification = classifySources(prepared.map(item => ({ path: item.master, metric: item.metric })))
  const article = prepared.map(item => item.source)
  const catalog = await colorCatalog({ prepared, classification, article, namedDetails: [], warnings: [] })
  const primary = colorVersion(article.filter(item => item.stem.startsWith('cream')))
  return { catalog, primary, article }
}

it('uses two same-colour angles and borrows structure only for the missing back', async () => {
  const { catalog, primary } = await shoot()
  const frames = catalog.plan({ version: catalog.version, primary, overrides: [] })
  expect(frames.map(frame => frame.structure.stem)).toEqual(['cream-front', 'cream-side', 'black-back'])
  expect(frames.filter(frame => frame.color).map(frame => frame.target.stem)).toEqual(['black-back'])
  expect(frames[2]?.color?.stem).toMatch(/^cream-/u)
})

it('retains a fourth uncertain view and an independent single-frame override', async () => {
  const { catalog, primary, article } = await shoot(true)
  expect(catalog.plan({ version: catalog.version, primary, overrides: [] })).toHaveLength(4)
  const selection = { version: catalog.version, overrides: [{ target: 'main:black-front', color: primary }] }
  const plan = catalog.plan(selection)
  expect(plan).toHaveLength(7)
  expect(plan.filter(frame => frame.structure !== frame.target).map(frame => frame.structure.stem)).toEqual(['cream-front'])
  expect(catalog.plan(selection, ['black-front'])).toHaveLength(1)
  expect(colorVersion([...article].reverse())).toBe(catalog.version)
  expect(colorVersion(article.slice(1))).not.toBe(catalog.version)
  expect(() => catalog.resolve('stale')).toThrow()
  expect(productColorsSchema.safeParse({ ...selection, overrides: [...selection.overrides, ...selection.overrides] }).success).toBe(false)
})
