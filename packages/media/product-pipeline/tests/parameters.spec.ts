import { createHash } from 'node:crypto'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import sharp from 'sharp'
import { afterEach, expect, it } from 'vitest'
import { EMPTY_PRODUCT_PARAMETERS, layoutProductParameters, normalizeProductParameters } from '../src/parameters.ts'
import { renderParameterPage } from '../src/parameter-page.ts'
import { activeTemplateSlots } from '../src/images.ts'
import { loadProductTemplate } from '../src/template.ts'
import { fileURLToPath } from 'node:url'

const roots: string[] = []
afterEach(async () => { for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true }) })

it('wraps all five facts without losing text and omits empty rows', () => {
  const parameters = normalizeProductParameters({ code: ' MINISO-62601063 ', brand: '名创优品', name: '帽子',
    material: '主面料100%棉\r\n里料100%聚酯纤维\r\n汗带100%聚酯纤维', size: '55cm-60cm' })
  const result = layoutProductParameters(parameters, 790, 681)
  expect(result.ok).toBe(true)
  if (!result.ok) throw new Error('expected the sample to fit')
  expect(result.rows.map(row => row.field)).toEqual(['code', 'brand', 'name', 'material', 'size'])
  expect(result.rows.find(row => row.field === 'material')?.lines).toEqual(parameters.material.split('\n'))
  const partial = layoutProductParameters({ ...EMPTY_PRODUCT_PARAMETERS, code: 'A<&"', size: '55cm-60cm' }, 790, 681)
  expect(partial.ok && partial.rows.map(row => row.field)).toEqual(['code', 'size'])
  expect(layoutProductParameters({ ...EMPTY_PRODUCT_PARAMETERS, material: '棉'.repeat(1000) }, 790, 681)).toEqual({ ok: false, field: 'material' })
})

it('writes a JPEG for escaped text and refuses oversized text without truncation', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dsh-parameter-page-'))
  roots.push(root)
  const output = join(root, 'page.jpg')
  await renderParameterPage({ ...EMPTY_PRODUCT_PARAMETERS, code: 'A<&"', material: '主面料100%棉\n里料100%聚酯纤维' }, 790, 681, output)
  expect(await sharp(output).metadata()).toMatchObject({ width: 790, height: 681, format: 'jpeg' })
  await renderParameterPage({ ...EMPTY_PRODUCT_PARAMETERS, code: 'M'.repeat(20) }, 790, 681, output)
  const clearMargin = await sharp(output).extract({ left: 725, top: 132, width: 25, height: 48 }).raw().toBuffer()
  expect([...clearMargin].every(channel => channel >= 235)).toBe(true)
  const text = await sharp(output).extract({ left: 420, top: 132, width: 300, height: 48 }).raw().toBuffer()
  expect([...text].some(channel => channel < 100)).toBe(true)
  await renderParameterPage(EMPTY_PRODUCT_PARAMETERS, 790, 730, output, true)
  for (const top of [132, 176, 220, 264, 308]) {
    const label = await sharp(output).extract({ left: 105, top, width: 250, height: 34 }).raw().toBuffer()
    expect([...label].some(channel => channel < 100)).toBe(true)
  }
  const blankValues = await sharp(output).extract({ left: 420, top: 132, width: 300, height: 220 }).raw().toBuffer()
  expect([...blankValues].every(channel => channel >= 235)).toBe(true)
  await expect(renderParameterPage({ ...EMPTY_PRODUCT_PARAMETERS, size: '大'.repeat(1000) }, 790, 681, output)).rejects.toThrow('size exceeds page capacity')
})

it('keeps the parameter slot only when confirmed facts exist', async () => {
  const template = await loadProductTemplate(fileURLToPath(new URL('../templates/hat-closeup-ulzzang-v2/', import.meta.url)))
  expect(activeTemplateSlots(template, undefined).some(slot => slot[0] === '02')).toBe(false)
  expect(activeTemplateSlots(template, EMPTY_PRODUCT_PARAMETERS).some(slot => slot[0] === '02')).toBe(false)
  expect(activeTemplateSlots(template, { ...EMPTY_PRODUCT_PARAMETERS, size: '55-60cm' }).find(slot => slot[0] === '02')?.[3]).toBe('parameters')
})

it('reserves all five parameter rows for a retained card, including missing values', () => {
  const blank = layoutProductParameters(EMPTY_PRODUCT_PARAMETERS, 790, 730, true)
  expect(blank.ok && blank.rows.map(row => [row.field, row.lines])).toEqual([
    ['code', ['']], ['brand', ['']], ['name', ['']], ['material', ['']], ['size', ['']],
  ])
  const partial = layoutProductParameters({ ...EMPTY_PRODUCT_PARAMETERS, size: '180cm × 38cm' }, 790, 730, true)
  expect(partial.ok && partial.rows.map(row => row.baseline)).toEqual([162, 206, 250, 294, 338])
  expect(layoutProductParameters({ ...EMPTY_PRODUCT_PARAMETERS, material: '棉'.repeat(1000) }, 790, 730, true))
    .toEqual({ ok: false, field: 'material' })
})

