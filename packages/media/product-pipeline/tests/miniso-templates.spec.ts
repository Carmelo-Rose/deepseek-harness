import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, it } from 'vitest'
import sharp from 'sharp'
import { activeTemplateSlots } from '../src/images.ts'
import { buildModelPrompt, loadProductTemplate, validateTemplateBundle } from '../src/template.ts'

const templatesRoot = fileURLToPath(new URL('../templates', import.meta.url))
const SKIN = '可见毛孔、细微雀斑、毛孔质感、肤色不均'
const BRAND = { id: 'miniso', zh: '名创', en: 'MINISO', order: 3 }
const FAIRWHALE = { id: 'mark-fairwhale', zh: '马克华菲', en: 'Mark Fairwhale', order: 4 }
const SHOMARNE = { id: 'shomarne', zh: '型麦', en: 'SHOMARNE', order: 0 }
const PIERRE = { id: 'pierre-cardin', zh: '皮卡', en: 'Pierre Cardin', order: 2 }

/** Authored shelf and person expectations per MINISO prompt-only bundle. */
const BUNDLES = [
  { id: 'miniso-winter-hat-v1', origin: 'workbook' as const, sheet: '周强', row: 2, count: 10, topCategory: 'hat', person: ['01', '04', '05', '06', '07', '08'], category: { id: 'winter-hat', zh: '冬帽', en: 'Winter hat', order: 0 } },
  { id: 'miniso-three-piece-set-v1', origin: 'workbook' as const, sheet: '周强', row: 3, count: 10, topCategory: 'set', person: ['01', '04', '05', '07', '08'], category: { id: 'three-piece-set', zh: '三合一', en: '3-piece set', order: 1 } },
  { id: 'miniso-touchscreen-gloves-v1', origin: 'workbook' as const, sheet: '周强', row: 4, count: 10, topCategory: 'gloves', person: ['01', '02', '04', '05', '06', '07'], category: { id: 'gloves', zh: '手套', en: 'Gloves', order: 2 } },
  { id: 'miniso-antler-gloves-v1', origin: 'workbook' as const, sheet: '周强', row: 5, count: 9, topCategory: 'gloves', person: ['01', '02', '03', '04', '05', '06', '07'], category: { id: 'gloves', zh: '手套', en: 'Gloves', order: 2 } },
  { id: 'miniso-rabbit-gloves-v1', origin: 'workbook' as const, sheet: '周强', row: 6, count: 10, topCategory: 'gloves', person: ['01', '02', '04', '05', '06', '07', '08'], category: { id: 'gloves', zh: '手套', en: 'Gloves', order: 2 } },
  { id: 'miniso-earmuffs-v1', origin: 'smartsheet' as const, sheet: '11.28同步模板', row: 26, count: 10, topCategory: 'earmuffs', person: ['01', '04', '05', '06', '07', '08', '09'], category: { id: 'earmuffs', zh: '耳罩', en: 'Earmuffs', order: 3 } },
  { id: 'miniso-scarf-v1', origin: 'smartsheet' as const, sheet: '11.28同步模板', recordId: 'rDrnTE', count: 10, topCategory: 'scarf', person: ['01', '04', '05', '06', '07', '08'], category: { id: 'scarf', zh: '围巾', en: 'Scarf', order: 1 } },
  { id: 'miniso-baseball-cap-v1', origin: 'smartsheet' as const, sheet: '11.28同步模板', recordId: 'rkVsLD', count: 9, topCategory: 'hat', person: ['01', '03', '04', '05', '06', '07'], category: { id: 'baseball-cap', zh: '棒球帽', en: 'Baseball cap', order: 4 } },
  { id: 'miniso-two-piece-hat-v1', origin: 'smartsheet' as const, sheet: '11.28同步模板', recordId: 'ri7lPZ', count: 10, topCategory: 'set', person: ['01', '04', '05', '07', '08'], category: { id: 'two-piece-hat', zh: '二合一帽', en: '2-in-1 hat', order: 5 } },
  { id: 'miniso-warm-mask-v1', origin: 'smartsheet' as const, sheet: '11.28同步模板', recordId: 'rrV3xe', count: 10, topCategory: 'mask', person: ['01', '04', '05', '06', '07', '08', '09'], category: { id: 'warm-mask', zh: '保暖口罩', en: 'Warm mask', order: 6 } },
  { id: 'fairwhale-winter-hat-v1', origin: 'smartsheet' as const, sheet: '11.28同步模板', recordId: 'rv0Jva', brand: FAIRWHALE, count: 9, topCategory: 'hat', person: ['01', '02', '03', '05', '06'], category: { id: 'winter-hat', zh: '冬帽', en: 'Winter hat', order: 0 } },
  { id: 'fairwhale-plaid-scarf-v1', origin: 'smartsheet' as const, sheet: '11.28同步模板', recordId: 'r5WIUb', brand: FAIRWHALE, count: 8, topCategory: 'scarf', person: ['01', '02', '03', '04', '05'], category: { id: 'scarf', zh: '围巾', en: 'Scarf', order: 1 } },
  { id: 'fairwhale-baseball-cap-v1', origin: 'smartsheet' as const, sheet: '11.28同步模板', recordId: 'rq1Zcq', brand: FAIRWHALE, count: 9, topCategory: 'hat', person: ['01', '02', '03', '05', '06'], category: { id: 'baseball-cap', zh: '棒球帽', en: 'Baseball cap', order: 4 } },
  { id: 'fairwhale-earmuffs-v1', origin: 'smartsheet' as const, sheet: '11.28同步模板', recordId: 'r9ql5H', brand: FAIRWHALE, count: 9, topCategory: 'earmuffs', person: ['01', '02', '03', '05', '06'], category: { id: 'earmuffs', zh: '耳罩', en: 'Earmuffs', order: 3 } },
  { id: 'fairwhale-warm-mask-v1', origin: 'smartsheet' as const, sheet: '11.28同步模板', recordId: 'rWCqEU', brand: FAIRWHALE, count: 9, topCategory: 'mask', person: ['01', '02', '03', '05', '06'], category: { id: 'warm-mask', zh: '保暖口罩', en: 'Warm mask', order: 6 } },
  { id: 'miniso-cat-ear-hat-v1', origin: 'smartsheet' as const, sheet: '11.28同步模板', recordId: 'r3ciur', count: 10, topCategory: 'hat', person: ['01', '04', '05', '06', '07', '08', '09'], category: { id: 'winter-hat', zh: '冬帽', en: 'Winter hat', order: 0 } },
  { id: 'miniso-cable-earflap-hat-v1', origin: 'smartsheet' as const, sheet: '11.28同步模板', recordId: 'rR0GVd', count: 10, topCategory: 'hat', person: ['01', '04', '05', '06', '07', '08'], category: { id: 'winter-hat', zh: '冬帽', en: 'Winter hat', order: 0 } },
  { id: 'miniso-ribbed-beanie-v1', origin: 'smartsheet' as const, sheet: '11.28同步模板', recordId: 'riDTiZ', count: 10, topCategory: 'hat', person: ['01', '04', '05', '06', '07', '08', '09'], category: { id: 'winter-hat', zh: '冬帽', en: 'Winter hat', order: 0 } },
  { id: 'miniso-plush-bucket-hat-v1', origin: 'smartsheet' as const, sheet: '11.28同步模板', recordId: 'ro6003', count: 8, topCategory: 'hat', person: ['01', '04', '05', '06'], category: { id: 'winter-hat', zh: '冬帽', en: 'Winter hat', order: 0 } },
  { id: 'miniso-outdoor-knit-hat-v1', origin: 'smartsheet' as const, sheet: '11.28同步模板', recordId: 'rofFzN', count: 6, topCategory: 'hat', person: ['01', '02', '03', '04', '05', '06'], category: { id: 'winter-hat', zh: '冬帽', en: 'Winter hat', order: 0 } },
  { id: 'miniso-snapshot-bucket-hat-v1', origin: 'smartsheet' as const, sheet: '11.28同步模板', recordId: 'rz6mFn', count: 4, topCategory: 'hat', person: ['01', '02', '03', '04'], category: { id: 'winter-hat', zh: '冬帽', en: 'Winter hat', order: 0 } },
  { id: 'miniso-mohair-scarf-v1', origin: 'smartsheet' as const, sheet: '11.28同步模板', recordId: 'rKB3Ko', count: 10, topCategory: 'scarf', person: ['01', '04', '05', '06', '07', '08'], category: { id: 'scarf', zh: '围巾', en: 'Scarf', order: 1 } },
  { id: 'miniso-braided-scarf-v1', origin: 'smartsheet' as const, sheet: '11.28同步模板', recordId: 'rNVSNP', count: 10, topCategory: 'scarf', person: ['01', '04', '05', '07'], category: { id: 'scarf', zh: '围巾', en: 'Scarf', order: 1 } },
  { id: 'miniso-blue-plaid-scarf-v1', origin: 'smartsheet' as const, sheet: '11.28同步模板', recordId: 'rUgeuw', count: 10, topCategory: 'scarf', person: ['01', '04', '05', '06', '07', '08', '09'], category: { id: 'scarf', zh: '围巾', en: 'Scarf', order: 1 } },
  { id: 'miniso-geometric-scarf-v1', origin: 'smartsheet' as const, sheet: '11.28同步模板', recordId: 'rsqB7D', count: 9, topCategory: 'scarf', person: ['01', '04', '05', '06'], category: { id: 'scarf', zh: '围巾', en: 'Scarf', order: 1 } },
  { id: 'miniso-covered-scarf-v1', origin: 'smartsheet' as const, sheet: '11.28同步模板', recordId: 'rAhJVp', count: 4, topCategory: 'scarf', person: ['01', '02', '03', '04'], category: { id: 'scarf', zh: '围巾', en: 'Scarf', order: 1 } },
  { id: 'miniso-chunky-knit-scarf-v1', origin: 'smartsheet' as const, sheet: '11.28同步模板', recordId: 'rY7Vco', count: 2, topCategory: 'scarf', person: ['01', '02'], category: { id: 'scarf', zh: '围巾', en: 'Scarf', order: 1 } },
  { id: 'miniso-fine-knit-gloves-v1', origin: 'smartsheet' as const, sheet: '11.28同步模板', recordId: 'rUSzcE', count: 3, topCategory: 'gloves', person: ['02'], category: { id: 'gloves', zh: '手套', en: 'Gloves', order: 2 } },
  { id: 'miniso-mirror-two-piece-hat-v1', origin: 'smartsheet' as const, sheet: '11.28同步模板', recordId: 'rEAIUd', count: 10, topCategory: 'set', person: ['01', '04', '05', '06', '07', '08', '09'], category: { id: 'two-piece-hat', zh: '二合一帽', en: '2-in-1 hat', order: 5 } },
  { id: 'miniso-simple-two-piece-hat-v1', origin: 'smartsheet' as const, sheet: '11.28同步模板', recordId: 'rZnN8l', count: 6, topCategory: 'set', person: ['01', '02', '03', '04', '05', '06'], category: { id: 'two-piece-hat', zh: '二合一帽', en: '2-in-1 hat', order: 5 } },
  { id: 'miniso-panda-set-v1', origin: 'smartsheet' as const, sheet: '11.28同步模板', recordId: 'rDPHuK', count: 10, topCategory: 'set', person: ['01', '04', '05', '06', '07'], category: { id: 'three-piece-set', zh: '三合一', en: '3-piece set', order: 1 } },
  { id: 'miniso-low-brim-cap-v1', origin: 'smartsheet' as const, sheet: '11.28同步模板', recordId: 'rB4IY2', count: 4, topCategory: 'hat', person: ['01', '02', '03', '04'], category: { id: 'baseball-cap', zh: '棒球帽', en: 'Baseball cap', order: 4 } },
  { id: 'miniso-couple-mask-v1', origin: 'smartsheet' as const, sheet: '11.28同步模板', recordId: 'rYSENM', count: 9, topCategory: 'mask', person: ['01', '04', '05', '06', '07'], category: { id: 'warm-mask', zh: '保暖口罩', en: 'Warm mask', order: 6 } },
  { id: 'miniso-upward-mask-v1', origin: 'smartsheet' as const, sheet: '11.28同步模板', recordId: 'rCB7JL', count: 5, topCategory: 'mask', person: ['01', '02', '03', '04', '05'], category: { id: 'warm-mask', zh: '保暖口罩', en: 'Warm mask', order: 6 } },
  { id: 'fairwhale-glance-earmuffs-v1', origin: 'smartsheet' as const, sheet: '11.28同步模板', recordId: 'rWvirp', brand: FAIRWHALE, count: 9, topCategory: 'earmuffs', person: ['01', '02', '03', '05', '06'], category: { id: 'earmuffs', zh: '耳罩', en: 'Earmuffs', order: 3 } },
  { id: 'fairwhale-upward-earmuffs-v1', origin: 'smartsheet' as const, sheet: '11.28同步模板', recordId: 'rIGP62', brand: FAIRWHALE, count: 7, topCategory: 'earmuffs', person: ['01', '02', '03', '04', '05'], category: { id: 'earmuffs', zh: '耳罩', en: 'Earmuffs', order: 3 } },
  { id: 'fairwhale-lifestyle-cap-v1', origin: 'smartsheet' as const, sheet: '11.28同步模板', recordId: 'rWVJc7', brand: FAIRWHALE, count: 3, topCategory: 'hat', person: ['01', '02', '03'], category: { id: 'baseball-cap', zh: '棒球帽', en: 'Baseball cap', order: 4 } },
  { id: 'fairwhale-plain-scarf-v1', origin: 'smartsheet' as const, sheet: '11.28同步模板', recordId: 'ra2HEk', brand: FAIRWHALE, count: 4, topCategory: 'scarf', person: ['01', '02', '03', '04'], category: { id: 'scarf', zh: '围巾', en: 'Scarf', order: 1 } },
  { id: 'fairwhale-stripe-scarf-v1', origin: 'smartsheet' as const, sheet: '11.28同步模板', recordId: 'rgBhF6', brand: FAIRWHALE, count: 2, topCategory: 'scarf', person: ['01', '02'], category: { id: 'scarf', zh: '围巾', en: 'Scarf', order: 1 } },
  { id: 'hat-it-knit-beanie-v1', origin: 'smartsheet' as const, sheet: '11.28同步模板', recordId: 're1oyr', brand: SHOMARNE, count: 3, topCategory: 'cap', person: ['01', '02', '03'], category: { id: 'it-cap', zh: 'IT棒球帽', en: 'IT baseball cap', order: 0 } },
  { id: 'hat-it-studio-cap-v1', origin: 'smartsheet' as const, sheet: '11.28同步模板', recordId: 'rzu8QF', brand: SHOMARNE, count: 2, topCategory: 'cap', person: ['01', '02'], category: { id: 'it-cap', zh: 'IT棒球帽', en: 'IT baseball cap', order: 0 } },
  { id: 'pierre-cardin-striped-scarf-v1', origin: 'smartsheet' as const, sheet: '12.3同步模板', recordId: 'C0gnEd', brand: PIERRE, count: 5, topCategory: 'scarf', person: ['01', '03', '04', '05'], category: { id: 'scarf', zh: '围巾', en: 'Scarf', order: 1 } },
  { id: 'pierre-cardin-gloves-v1', origin: 'smartsheet' as const, sheet: '12.3同步模板', recordId: 'rntS0x', brand: PIERRE, count: 7, topCategory: 'gloves', person: ['01', '03'], category: { id: 'gloves', zh: '手套', en: 'Gloves', order: 2 } },
  { id: 'pierre-cardin-baseball-cap-v1', origin: 'smartsheet' as const, sheet: '12.3同步模板', recordId: 'yxvM3q', brand: PIERRE, count: 7, topCategory: 'hat', person: ['01', '03', '04', '05', '06', '07'], category: { id: 'baseball-cap', zh: '棒球帽', en: 'Baseball cap', order: 4 } },
] as const

