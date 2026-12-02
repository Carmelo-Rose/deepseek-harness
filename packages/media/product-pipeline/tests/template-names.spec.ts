import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Context } from '@deepseek-ai/cordis'
import { afterEach, describe, expect, it } from 'vitest'
import ProductPipeline, { type Config } from '../src/index.ts'
import { ProductTemplateNamesError, applyTemplateNames, readTemplateNames } from '../src/template-names.ts'
import type { ProductTemplateChoice } from '../src/types.ts'
import { bootProductStorage } from './fixtures/storage-composition.ts'

const roots: string[] = []
const contexts: Context[] = []

afterEach(async () => {
  for (const ctx of contexts.splice(0)) await ctx.fiber.dispose()
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true })
})

async function tempRoot(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'dsh-template-names-'))
  roots.push(root)
  return root
}

async function writeNames(root: string, document: unknown): Promise<string> {
  const file = join(root, 'template-names.json')
  await writeFile(file, typeof document === 'string' ? document : JSON.stringify(document))
  return file
}

function choice(workflowId: string, brandId = 'shomarne', categoryId = 'cap'): ProductTemplateChoice {
  return {
    workflowId,
    name: { zh: `${workflowId}-原名`, en: `${workflowId}-name` },
    description: { zh: '描述', en: 'Description' },
    brand: { id: brandId, zh: '型麦', en: 'SHOMARNE', order: 0 },
    category: { id: categoryId, zh: '棒球帽', en: 'Baseball cap', order: 0 },
    supportedRanges: ['images'],
    preview: 'data:image/jpeg;base64,AA==',
    previews: ['data:image/jpeg;base64,AA=='],
    paidCount: 1,
    informationCount: 1,
  }
}

describe('readTemplateNames', () => {
  it('treats a missing file as no overrides', async () => {
    const root = await tempRoot()
    const names = await readTemplateNames(join(root, 'absent.json'))
    expect(names.templates.size).toBe(0)
    expect(names.shelves.size).toBe(0)
  })

  it('reads a version 1 document and trims names', async () => {
    const root = await tempRoot()
    const file = await writeNames(root, {
      version: 1,
      templates: { 'hat-closeup-ulzzang-v2': { zh: '  新近景 ' } },
      shelves: { 'shomarne/cap': { zh: '型麦-IT棒球帽' } },
    })
    const names = await readTemplateNames(file)
    expect([...names.templates]).toEqual([['hat-closeup-ulzzang-v2', '新近景']])
    expect([...names.shelves]).toEqual([['shomarne/cap', '型麦-IT棒球帽']])
  })

  it('reads the file fresh on every call', async () => {
    const root = await tempRoot()
    const file = await writeNames(root, { version: 1, templates: { a: { zh: '甲' } }, shelves: {} })
    expect((await readTemplateNames(file)).templates.get('a')).toBe('甲')
    await writeNames(root, { version: 1, templates: { a: { zh: '乙' } }, shelves: {} })
    expect((await readTemplateNames(file)).templates.get('a')).toBe('乙')
  })

  const invalid: readonly (readonly [string, unknown, 'not-json' | 'schema', string])[] = [
    ['text that is not JSON', '{ not json', 'not-json', ''],
    ['an unsupported version', { version: 2, templates: {}, shelves: {} }, 'schema', 'version'],
    ['a missing section', { version: 1, templates: {} }, 'schema', 'shelves'],
    ['a blank template name', { version: 1, templates: { a: { zh: '  ' } }, shelves: {} }, 'schema', 'templates.a.zh'],
    ['a misspelled language key', { version: 1, templates: { a: { zhCN: '甲' } }, shelves: {} }, 'schema', 'templates.a'],
    ['an unknown top-level field', { version: 1, templates: {}, shelves: {}, extra: true }, 'schema', ''],
    ['a shelf key without a category', { version: 1, templates: {}, shelves: { shomarne: { zh: '型麦' } } }, 'schema', 'shelves'],
    ['a non-object document', [], 'schema', ''],
  ]
  it.each(invalid)('fails loud on %s with an actionable typed error', async (_label, document, reason, where) => {
    const root = await tempRoot()
    const file = await writeNames(root, document)
    const error: unknown = await readTemplateNames(file).catch((caught: unknown) => caught)
    expect(error).toBeInstanceOf(ProductTemplateNamesError)
    if (!(error instanceof ProductTemplateNamesError)) throw new Error('expected a template-names failure')
    expect(error).toMatchObject({ code: 'template-names-invalid', file, reason })
    expect(error.message).toContain(file)
    expect(error.message).toContain(where)
    expect(error.message).toContain('管理台')
  })

  it('reports an unreadable path instead of treating it as missing', async () => {
    const root = await tempRoot()
    const error: unknown = await readTemplateNames(root).catch((caught: unknown) => caught)
    expect(error).toMatchObject({ code: 'template-names-invalid', file: root, reason: 'unreadable' })
  })
})

