import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import sharp from 'sharp'
import { afterEach, expect, it } from 'vitest'
import {
  buildModelPrompt, computeTemplateManifest, listProductTemplates, loadProductTemplate,
  PRODUCT_DETAIL_MODEL, TemplateAcceptanceMismatchError, validateTemplateBundle,
  type ProductTemplate,
} from '../src/template.ts'

const roots: string[] = []
afterEach(async () => { await Promise.all(roots.splice(0).map(root => rm(root, { recursive: true, force: true }))) })

async function catalog(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'dsh-managed-template-'))
  roots.push(root)
  return root
}

async function save(folder: string, template: ProductTemplate): Promise<void> {
  await writeFile(join(folder, 'template.json'), `${JSON.stringify(template)}\n`)
  await writeFile(join(folder, 'manifest.json'), `${JSON.stringify(await computeTemplateManifest(folder))}\n`)
}

/** Minimal installed PNG bundle, independent of the removed draft writer. */
async function install(root: string, id: string, replaces?: string): Promise<ProductTemplate> {
  const folder = join(root, id)
  await mkdir(folder)
  const source = await sharp({ create: { width: 16, height: 20, channels: 4, background: '#808080' } }).png().toBuffer()
  const mask = await sharp(Buffer.from('<svg width="16" height="20"><rect x="4" y="4" width="8" height="12" fill="white"/></svg>')).png().toBuffer()
  await writeFile(join(folder, 'source-01.png'), source)
  await writeFile(join(folder, 'master-01.png'), source)
  await writeFile(join(folder, 'mask-01.png'), mask)
  await writeFile(join(folder, 'overlay-01.png'), await sharp(source).composite([{ input: mask, blend: 'dest-out' }]).png().toBuffer())
  await writeFile(join(folder, 'preview.jpg'), await sharp(source).jpeg().toBuffer())
  const title = { chinese: '商品', english: 'Product' }
  const taxon = { id: 'sample', zh: '样例', en: 'Sample', order: 0 }
  const template: ProductTemplate = {
    ...(replaces === undefined ? {} : { replaces }),
    version: id, supportedRanges: ['images'], category: 'hat', categoryLabel: '帽子',
    productLock: '以商品实拍为准', framingRule: '保留构图', negative: '不要改色',
    looks: [{ id: 'studio', text: '柔和棚拍' }],
    modelSlots: { '01': { framing: '正面商品', master: { asset: 'master-01.png', role: 'pose' },
      photo: { left: 0, top: 0, width: 16, height: 20, background: '#808080', overlay: 'overlay-01.png' } } },
    pages: { '10': { title }, '11': { title, caption: { headline: '商品', english: 'Product', sub: '详情' } } },
    fixedSlots: {}, approvedModel: PRODUCT_DETAIL_MODEL,
    detail: { outputFormat: 'png', name: { zh: '固定模板', en: 'Fixed template' },
      description: { zh: '商品详情', en: 'Product detail' }, release: 'stable',
      taxonomy: { brand: taxon, category: taxon }, order: 0, preview: 'preview.jpg',
      slots: [['01', 16, 20, 'model']], photography: '棚拍', frame: { margin: 0, background: '#808080' } },
  }
  const accepted = { ...template, approvedPromptHashes: {
    '01': createHash('sha256').update(buildModelPrompt(template, '01', 0, 16, 20)).digest('hex'),
  } }
  await save(folder, accepted)
  return accepted
}

it('lists only the active managed version and keeps its predecessor loadable by workflowId', async () => {
  const root = await catalog()
  const first = 'managed-1111'
  const next = 'managed-2222'
  await install(root, first)
  await install(root, next, first)
  expect(await listProductTemplates(root)).toEqual([])
  await writeFile(join(root, '.managed-active.json'), JSON.stringify([first]))
  expect((await listProductTemplates(root)).map(choice => choice.workflowId)).toEqual([first])
  await writeFile(join(root, '.managed-active.json'), JSON.stringify([next]))
  expect((await listProductTemplates(root)).map(choice => choice.workflowId)).toEqual([next])
  await validateTemplateBundle(join(root, first), first)
  expect((await loadProductTemplate(join(root, first))).version).toBe(first)
})

