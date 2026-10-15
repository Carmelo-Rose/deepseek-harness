import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, it } from 'vitest'
import { activeTemplateSlots } from '../src/images.ts'
import { EMPTY_PRODUCT_PARAMETERS, layoutProductParameters } from '../src/parameters.ts'
import { buildModelPrompt, loadProductTemplate, validateTemplateBundle } from '../src/template.ts'

const root = fileURLToPath(new URL('../templates/scarf-pierre-cardin-v1', import.meta.url))
const digest = (data: Buffer | string): string => createHash('sha256').update(data).digest('hex')

it('keeps the nine workbook prompts and all nineteen anchor-mapped images', async () => {
  const manifest = await validateTemplateBundle(root, 'scarf-pierre-cardin-v1')
  const template = await loadProductTemplate(root)
  const source = JSON.parse(await readFile(join(root, 'source-map.json'), 'utf8')) as {
    sheet: string
    row: number
    pages: Array<{
      slot: string
      imageCell: string
      promptCell: string
      originalPrompt: string
      promptSha256?: string
      outputSizeFrom: string
      layers: Array<{ drawingIndex: number; relationshipId: string; mediaPart: string; asset: string; sha256: string; width: number; height: number }>
    }>
  }
  const pages = [
    ['01', 'D2', 'E2', 14, 15, 1116, '05be8e515eaff02924c98336223f60b228ce4ed501a6d05c1cc1266bc9fdedd4'],
    ['02', 'F2', 'G2', 10, 11, 1177, '2ecb1d8bd07c2b1b28652bd2abc48950004c6f22fff3c215ec5cfb43acbd15d2'],
    ['03', 'H2', 'I2', 1, 2, 1206, '756a7527da4d9e9db8bfc9ec61db30d8606384d2d8900a9192b901e178fd20f6'],
    ['04', 'J2', 'K2', 16, 17, 1274, '590ce8ccb54e0438c4f584147753f30fabd9b99d3d59de414118bc68f97fb999'],
    ['05', 'L2', 'M2', 18, 19, 1106, '45b5006c7d835b6d1dcd50ab3ea74bdaeeea08266a95a00ee8ebfe88b5b8d7c7'],
    ['06', 'N2', 'O2', 3, 4, 1125, '82c47ec0be547f4bf063b368e709460160a7f2621605e86d1a6f40f1a8dc0e8f'],
    ['07', 'P2', 'Q2', 5, 6, 985, '340654430beb7bcdc44a5f6476d8efd836a62e1899046109f8e0d93afeb710e2'],
    ['08', 'R2', 'S2', 12, 13, 843, 'b349d5e8dd2df0f88559f7c676dc6ad75ad637b76a6b31b5575216403b54cf62'],
    ['09', 'T2', 'U2', 7, 8, 839, '084ea1f8989c2f71d508ac7c373b8f1168a702a2e321f0fec03d7d2e3b59248c'],
  ] as const
  expect([source.sheet, source.row]).toEqual(['周强', 2])
  expect(source.pages).toHaveLength(10)
  expect(source.pages.flatMap(page => page.layers)).toHaveLength(19)
  expect(template.supportedRanges).toEqual(['images'])
  expect(template.detail?.parameterPage?.alwaysPresent).toBe(true)
  expect(activeTemplateSlots(template, undefined)).toEqual([
    ...pages.map(([slot, , , , , height]) => [slot, 790, height, 'model']),
    ['10', 790, 730, 'parameters'],
  ])
  for (const [index, [slot, imageCell, promptCell, lowerPart, upperPart, height, hash]] of pages.entries()) {
    const page = source.pages[index]!
    expect([page.slot, page.imageCell, page.promptCell, page.layers.length]).toEqual([slot, imageCell, promptCell, 2])
    expect(page.layers.map(layer => layer.mediaPart)).toEqual([
      `xl/media/image${lowerPart}.jpeg`, `xl/media/image${upperPart}.jpeg`,
    ])
    expect(page.layers.map(layer => layer.relationshipId)).toEqual([`rId${lowerPart}`, `rId${upperPart}`])
    expect(page.layers[0]!.drawingIndex).toBeLessThan(page.layers[1]!.drawingIndex)
    expect(page.outputSizeFrom).toBe(page.layers[1]!.asset)
    expect([page.layers[1]!.width, page.layers[1]!.height]).toEqual([790, height])
    expect([page.promptSha256, digest(page.originalPrompt)]).toEqual([hash, hash])
    expect(template.modelSlots[slot]?.framing).toBe(page.originalPrompt)
    expect(template.modelSlots[slot]?.master).toBeUndefined()
    expect(template.modelSlots[slot]?.identityFrom).toBeUndefined()
    const prompt = buildModelPrompt(template, slot, 0, 790, height)
    expect(prompt).toContain(page.originalPrompt)
    expect(prompt).toContain('当前上传商品实拍是商品外观的唯一依据')
    for (const layer of page.layers) {
      expect(digest(await readFile(join(root, layer.asset)))).toBe(layer.sha256)
      expect(manifest.files[layer.asset]?.sha256).toBe(layer.sha256)
    }
  }
  const last = source.pages[9]!
  expect([last.slot, last.imageCell, last.promptCell, last.originalPrompt]).toEqual(['10', 'V2', 'W2', ''])
  expect(last.layers).toHaveLength(1)
  expect([last.layers[0]!.mediaPart, last.layers[0]!.width, last.layers[0]!.height])
    .toEqual(['xl/media/image9.jpeg', 790, 730])
  expect(await readFile(join(root, 'preview.jpg'))).toEqual(await readFile(join(root, source.pages[0]!.layers[1]!.asset)))
})

it('keeps the parameter card with five blank rows when facts are absent', () => {
  const layout = layoutProductParameters(EMPTY_PRODUCT_PARAMETERS, 790, 730, true)
  expect(layout).toEqual({ ok: true, rows: [
    { field: 'code', lines: [''], baseline: 162 },
    { field: 'brand', lines: [''], baseline: 206 },
    { field: 'name', lines: [''], baseline: 250 },
    { field: 'material', lines: [''], baseline: 294 },
    { field: 'size', lines: [''], baseline: 338 },
  ] })
})