describe('applyTemplateNames', () => {
  it('overrides zh template names and attaches shelf names without touching brand or category', () => {
    const original = [choice('a'), choice('b'), choice('c', 'other', 'scarf'), choice('d', 'other', 'scarf')]
    const frozen = structuredClone(original)
    const result = applyTemplateNames(original, {
      templates: new Map([['a', '新甲'], ['c', '新丙']]),
      shelves: new Map([['shomarne/cap', '型麦-IT棒球帽']]),
    })
    expect(result.map(row => [row.workflowId, row.name, row.shelfName])).toEqual([
      ['a', { zh: '新甲', en: 'a-name' }, { zh: '型麦-IT棒球帽' }],
      ['b', { zh: 'b-原名', en: 'b-name' }, { zh: '型麦-IT棒球帽' }],
      ['c', { zh: '新丙', en: 'c-name' }, undefined],
      ['d', { zh: 'd-原名', en: 'd-name' }, undefined],
    ])
    expect(result.map(row => [row.brand, row.category])).toEqual(original.map(row => [row.brand, row.category]))
    expect(original).toEqual(frozen)
    expect(result[3]).toBe(original[3])
  })

  it('ignores overrides for templates and shelves the catalog does not list', () => {
    const original = [choice('a')]
    const result = applyTemplateNames(original, {
      templates: new Map([['removed', '已下架']]),
      shelves: new Map([['gone/shelf', '不存在']]),
    })
    expect(result).toEqual(original)
  })
})

describe('listTemplates with templateNamesFile', () => {
  const closeup = 'hat-closeup-ulzzang-v2'

  async function workspace(): Promise<string> {
    const root = await tempRoot()
    await mkdir(join(root, 'templates'), { recursive: true })
    // The v2 bundle replaces v1, so v1 must stay installed for the catalog to validate.
    for (const id of [closeup, 'hat-closeup-ulzzang-v1']) {
      await cp(fileURLToPath(new URL(`../templates/${id}`, import.meta.url)), join(root, 'templates', id), { recursive: true })
    }
    return root
  }

  async function boot(root: string, overrides: Config = {}): Promise<Context> {
    const ctx = await bootProductStorage(root, Object.assign({
      detailRoot: join(root, 'detail'), templatesDir: join(root, 'templates'),
      gatewayUrl: 'https://fixture.invalid', comfyUrl: 'https://fixture.invalid', anglePrototypeEnabled: false,
    }, overrides))
    contexts.push(ctx)
    return ctx
  }

  async function listed(ctx: Context): Promise<readonly ProductTemplateChoice[]> {
    const result = await ctx.productPipeline.listTemplates({})
    if (!result.ok) throw new Error(`listTemplates rejected: ${result.error.message}`)
    return result.value.templates
  }

  it('lists bundle names and no shelf name when the option is not configured', async () => {
    const [row] = await listed(await boot(await workspace()))
    expect(row?.name.zh).toBe('年轻人群25-40')
    expect(row).not.toHaveProperty('shelfName')
  })

  it('applies renames per call, keeps English, and leaves the bundle bytes alone', async () => {
    const root = await workspace()
    const file = join(root, 'template-names.json')
    const ctx = await boot(root, { templateNamesFile: file })
    const bundle = join(root, 'templates', closeup, 'template.json')
    const before = await readFile(bundle)

    // No file yet: the original names are listed.
    expect((await listed(ctx))[0]?.name.zh).toBe('年轻人群25-40')

    await writeNames(root, {
      version: 1, templates: { [closeup]: { zh: '新近景' } }, shelves: { 'shomarne/it-cap': { zh: '型麦-IT棒球帽' } },
    })
    const [renamed] = await listed(ctx)
    expect(renamed).toMatchObject({
      name: { zh: '新近景', en: 'Young Adults 25–40' },
      shelfName: { zh: '型麦-IT棒球帽' },
      brand: { id: 'shomarne', zh: '型麦' },
      category: { id: 'it-cap', zh: 'IT棒球帽' },
    })

    // An edit is visible on the next call without a restart.
    await writeNames(root, { version: 1, templates: { [closeup]: { zh: '再改名' } }, shelves: {} })
    const [again] = await listed(ctx)
    expect(again?.name.zh).toBe('再改名')
    expect(again).not.toHaveProperty('shelfName')

    expect(await readFile(bundle)).toEqual(before)
  })

  it('rejects the listing with an actionable message while the file is malformed', async () => {
    const root = await workspace()
    const ctx = await boot(root, { templateNamesFile: join(root, 'template-names.json') })
    await writeNames(root, '{ nope')
    expect(await ctx.productPipeline.listTemplates({})).toMatchObject({
      ok: false, error: { code: 'invalid-request', message: expect.stringContaining('管理台') as string },
    })
  })

  it('refuses a relative templateNamesFile at load', () => {
    expect(() => new ProductPipeline(new Context(), { templateNamesFile: 'names.json' }))
      .toThrow('templateNamesFile must be an absolute path')
  })
})
