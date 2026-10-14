import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, it } from 'vitest'
import sharp from 'sharp'
import { activeTemplateSlots, nearestAspectRatio } from '../src/images.ts'
import { buildModelPrompt, loadProductTemplate, validateTemplateBundle } from '../src/template.ts'

const root = fileURLToPath(new URL('../templates/hat-it-street-style-v1', import.meta.url))

it('keeps six workbook scenes and two existing-method information pages in order', async () => {
  const manifest = await validateTemplateBundle(root, 'hat-it-street-style-v1')
  const template = await loadProductTemplate(root)
  const source = JSON.parse(await readFile(join(root, 'source-map.json'), 'utf8')) as {
    pages: Array<{
      slot: string
      imageCell: string
      promptCell: string
      retainedImage: string
      width: number
      height: number
      originalPrompt: string
    }>
  }
  const pages = [
    ['01', 'D2', 'E2', 'source-image1.png', 1086, 1448, '3:4'],
    ['02', 'F2', 'G2', 'source-image5.png', 1086, 1448, '3:4'],
    ['03', 'H2', 'I2', 'source-image2.png', 1086, 1448, '3:4'],
    ['04', 'J2', 'K2', 'source-image6.png', 1254, 1254, '1:1'],
    ['05', 'L2', 'M2', 'source-image3.png', 1254, 1254, '1:1'],
    ['06', 'N2', 'O2', 'source-image4.png', 1086, 1448, '3:4'],
  ] as const
  expect(source.pages.map(({ slot, imageCell, promptCell, retainedImage, width, height }) =>
    [slot, imageCell, promptCell, retainedImage, width, height]))
    .toEqual(pages.map(page => page.slice(0, 6)))
  expect(activeTemplateSlots(template, undefined)).toEqual([
    ...pages.map(([slot, , , , width, height]) => [slot, width, height, 'model']),
    ['09', 790, 1298, 'care-tiled'], ['10', 790, 1026, 'detail'],
  ])
  expect(template.replaces).toBeUndefined()
  expect(template.supportedRanges).toEqual(['images', 'all'])
  expect(template.detail?.release).toBe('stable')
  expect(template.detail?.taxonomy).toEqual({
    brand: { id: 'shomarne', zh: '型麦', en: 'SHOMARNE', order: 0 },
    category: { id: 'it-cap', zh: 'IT棒球帽', en: 'IT baseball cap', order: 0 },
  })
  expect(template.detail?.careAsset).toBe('fixed-09.jpg')
  expect(template.detail?.careHeight).toBe(688)
  expect(await readFile(join(root, 'fixed-09.jpg'))).toEqual(
    await readFile(fileURLToPath(new URL('../templates/hat-closeup-ulzzang-v2/fixed-09.jpg', import.meta.url))))
  for (const [index, [slot, , , image, width, height, ratio]] of pages.entries()) {
    const original = source.pages[index]!
    expect(original.originalPrompt.match(/（————）/gu)).toHaveLength(slot === '02' ? 2 : 1)
    expect((await sharp(join(root, image)).metadata())).toMatchObject({ width, height })
    expect(nearestAspectRatio(width, height)).toBe(ratio)
    expect(manifest.files[image]).toBeDefined()
    expect(template.modelSlots[slot]?.master).toBeUndefined()
    expect(template.modelSlots[slot]?.identityFrom).toBeUndefined()
    expect(template.modelSlots[slot]?.framing).toBe(original.originalPrompt)
    const prompt = buildModelPrompt(template, slot, 0, width, height)
    expect(prompt).toContain(original.originalPrompt)
    expect(prompt).toContain('商品本体已有的 logo、文字与织唛不是页面文字或水印')
    expect(prompt).toContain('不得把有标识的帽子变成素色帽')
    expect(prompt).not.toContain('25–40')
  }
})