it.each(['model', 'prompt'] as const)('rejects changed accepted %s and hides that managed version from the picker', async (changed) => {
  const root = await catalog()
  const id = 'managed-1111'
  const folder = join(root, id)
  const template = await install(root, id)
  await writeFile(join(root, '.managed-active.json'), JSON.stringify([id]))
  await save(folder, changed === 'model' ? { ...template, approvedModel: 'retired-model' }
    : { ...template, approvedPromptHashes: { '01': '0'.repeat(64) } })
  await expect(validateTemplateBundle(folder, id)).rejects.toBeInstanceOf(TemplateAcceptanceMismatchError)
  expect(await listProductTemplates(root)).toEqual([])
  await expect(validateTemplateBundle(folder, id, { allowHistoricalAcceptance: true })).resolves.toHaveProperty('version', id)
})

it('rejects corrupted managed assets and invalid overlay geometry instead of hiding them', async () => {
  const root = await catalog()
  const id = 'managed-1111'
  const folder = join(root, id)
  const template = await install(root, id)
  await writeFile(join(root, '.managed-active.json'), JSON.stringify([id]))
  await writeFile(join(folder, 'overlay-01.png'), 'broken')
  await expect(validateTemplateBundle(folder, id)).rejects.toThrow('template bundle corrupted: overlay-01.png')
  await expect(listProductTemplates(root)).rejects.toThrow('template bundle corrupted: overlay-01.png')
  await writeFile(join(folder, 'overlay-01.png'), await sharp({ create: {
    width: 16, height: 19, channels: 4, background: '#808080',
  } }).png().toBuffer())
  await save(folder, template)
  await expect(validateTemplateBundle(folder, id)).rejects.toThrow('overlay size differs from page 01')
  await expect(listProductTemplates(root)).rejects.toThrow('overlay size differs from page 01')
})

it('admits one unsigned beta candidate only through an explicit review catalog', async () => {
  const root = await catalog()
  const id = 'hat-review-v1'
  const folder = join(root, id)
  const accepted = await install(root, id)
  const { approvedModel: _model, approvedPromptHashes: _prompts, ...unsigned } = accepted
  const candidate: ProductTemplate = { ...unsigned,
    modelSlots: { '01': { ...unsigned.modelSlots['01']!, master: { asset: 'master-01.png', role: 'hat' } } },
    detail: { ...unsigned.detail!, listed: false, release: 'beta' },
  }
  await save(folder, candidate)
  await expect(validateTemplateBundle(folder, id)).rejects.toThrow('acceptance metadata is missing')
  await expect(validateTemplateBundle(folder, id, { allowCandidate: true })).resolves.toHaveProperty('version', id)
  expect((await listProductTemplates(root, id)).map(item => item.workflowId)).toEqual([id])
  await expect(listProductTemplates(root)).rejects.toThrow('acceptance metadata is missing')
  await expect(listProductTemplates(root, 'missing-review')).rejects.toThrow()
  const prompt = buildModelPrompt(candidate, '01', 0, 16, 20)
  expect(prompt).toContain('Only the neutral hat area is a placeholder')
  expect(prompt).toContain('Do not invent ear flaps')
  expect(prompt).not.toContain('Retouch only the scarf')
  await writeFile(join(folder, 'overlay-01.png'), 'corrupted')
  await expect(validateTemplateBundle(folder, id, { allowCandidate: true })).rejects.toThrow('template bundle corrupted')
})

it.each(['signed', 'listed', 'stable', 'managed'] as const)('rejects a %s candidate even in review mode', async (kind) => {
  const root = await catalog()
  const id = kind === 'managed' ? 'managed-1111' : 'hat-review-v1'
  const folder = join(root, id)
  const accepted = await install(root, id)
  const { approvedModel: _model, approvedPromptHashes: _prompts, ...unsigned } = accepted
  await save(folder, { ...unsigned,
    ...(kind === 'signed' ? { approvedModel: PRODUCT_DETAIL_MODEL } : {}),
    detail: { ...unsigned.detail!, listed: kind === 'listed', release: kind === 'stable' ? 'stable' : 'beta' },
  })
  await expect(validateTemplateBundle(folder, id, { allowCandidate: true })).rejects.toThrow('unsigned, unlisted beta candidate')
})