for (const [name, expectedFile] of [['scarf-universal-v1', 'scarf-parameter-artwork.expected.json'],
  ['scarf-pierre-cardin-v1', 'scarf-pierre-cardin-parameter-artwork.expected.json']] as const) {
  it(`changes only the five value regions over the original ${name} parameter artwork`, async () => {
    const root = await mkdtemp(join(tmpdir(), 'dsh-parameter-artwork-'))
    roots.push(root)
    const templateRoot = fileURLToPath(new URL(`../templates/${name}/`, import.meta.url))
    const template = await loadProductTemplate(templateRoot)
    const artwork = template.detail!.parameterPage!.artwork!
    const background = await readFile(join(templateRoot, artwork.asset))
    const reference = await sharp(background).jpeg({ quality: 95, chromaSubsampling: '4:4:4' }).toBuffer()
    const output = join(root, 'page.jpg')
    const parameters = { code: '123', brand: 'baoluo', name: 'baoluo围巾', material: '商品材质', size: '商品尺寸' }
    await renderParameterPage(parameters, 790, 730, output, true, { background, layout: artwork.layout })
    const actual = await sharp(output).removeAlpha().raw().toBuffer()
    const expected = await sharp(reference).removeAlpha().raw().toBuffer()
    for (let y = 0; y < 730; y++) {
      for (let x = 0; x < 790; x++) {
        if (x >= 464 && x < 712 && y >= 240 && y < 464) continue
        const pixel = (y * 790 + x) * 3
        if (!actual.subarray(pixel, pixel + 3).equals(expected.subarray(pixel, pixel + 3))) {
          throw new Error(`Parameter card changed outside the value area at ${x},${y}`)
        }
      }
    }
    for (let index = 0; index < 5; index++) {
      const text = await sharp(output).extract({ left: 470, top: 245 + index * 43, width: 240, height: 43 }).raw().toBuffer()
      expect([...text].some(channel => channel < 100)).toBe(true)
    }
    const regions = { title: { left: 260, top: 120, width: 250, height: 65 },
      labels: { left: 150, top: 240, width: 140, height: 215 },
      note: { left: 90, top: 535, width: 615, height: 90 } }
    const snapshot: Record<string, string> = {}
    for (const [name, region] of Object.entries(regions)) {
      const pixels = await sharp(output).extract(region).raw().toBuffer()
      snapshot[name] = createHash('sha256').update(pixels).digest('hex')
    }
    expect(`${JSON.stringify(snapshot, null, 2)}\n`)
      .toBe(await readFile(new URL(`expected/${expectedFile}`, import.meta.url), 'utf8'))
    await renderParameterPage(EMPTY_PRODUCT_PARAMETERS, 790, 730, output, true, { background, layout: artwork.layout })
    const blank = await sharp(output).extract({ left: 470, top: 245, width: 240, height: 215 }).raw().toBuffer()
    expect([...blank].every(channel => channel > 235)).toBe(true)
    expect(layoutProductParameters(parameters, 790, 730, true, artwork.layout).ok).toBe(true)
    const sample = { code: 'MINISO-62512034', brand: '名创优品', name: '日系氛围围巾', material: '100%聚酯纤维', size: '180cm*38cm' }
    await renderParameterPage(sample, 790, 730, output, true, { background, layout: artwork.layout })

    const longMaterial = '69.6%聚酯纤维 22%腈纶 5%绵羊毛 3.4%氨纶'
    const wrapped = layoutProductParameters({ ...sample, material: longMaterial }, 790, 730, true, artwork.layout)
    if (!wrapped.ok) throw new Error('expected a typical four-fiber blend to fit')
    expect(wrapped.rows.find(row => row.field === 'material')?.lines).toEqual(['69.6%聚酯纤维 22%腈纶', '5%绵羊毛 3.4%氨纶'])
    expect(wrapped.rows.find(row => row.field === 'size')?.baseline).toBe(445)
    const shortCard = join(root, 'short.png')
    const longCard = join(root, 'long.png')
    await renderParameterPage(sample, 790, 730, shortCard, true, { background, layout: artwork.layout }, 'png')
    await renderParameterPage({ ...sample, material: longMaterial }, 790, 730, longCard, true, { background, layout: artwork.layout }, 'png')
    const sizeRow = { left: 470, top: 417, width: 240, height: 43 }
    const originalSize = await sharp(shortCard).extract(sizeRow).raw().toBuffer()
    expect(await sharp(longCard).extract(sizeRow).raw().toBuffer()).toEqual(originalSize)
    const lineTwo = await sharp(longCard).extract({ left: 470, top: 394, width: 240, height: 23 }).raw().toBuffer()
    expect([...lineTwo].some(channel => channel < 100)).toBe(true)
    expect(layoutProductParameters({ ...sample, material: '棉'.repeat(1000) }, 790, 730, true, artwork.layout))
      .toEqual({ ok: false, field: 'material' })
    for (const code of ['a\nb', '长'.repeat(20)]) {
      await expect(renderParameterPage({ ...parameters, code }, 790, 730, output, true, { background, layout: artwork.layout }))
        .rejects.toThrow('code exceeds page capacity')
    }
  })
}
