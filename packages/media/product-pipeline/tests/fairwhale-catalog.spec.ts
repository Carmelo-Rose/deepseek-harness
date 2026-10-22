import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import sharp from 'sharp'
import { EMPTY_PRODUCT_PARAMETERS, layoutProductParameters } from '../src/parameters.ts'
import { listProductTemplates, loadProductTemplate, validateTemplateBundle } from '../src/template.ts'

const root = fileURLToPath(new URL('../templates/', import.meta.url))

it('provides all nine Fairwhale hat pages in the enlarged preview', async () => {
  const templates = await listProductTemplates(root)
  const hat = templates.find(template => template.workflowId === 'hat-fairwhale-v1')
  expect(hat?.previews).toHaveLength(9)
  for (let index = 0; index < 9; index++) {
    const file = index === 0 ? 'preview.jpg' : `preview-${String(index + 1).padStart(2, '0')}.jpg`
    const bytes = await readFile(join(root, 'hat-fairwhale-v1', file))
    expect(hat?.previews[index]).toBe(`data:image/jpeg;base64,${bytes.toString('base64')}`)
  }
})

it('maps all nine Fairwhale hat pages to their workbook anchors and original wording', async () => {
  const bundle = join(root, 'hat-fairwhale-v1')
  const manifest = await validateTemplateBundle(bundle, 'hat-fairwhale-v1')
  const template = await loadProductTemplate(bundle)
  const digest = (data: Buffer | string): string => createHash('sha256').update(data).digest('hex')
  const bytes = await readFile(join(bundle, 'source-map.json'))
  const source = JSON.parse(bytes.toString('utf8')) as {
    pages: Array<{
      slot: string
      imageCell: string
      promptCell: string | null
      relationshipId: string
      mediaPart: string
      anchor: { col: number; row: number }
      asset: string
      width: number
      height: number
      kind: string
      sha256: string
      originalSha256: string
      originalPrompt: string | null
      promptSha256: string | null
    }>
  }
  expect(manifest.files['source-map.json']?.sha256).toBe(digest(bytes))
  expect(source).toMatchObject({ workbook: '平面AI模版提示词库2.xlsx',
    workbookSha256: '6c5546470d6debf136d009f320ced56a755567c1baeec46bcb387a705371b72b',
    sheet: '周强', row: 2, template: '7.马克华菲-帽子',
    worksheetPart: 'xl/worksheets/sheet1.xml', drawingPart: 'xl/drawings/drawing1.xml' })
  expect(source.pages.map(page => [page.slot, page.width, page.height, page.kind])).toEqual(template.detail?.slots)
  const media = [5, 10, 16, 12, 7, 1, 3, 14, 9]
  expect(source.pages).toHaveLength(media.length)
  for (const [index, page] of source.pages.entries()) {
    const col = 3 + index * 2
    expect(page).toMatchObject({ slot: String(index + 1).padStart(2, '0'),
      imageCell: `${String.fromCharCode(65 + col)}2`,
      promptCell: index === 8 ? null : `${String.fromCharCode(66 + col)}2`,
      relationshipId: `rId${media[index]}`, mediaPart: `xl/media/image${media[index]}.jpeg`,
      anchor: { col, row: 1 }, asset: `source-${page.slot}.png` })
    const asset = await readFile(join(bundle, page.asset))
    expect(page.sha256).toBe(digest(asset))
    expect(page.originalSha256).toMatch(/^[\da-f]{64}$/u)
    expect(await sharp(asset).metadata()).toMatchObject({ width: page.width, height: page.height })
    if (index === 8) {
      expect([page.originalPrompt, page.promptSha256]).toEqual([null, null])
    } else {
      expect(page.originalPrompt).toBeTypeOf('string')
      expect(page.originalPrompt?.length).toBeGreaterThan(0)
      expect(page.promptSha256).toBe(digest(page.originalPrompt!))
    }
  }
})

it.each([
  ['hat-fairwhale-v1', 'stable', 7],
  ['scarf-fairwhale-experimental-v1', 'beta', 8],
] as const)('lists %s in its release group with a mandatory blank parameter card', async (id, release, paidCount) => {
  await validateTemplateBundle(join(root, id), id)
  const templates = await listProductTemplates(root)
  expect(templates.find(template => template.workflowId === id)).toMatchObject({
    release, paidCount, supportedRanges: ['images'], parameterPage: { alwaysPresent: true },
    brand: { id: 'mark-fairwhale', zh: '马克华菲' },
  })
  const template = await loadProductTemplate(join(root, id))
  expect(template.detail?.slots).toHaveLength(9)
  const parameters = template.detail?.parameterPage?.artwork
  const page = template.detail?.slots.find(slot => slot[3] === 'parameters')
  if (parameters === undefined || page === undefined) throw new Error('Expected fixed parameter artwork')
  for (const values of [EMPTY_PRODUCT_PARAMETERS, { ...EMPTY_PRODUCT_PARAMETERS, code: 'TEST-FW' }]) {
    const placed = layoutProductParameters(values, page[1], page[2], true, parameters.layout)
    expect(placed.ok).toBe(true)
    if (placed.ok) expect(placed.rows).toHaveLength(5)
  }
  expect(layoutProductParameters({ ...EMPTY_PRODUCT_PARAMETERS, material: '长'.repeat(100) },
    page[1], page[2], true, parameters.layout).ok).toBe(false)
  const record: unknown = JSON.parse(await readFile(join(root, id, 'operator-release.json'), 'utf8'))
  expect(record).toMatchObject({ workflowId: id, channel: release, realPipelineSamplesRerun: false })
})