/** Workbook detail column letters in page order (image cell; prompt cell is the next column). */
const IMAGE_COLUMNS = ['D', 'F', 'H', 'J', 'L', 'N', 'P', 'R', 'T', 'V']
const PROMPT_COLUMNS = ['E', 'G', 'I', 'K', 'M', 'O', 'Q', 'S', 'U', 'W']

it('uses the catalog winter-hat prompts for private runtime samples', async () => {
  const template = await loadProductTemplate(join(templatesRoot, 'miniso-winter-hat-v1'))
  const candidateRoot = fileURLToPath(new URL('../../../../examples/product-template-review/templates-miniso/miniso-winter-hat-v1', import.meta.url))
  await validateTemplateBundle(candidateRoot, 'miniso-winter-hat-v1')
  const candidate = await loadProductTemplate(candidateRoot)
  for (const [slot, width, height] of activeTemplateSlots(template, undefined)) {
    expect(buildModelPrompt(candidate, slot, 0, width, height)).toBe(buildModelPrompt(template, slot, 0, width, height))
  }
})

for (const bundle of BUNDLES) {
  it(`keeps ${bundle.id} scene prompts in authored page order without example product descriptions`, async () => {
    const root = join(templatesRoot, bundle.id)
    const manifest = await validateTemplateBundle(root, bundle.id)
    const template = await loadProductTemplate(root)
    const source = JSON.parse(await readFile(join(root, 'source-map.json'), 'utf8')) as {
      sheet: string
      row?: number
      recordId?: string
      pages: Array<{
        slot: string
        detail: number
        imageCell?: string
        promptCell?: string
        imageField?: string
        promptField?: string
        retainedImage: string
        width: number
        height: number
        originalPrompt: string
      }>
    }
    expect(source.sheet).toBe(bundle.sheet)
    if ('recordId' in bundle) expect(source.recordId).toBe(bundle.recordId)
    else expect(source.row).toBe(bundle.row)
    expect(source.pages).toHaveLength(bundle.count)
    expect(template.supportedRanges).toEqual(['images'])
    expect(template.category).toBe(bundle.topCategory)
    expect(template.replaces).toBeUndefined()
    expect(template.detail?.release).toBe('release' in bundle ? bundle.release : 'stable')
    expect(template.detail?.taxonomy).toEqual({ brand: 'brand' in bundle ? bundle.brand : BRAND, category: bundle.category })
    expect(activeTemplateSlots(template, undefined)).toEqual(
      source.pages.map(page => [page.slot, page.width, page.height, 'model']))
    const prompts: string[] = []
    for (const [index, page] of source.pages.entries()) {
      const slot = String(index + 1).padStart(2, '0')
      expect(page.slot).toBe(slot)
      expect(page.detail).toBe(index + 1)
      if (bundle.origin === 'workbook') {
        expect(page.imageCell).toBe(`${IMAGE_COLUMNS[index]}${bundle.row}`)
        expect(page.promptCell).toBe(`${PROMPT_COLUMNS[index]}${bundle.row}`)
      } else {
        expect(page.imageField).toBe(`详情${index + 1}`)
        expect(page.promptField).toBe(`详情${index + 1}（提示词）`)
      }
      expect(page.retainedImage).toBe(`source-image${index + 1}.jpg`)
      expect(await sharp(join(root, page.retainedImage)).metadata()).toMatchObject({ width: page.width, height: page.height })
      expect(manifest.files[page.retainedImage]).toBeDefined()
      const design = template.modelSlots[slot]!
      expect(design.master).toBeUndefined()
      expect(design.identityFrom).toBeUndefined()
      expect(design.framing).not.toBe(page.originalPrompt)
      expect(design.framing).not.toMatch(/小熊|熊耳|鹿角|麋鹿|兔耳|爪印/u)
      const isPerson = bundle.person.some(personSlot => personSlot === slot)
      expect(design.person === true).toBe(isPerson)
      if (!isPerson) expect(design.color).toBe('hero')
      const prompt = buildModelPrompt(template, slot, 0, page.width, page.height)
      expect(prompt).toContain(design.framing)
      expect(prompt).not.toContain(page.originalPrompt)
      expect(prompt).toContain('Product references start at image 1')
      expect(prompt).toContain('参考图中没有的部件不得新增')
      expect(prompt).toContain('一律执行为留白')
      expect(prompt).toContain('不要在画面角落或边缘添加商品缩略图')
      expect(prompt.split(SKIN).length - 1).toBe(isPerson ? 1 : 0)
      prompts.push(`PAGE ${slot}\n${prompt}`)
    }
    await expect(`${prompts.join('\n\n')}\n`).toMatchFileSnapshot(`./expected/${bundle.id}-prompts.expected.txt`)
  })
}
