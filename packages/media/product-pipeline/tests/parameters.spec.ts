import { mkdtemp, rm } from 'node:fs/promises'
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
  const template = await loadProductTemplate(fileURLToPath(new URL('../templates/hat-rainbow-v2/', import.meta.url)))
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
