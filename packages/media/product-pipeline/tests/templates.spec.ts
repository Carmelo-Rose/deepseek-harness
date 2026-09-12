import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, expect, it } from 'vitest'
import sharp from 'sharp'
import type { ProductTemplate } from '../src/template.ts'
import { buildModelPrompt, listProductTemplates, loadProductTemplate, validateTemplateBundle } from '../src/template.ts'
import { runImagesBranch, templateSlots } from '../src/images.ts'

const templates = fileURLToPath(new URL('../templates', import.meta.url))
let root: string | undefined
afterEach(async () => { if (root !== undefined) await rm(root, { recursive: true, force: true }) })

it('offers two verified ten-page templates and leaves the eleven-page legacy callable', async () => {
  const choices = await listProductTemplates(templates)
  expect(choices.map(choice => choice.workflowId)).toEqual(['hat-closeup-v1', 'hat-lookbook-v1'])
  for (const choice of choices) {
    expect([choice.paidCount, choice.informationCount]).toEqual([7, 3])
    expect((await sharp(Buffer.from(choice.preview.split(',')[1]!, 'base64')).metadata()).format).toBe('jpeg')
    const template = await loadProductTemplate(join(templates, choice.workflowId))
    expect(templateSlots(template).map(slot => slot[0])).toEqual(['01','02','03','04','05','06','07','08','09','10'])
    expect(buildModelPrompt(template, '01', 0, 790, 1243)).toContain(template.detail!.photography)
  }
  const legacy = await loadProductTemplate(join(templates, 'hat-62604171-v1'))
  expect(templateSlots(legacy)).toHaveLength(11)
})

it('refuses corrupted bundles before generation', async () => {
  root = await mkdtemp(join(tmpdir(), 'dsh-template-test-'))
  await cp(join(templates, 'hat-closeup-v1'), root, { recursive: true })
  await writeFile(join(root, 'preview.jpg'), 'broken')
  await expect(validateTemplateBundle(root, 'hat-closeup-v1')).rejects.toThrow('corrupted')
})

it('requires hashes for every referenced preview and fixed image', async () => {
  root = await mkdtemp(join(tmpdir(), 'dsh-template-test-'))
  await cp(join(templates, 'hat-closeup-v1'), root, { recursive: true })
  const manifest = JSON.parse(await readFile(join(root, 'manifest.json'), 'utf8')) as { files: Record<string, unknown> }
  delete manifest.files['preview.jpg']
  await writeFile(join(root, 'manifest.json'), JSON.stringify(manifest))
  await expect(validateTemplateBundle(root, 'hat-closeup-v1')).rejects.toThrow('unverified template asset')
})

it('keeps successful information pages when a sibling page fails and retries without paid calls', async () => {
  root = await mkdtemp(join(tmpdir(), 'dsh-template-layout-'))
  const template = await loadProductTemplate(join(templates, 'hat-closeup-v1'))
  if (template.detail === undefined) throw new Error('missing detail design')
  const design: ProductTemplate = { ...template, fixedSlots: { '02': 'missing.jpg', '09': 'fixed-09.jpg' },
    detail: { ...template.detail, slots: [['02', 790, 681, 'fixed'], ['09', 790, 688, 'fixed']] } }
  const input = {
    classification: { colors: [], details: [], warnings: [] }, prepared: [], namedDetails: [],
    template: design,
    templateRoot: join(templates, 'hat-closeup-v1'), baseName: 'cap', stagingRoot: root,
    signal: new AbortController().signal, paidSlotConcurrency: 1,
    imageGeneration: { generate() { throw new Error('unexpected paid call') } },
    attachments: { async readImage(): Promise<never> { throw new Error('unexpected attachment call') } },
  }
  const first = await runImagesBranch(input)
  expect(first.records.map(record => record.slot)).toEqual(['09'])
  expect(first.failedSlots.map(record => record.slot)).toEqual(['02'])
  const retry = await runImagesBranch({ ...input, completed: first.records, onlySlots: ['02'],
    template: { ...input.template, fixedSlots: { ...input.template.fixedSlots, '02': 'fixed-02.jpg' } } })
  expect(retry.records.map(record => record.slot)).toEqual(['02', '09'])
  expect(retry.failedSlots).toEqual([])
  const incomplete = await runImagesBranch({ ...input, completed: retry.records, onlySlots: ['02'],
    template: { ...design, detail: { ...template.detail,
      slots: [['01', 790, 1243, 'model'], ['02', 790, 681, 'fixed'], ['09', 790, 688, 'fixed']] } } })
  expect(incomplete.failedSlots.map(failure => failure.slot)).toEqual(['01'])
})
