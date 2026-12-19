import { cp, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, expect, it } from 'vitest'
import sharp from 'sharp'
import type { ProductTemplate } from '../src/template.ts'
import {
  assertTemplateServesRange, buildModelPrompt, computeTemplateManifest, listProductTemplates,
  loadProductTemplate, validateTemplateBundle,
} from '../src/template.ts'
import { runImagesBranch, templateSlots } from '../src/images.ts'
import type { ProductPipelineRange } from '../src/types.ts'

const templates = fileURLToPath(new URL('../templates', import.meta.url))
let root: string | undefined
afterEach(async () => { if (root !== undefined) await rm(root, { recursive: true, force: true }) })

/** Person-marked pages per MINISO prompt-only bundle, authored from the workbook prompts. */
const MINISO_PERSON: Record<string, readonly string[]> = {
  'miniso-winter-hat-v1': ['01', '04', '05', '06', '07', '08'],
  'miniso-three-piece-set-v1': ['01', '04', '05', '07', '08'],
  'miniso-touchscreen-gloves-v1': ['01', '02', '04', '05', '06', '07'],
  'miniso-antler-gloves-v1': ['01', '02', '03', '04', '05', '06', '07'],
  'miniso-rabbit-gloves-v1': ['01', '02', '04', '05', '06', '07', '08'],
  'miniso-earmuffs-v1': ['01', '04', '05', '06', '07', '08', '09'],
  'miniso-scarf-v1': ['01', '04', '05', '06', '07', '08'],
  'miniso-baseball-cap-v1': ['01', '03', '04', '05', '06', '07'],
  'miniso-two-piece-hat-v1': ['01', '04', '05', '07', '08'],
  'miniso-warm-mask-v1': ['01', '04', '05', '06', '07', '08', '09'],
  'miniso-cat-ear-hat-v1': ['01', '04', '05', '06', '07', '08', '09'],
  'miniso-cable-earflap-hat-v1': ['01', '04', '05', '06', '07', '08'],
  'miniso-ribbed-beanie-v1': ['01', '04', '05', '06', '07', '08', '09'],
  'miniso-plush-bucket-hat-v1': ['01', '04', '05', '06'],
  'miniso-outdoor-knit-hat-v1': ['01', '02', '03', '04', '05', '06'],
  'miniso-snapshot-bucket-hat-v1': ['01', '02', '03', '04'],
  'miniso-mohair-scarf-v1': ['01', '04', '05', '06', '07', '08'],
  'miniso-braided-scarf-v1': ['01', '04', '05', '07'],
  'miniso-blue-plaid-scarf-v1': ['01', '04', '05', '06', '07', '08', '09'],
  'miniso-geometric-scarf-v1': ['01', '04', '05', '06'],
  'miniso-covered-scarf-v1': ['01', '02', '03', '04'],
  'miniso-chunky-knit-scarf-v1': ['01', '02'],
  'miniso-fine-knit-gloves-v1': ['02'],
  'miniso-mirror-two-piece-hat-v1': ['01', '04', '05', '06', '07', '08', '09'],
  'miniso-simple-two-piece-hat-v1': ['01', '02', '03', '04', '05', '06'],
  'miniso-panda-set-v1': ['01', '04', '05', '06', '07'],
  'miniso-low-brim-cap-v1': ['01', '02', '03', '04'],
  'miniso-couple-mask-v1': ['01', '04', '05', '06', '07'],
  'miniso-upward-mask-v1': ['01', '02', '03', '04', '05'],
}
/** Person-marked pages on the new Pierre Cardin prompt-only bundles. */
const PIERRE_PERSON: Record<string, readonly string[]> = {
  'pierre-cardin-striped-scarf-v1': ['01', '03', '04', '05'],
  'pierre-cardin-gloves-v1': ['01', '03'],
  'pierre-cardin-baseball-cap-v1': ['01', '03', '04', '05', '06', '07'],
}
/** Person-marked pages on the smartsheet prompt-only bundles under Mark Fairwhale. */
const SHEET_PERSON: Record<string, readonly string[]> = {
  'fairwhale-winter-hat-v1': ['01', '02', '03', '05', '06'],
  'fairwhale-plaid-scarf-v1': ['01', '02', '03', '04', '05'],
  'fairwhale-baseball-cap-v1': ['01', '02', '03', '05', '06'],
  'fairwhale-earmuffs-v1': ['01', '02', '03', '05', '06'],
  'fairwhale-warm-mask-v1': ['01', '02', '03', '05', '06'],
  'fairwhale-glance-earmuffs-v1': ['01', '02', '03', '05', '06'],
  'fairwhale-upward-earmuffs-v1': ['01', '02', '03', '04', '05'],
  'fairwhale-lifestyle-cap-v1': ['01', '02', '03'],
  'fairwhale-plain-scarf-v1': ['01', '02', '03', '04'],
  'fairwhale-stripe-scarf-v1': ['01', '02'],
}
/** Shelf category id per MINISO bundle. */
const MINISO_CATEGORY: Record<string, string> = {
  'miniso-winter-hat-v1': 'winter-hat',
  'miniso-three-piece-set-v1': 'three-piece-set',
  'miniso-touchscreen-gloves-v1': 'gloves',
  'miniso-antler-gloves-v1': 'gloves',
  'miniso-rabbit-gloves-v1': 'gloves',
  'miniso-earmuffs-v1': 'earmuffs',
  'miniso-scarf-v1': 'scarf',
  'miniso-baseball-cap-v1': 'baseball-cap',
  'miniso-two-piece-hat-v1': 'two-piece-hat',
  'miniso-warm-mask-v1': 'warm-mask',
  'fairwhale-winter-hat-v1': 'winter-hat',
  'fairwhale-plaid-scarf-v1': 'scarf',
  'fairwhale-baseball-cap-v1': 'baseball-cap',
  'fairwhale-earmuffs-v1': 'earmuffs',
  'fairwhale-warm-mask-v1': 'warm-mask',
  'miniso-cat-ear-hat-v1': 'winter-hat',
  'miniso-cable-earflap-hat-v1': 'winter-hat',
  'miniso-ribbed-beanie-v1': 'winter-hat',
  'miniso-plush-bucket-hat-v1': 'winter-hat',
  'miniso-outdoor-knit-hat-v1': 'winter-hat',
  'miniso-snapshot-bucket-hat-v1': 'winter-hat',
  'miniso-mohair-scarf-v1': 'scarf',
  'miniso-braided-scarf-v1': 'scarf',
  'miniso-blue-plaid-scarf-v1': 'scarf',
  'miniso-geometric-scarf-v1': 'scarf',
  'miniso-covered-scarf-v1': 'scarf',
  'miniso-chunky-knit-scarf-v1': 'scarf',
  'miniso-fine-knit-gloves-v1': 'gloves',
  'miniso-mirror-two-piece-hat-v1': 'two-piece-hat',
  'miniso-simple-two-piece-hat-v1': 'two-piece-hat',
  'miniso-panda-set-v1': 'three-piece-set',
  'miniso-low-brim-cap-v1': 'baseball-cap',
  'miniso-couple-mask-v1': 'warm-mask',
  'miniso-upward-mask-v1': 'warm-mask',
  'fairwhale-glance-earmuffs-v1': 'earmuffs',
  'fairwhale-upward-earmuffs-v1': 'earmuffs',
  'fairwhale-lifestyle-cap-v1': 'baseball-cap',
  'fairwhale-plain-scarf-v1': 'scarf',
  'fairwhale-stripe-scarf-v1': 'scarf',
}

it('adds the business skin-texture wording only to packaged person photographs', async () => {
  const skin = '可见毛孔、细微雀斑、毛孔质感、肤色不均'
  for (const entry of await readdir(templates, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue
    await validateTemplateBundle(join(templates, entry.name), entry.name)
    const template = await loadProductTemplate(join(templates, entry.name))
    // hat-fairwhale-v1 ships with no `person` marks: its approvedPromptHashes cover prompts without the
    // skin-texture wording. Marking pages 01-03 and 05-06 changes those prompts and needs new prompt
    // acceptance, so that product decision is tracked in #184 and this records the shipped state.
    let portraits: readonly string[]
    if (entry.name === 'hat-fairwhale-v1') portraits = []
    else if (entry.name.startsWith('scarf-fairwhale-')) portraits = ['01', '02', '03', '04', '05']
    else if (entry.name.startsWith('hat-')) portraits = Object.keys(template.modelSlots)
    else if (entry.name === 'scarf-universal-v1') portraits = ['01', '04', '05', '07']
    else if (entry.name === 'scarf-pierre-cardin-v1') portraits = ['01', '04', '05', '06']
    else if (entry.name.startsWith('miniso-')) portraits = MINISO_PERSON[entry.name]!
    else if (entry.name.startsWith('fairwhale-')) portraits = SHEET_PERSON[entry.name]!
    else if (entry.name.startsWith('pierre-cardin-')) portraits = PIERRE_PERSON[entry.name]!
    else throw new Error(`no person-page list for ${entry.name}`)
    for (const [id, slot] of Object.entries(template.modelSlots)) {
      const person = portraits.includes(id)
      expect(slot.person === true, `${entry.name}/${id}`).toBe(person)
      const prompt = buildModelPrompt(template, id, 0, 790, 1243)
      expect(prompt.split(skin).length - 1, `${entry.name}/${id}`).toBe(person ? 1 : 0)
    }
  }
}, 30_000)

it('leaves unmarked and explicitly non-person photographs without skin-texture wording', async () => {
  const template = await loadProductTemplate(join(templates, 'scarf-universal-v1'))
  for (const person of [undefined, false]) {
    const modelSlots = { ...template.modelSlots, '01': { ...template.modelSlots['01']!, person } }
    expect(buildModelPrompt({ ...template, modelSlots }, '01', 0, 790, 1243))
      .not.toContain('可见毛孔、细微雀斑、毛孔质感、肤色不均')
  }
})

it('offers the packaged cap and scarf shelves and leaves the eleven-page legacy callable', async () => {
  /** Paid and information page counts each packaged bundle publishes, in authored shelf order. */
  const shelf: Record<string, readonly [number, number]> = {
    'hat-closeup-ulzzang-v2': [4, 3],
    'hat-it-street-style-v1': [6, 2],
    'hat-it-knit-beanie-v1': [3, 0],
    'hat-it-studio-cap-v1': [2, 0],
    'scarf-universal-v1': [9, 1],
    'scarf-pierre-cardin-v1': [9, 1],
    'pierre-cardin-striped-scarf-v1': [5, 0],
    'pierre-cardin-gloves-v1': [7, 0],
    'pierre-cardin-baseball-cap-v1': [7, 0],
    'miniso-winter-hat-v1': [10, 0],
    'miniso-cat-ear-hat-v1': [10, 0],
    'miniso-cable-earflap-hat-v1': [10, 0],
    'miniso-ribbed-beanie-v1': [10, 0],
    'miniso-plush-bucket-hat-v1': [8, 0],
    'miniso-outdoor-knit-hat-v1': [6, 0],
    'miniso-snapshot-bucket-hat-v1': [4, 0],
    'miniso-three-piece-set-v1': [10, 0],
    'miniso-panda-set-v1': [10, 0],
    'miniso-scarf-v1': [10, 0],
    'miniso-mohair-scarf-v1': [10, 0],
    'miniso-braided-scarf-v1': [10, 0],
    'miniso-blue-plaid-scarf-v1': [10, 0],
    'miniso-geometric-scarf-v1': [9, 0],
    'miniso-covered-scarf-v1': [4, 0],
    'miniso-chunky-knit-scarf-v1': [2, 0],
    'miniso-touchscreen-gloves-v1': [10, 0],
    'miniso-antler-gloves-v1': [9, 0],
    'miniso-rabbit-gloves-v1': [10, 0],
    'miniso-fine-knit-gloves-v1': [3, 0],
    'miniso-earmuffs-v1': [10, 0],
    'miniso-baseball-cap-v1': [9, 0],
    'miniso-low-brim-cap-v1': [4, 0],
    'miniso-two-piece-hat-v1': [10, 0],
    'miniso-mirror-two-piece-hat-v1': [10, 0],
    'miniso-simple-two-piece-hat-v1': [6, 0],
    'miniso-warm-mask-v1': [10, 0],
    'miniso-couple-mask-v1': [9, 0],
    'miniso-upward-mask-v1': [5, 0],
    'fairwhale-winter-hat-v1': [9, 0],
    'hat-fairwhale-v1': [7, 2],
    'scarf-fairwhale-v2': [8, 1],
    'fairwhale-plaid-scarf-v1': [8, 0],
    'fairwhale-plain-scarf-v1': [4, 0],
    'fairwhale-stripe-scarf-v1': [2, 0],
    'fairwhale-earmuffs-v1': [9, 0],
    'fairwhale-glance-earmuffs-v1': [9, 0],
    'fairwhale-upward-earmuffs-v1': [7, 0],
    'fairwhale-baseball-cap-v1': [9, 0],
    'fairwhale-lifestyle-cap-v1': [3, 0],
    'fairwhale-warm-mask-v1': [9, 0],
  }
  const choices = await listProductTemplates(templates)
  expect(choices.map(choice => choice.workflowId)).toEqual(Object.keys(shelf))
  expect(choices.filter(choice => choice.release === 'stable').map(choice => [choice.workflowId, choice.name.zh, choice.category.zh]))
    .toEqual([['hat-closeup-ulzzang-v2', '年轻人群25-40', 'IT棒球帽'],
      ['hat-it-street-style-v1', '男女街头穿搭', 'IT棒球帽'],
      ['hat-it-knit-beanie-v1', '型麦·编织帽', 'IT棒球帽'],
      ['hat-it-studio-cap-v1', '型麦·棚拍棒球帽', 'IT棒球帽'],
      ['scarf-universal-v1', '围巾·通用', '围巾'],
      ['scarf-pierre-cardin-v1', '皮卡·围巾', '围巾'],
      ['pierre-cardin-striped-scarf-v1', '皮卡·条纹流苏围巾', '围巾'],
      ['pierre-cardin-gloves-v1', '皮卡·手套', '手套'],
      ['pierre-cardin-baseball-cap-v1', '皮卡·棒球帽', '棒球帽'],
      ['miniso-winter-hat-v1', '名创·小熊耳朵冬帽', '冬帽'],
      ['miniso-cat-ear-hat-v1', '名创·猫耳针织帽', '冬帽'],
      ['miniso-cable-earflap-hat-v1', '名创·麻花护耳帽', '冬帽'],
      ['miniso-ribbed-beanie-v1', '名创·罗纹翻边冷帽', '冬帽'],
      ['miniso-plush-bucket-hat-v1', '名创·毛绒渔夫帽', '冬帽'],
      ['miniso-outdoor-knit-hat-v1', '名创·户外针织帽', '冬帽'],
      ['miniso-snapshot-bucket-hat-v1', '名创·随拍渔夫帽', '冬帽'],
      ['miniso-three-piece-set-v1', '名创·小熊三件套', '三合一'],
      ['miniso-panda-set-v1', '名创·熊猫三件套', '三合一'],
      ['miniso-scarf-v1', '名创·围巾', '围巾'],
      ['miniso-mohair-scarf-v1', '名创·马海毛围巾', '围巾'],
      ['miniso-braided-scarf-v1', '名创·编织围巾', '围巾'],
      ['miniso-blue-plaid-scarf-v1', '名创·蓝白格纹围巾', '围巾'],
      ['miniso-geometric-scarf-v1', '名创·几何围巾', '围巾'],
      ['miniso-covered-scarf-v1', '名创·遮口针织围巾', '围巾'],
      ['miniso-chunky-knit-scarf-v1', '名创·粗针织围巾', '围巾'],
      ['miniso-touchscreen-gloves-v1', '名创·触屏针织手套', '手套'],
      ['miniso-antler-gloves-v1', '名创·鹿角半指手套', '手套'],
      ['miniso-rabbit-gloves-v1', '名创·兔子翻盖半指手套', '手套'],
      ['miniso-fine-knit-gloves-v1', '名创·细针织手套', '手套'],
      ['miniso-earmuffs-v1', '名创·耳罩', '耳罩'],
      ['miniso-baseball-cap-v1', '名创·棒球帽', '棒球帽'],
      ['miniso-low-brim-cap-v1', '名创·压檐棒球帽', '棒球帽'],
      ['miniso-two-piece-hat-v1', '名创·二合一帽', '二合一帽'],
      ['miniso-mirror-two-piece-hat-v1', '名创·对镜二合一帽', '二合一帽'],
      ['miniso-simple-two-piece-hat-v1', '名创·简约二合一帽', '二合一帽'],
      ['miniso-warm-mask-v1', '名创·保暖口罩', '保暖口罩'],
      ['miniso-couple-mask-v1', '名创·情侣口罩', '保暖口罩'],
      ['miniso-upward-mask-v1', '名创·仰拍口罩', '保暖口罩'],
      ['fairwhale-winter-hat-v1', '马克华菲·冬帽', '冬帽'],
      ['hat-fairwhale-v1', '马克华菲·帽子', '帽子'],
      ['scarf-fairwhale-v2', '马克华菲·围巾', '围巾'],
      ['fairwhale-plaid-scarf-v1', '马克华菲·格纹围巾', '围巾'],
      ['fairwhale-plain-scarf-v1', '马克华菲·极简围巾', '围巾'],
      ['fairwhale-stripe-scarf-v1', '马克华菲·条纹围巾', '围巾'],
      ['fairwhale-earmuffs-v1', '马克华菲·耳罩', '耳罩'],
      ['fairwhale-glance-earmuffs-v1', '马克华菲·回眸耳罩', '耳罩'],
      ['fairwhale-upward-earmuffs-v1', '马克华菲·仰头耳罩', '耳罩'],
      ['fairwhale-baseball-cap-v1', '马克华菲·棒球帽', '棒球帽'],
      ['fairwhale-lifestyle-cap-v1', '马克华菲·生活方式棒球帽', '棒球帽'],
      ['fairwhale-warm-mask-v1', '马克华菲·口罩', '保暖口罩']])
  expect(Object.fromEntries(choices.flatMap(choice => choice.provider === undefined ? [] : [[choice.workflowId, choice.provider]])))
    .toEqual({
      'hat-it-street-style-v1': '李剑',
      'scarf-universal-v1': '周强',
      'scarf-pierre-cardin-v1': '周强',
      'pierre-cardin-striped-scarf-v1': '徐浩泽',
      'pierre-cardin-gloves-v1': '徐浩泽',
      'pierre-cardin-baseball-cap-v1': '徐浩泽',
      'miniso-winter-hat-v1': '周强',
      'miniso-three-piece-set-v1': '周强',
      'miniso-scarf-v1': '林成钩',
      'miniso-touchscreen-gloves-v1': '周强',
      'miniso-antler-gloves-v1': '周强',
      'miniso-rabbit-gloves-v1': '周强',
      'miniso-earmuffs-v1': '刘蓬霞',
      'miniso-baseball-cap-v1': '林成钩',
      'miniso-two-piece-hat-v1': '林成钩',
      'miniso-warm-mask-v1': '刘蓬霞',
      'fairwhale-winter-hat-v1': '林成钩',
      'hat-fairwhale-v1': '周强',
      'scarf-fairwhale-v2': '周强',
      'fairwhale-plaid-scarf-v1': '周强',
      'fairwhale-earmuffs-v1': '刘蓬霞',
      'fairwhale-baseball-cap-v1': '林成钩',
      'fairwhale-warm-mask-v1': '刘蓬霞',
      'hat-it-knit-beanie-v1': '黄友鹏',
      'hat-it-studio-cap-v1': '黄友鹏',
      'miniso-cat-ear-hat-v1': '林成钩',
      'miniso-cable-earflap-hat-v1': '林成钩',
      'miniso-ribbed-beanie-v1': '刘蓬霞',
      'miniso-plush-bucket-hat-v1': '林成钩',
      'miniso-outdoor-knit-hat-v1': '黄友鹏',
      'miniso-snapshot-bucket-hat-v1': '黄友鹏',
      'miniso-panda-set-v1': '林成钩',
      'miniso-mohair-scarf-v1': '林成钩',
      'miniso-braided-scarf-v1': '刘蓬霞',
      'miniso-blue-plaid-scarf-v1': '林成钩',
      'miniso-geometric-scarf-v1': '林成钩',
      'miniso-covered-scarf-v1': '黄友鹏',
      'miniso-chunky-knit-scarf-v1': '黄友鹏',
      'miniso-fine-knit-gloves-v1': '黄友鹏',
      'miniso-low-brim-cap-v1': '黄友鹏',
      'miniso-mirror-two-piece-hat-v1': '刘蓬霞',
      'miniso-simple-two-piece-hat-v1': '黄友鹏',
      'miniso-couple-mask-v1': '林成钩',
      'miniso-upward-mask-v1': '黄友鹏',
      'fairwhale-plain-scarf-v1': '黄友鹏',
      'fairwhale-stripe-scarf-v1': '黄友鹏',
      'fairwhale-glance-earmuffs-v1': '刘蓬霞',
      'fairwhale-upward-earmuffs-v1': '林成钩',
      'fairwhale-lifestyle-cap-v1': '黄友鹏',
    })
  expect(choices.find(choice => choice.release === 'stable')?.supportedRanges).toEqual(['images', 'all'])
  for (const choice of choices) {
    expect([choice.paidCount, choice.informationCount]).toEqual(shelf[choice.workflowId])
    let brandId = 'shomarne'
    if (choice.workflowId === 'scarf-universal-v1') brandId = 'universal'
    else if (choice.workflowId === 'scarf-pierre-cardin-v1' || choice.workflowId.startsWith('pierre-cardin-')) brandId = 'pierre-cardin'
    else if (choice.workflowId.startsWith('miniso-')) brandId = 'miniso'
    else if (choice.workflowId.includes('fairwhale')) brandId = 'mark-fairwhale'
    let categoryId = 'cap'
    if (choice.workflowId.startsWith('scarf-')) categoryId = 'scarf'
    else if (choice.workflowId === 'pierre-cardin-striped-scarf-v1') categoryId = 'scarf'
    else if (choice.workflowId.startsWith('pierre-cardin-gloves-')) categoryId = 'gloves'
    else if (choice.workflowId.startsWith('pierre-cardin-baseball-cap-')) categoryId = 'baseball-cap'
    else if (choice.workflowId.startsWith('miniso-') || choice.workflowId.startsWith('fairwhale-')) categoryId = MINISO_CATEGORY[choice.workflowId]!
    else if (choice.workflowId === 'hat-fairwhale-v1') categoryId = 'hat'
    else if (choice.workflowId === 'hat-closeup-ulzzang-v2' || choice.workflowId.startsWith('hat-it-')) categoryId = 'it-cap'
    expect([choice.brand.id, choice.category.id]).toEqual([brandId, categoryId])
    expect((await sharp(Buffer.from(choice.preview.split(',')[1]!, 'base64')).metadata()).format).toBe('jpeg')
    let sampleCount = 1
    if (['scarf-universal-v1', 'scarf-pierre-cardin-v1', 'hat-fairwhale-v1', 'scarf-fairwhale-v2'].includes(choice.workflowId)) sampleCount = 9
    else if (choice.workflowId.startsWith('miniso-') || choice.workflowId.startsWith('fairwhale-') || choice.workflowId.startsWith('hat-it-') || choice.workflowId.startsWith('pierre-cardin-')) {
      sampleCount = shelf[choice.workflowId]![0]
    }
    expect(choice.previews).toHaveLength(sampleCount)
    expect(Buffer.from(choice.preview.split(',')[1]!, 'base64')
      .equals(await readFile(join(templates, choice.workflowId, 'preview.jpg')))).toBe(true)
    if (sampleCount === 1) expect(choice.previews[0]).toBe(choice.preview)
    let sampleNames: string[]
    if (choice.workflowId.startsWith('miniso-') || choice.workflowId.startsWith('fairwhale-') || choice.workflowId.startsWith('pierre-cardin-')
      || choice.workflowId === 'hat-it-knit-beanie-v1' || choice.workflowId === 'hat-it-studio-cap-v1') {
      sampleNames = choice.previews.map((_, index) => `source-image${index + 1}.jpg`)
    } else if (choice.workflowId === 'hat-it-street-style-v1') {
      sampleNames = ['source-image1.png', 'source-image5.png', 'source-image2.png', 'source-image6.png', 'source-image3.png', 'source-image4.png']
    } else if (sampleCount > 1) {
      sampleNames = choice.previews.map((_, index) => choice.workflowId === 'hat-fairwhale-v1' && index === 0
        ? 'preview.jpg' : `preview-${String(index + 1).padStart(2, '0')}.jpg`)
    } else {
      sampleNames = []
    }
    for (const [index, name] of sampleNames.entries()) {
      const url = choice.previews[index]!
      expect(url.startsWith(name.endsWith('.png') ? 'data:image/png;base64,' : 'data:image/jpeg;base64,')).toBe(true)
      expect(Buffer.from(url.split(',')[1]!, 'base64').equals(await readFile(join(templates, choice.workflowId, name)))).toBe(true)
    }
    const template = await loadProductTemplate(join(templates, choice.workflowId))
    const slots = templateSlots(template)
    expect(slots.filter(slot => slot[3] === 'model')).toHaveLength(choice.paidCount)
    expect(slots.map(slot => slot[0]).slice(0, 2)).toEqual(['01', '02'])
    expect(buildModelPrompt(template, '01', 0, 790, 1243)).toContain(template.detail!.photography)
  }
  const legacy = await loadProductTemplate(join(templates, 'hat-62604171-v1'))
  expect(templateSlots(legacy)).toHaveLength(11)
}, 30_000)

it('keeps the four released portrait prompts in their authored page order', async () => {
  const template = await loadProductTemplate(join(templates, 'hat-closeup-ulzzang-v1'))
  const prompts = ['01', '03', '04', '05'].map((id) => {
    const slot = template.detail!.slots.find(page => page[0] === id)!
    return `PAGE ${id}\n${buildModelPrompt(template, id, 0, slot[1], slot[2])}`
  }).join('\n\n') + '\n'
  await expect(prompts).toMatchFileSnapshot('./expected/hat-closeup-ulzzang-v1-prompts.expected.txt')
})

/** One shelf axis value as a bundle authors it. */
type Taxon = { id: string; zh: string; en: string; order: number }

const SHOMARNE: Taxon = { id: 'shomarne', zh: '型麦', en: 'SHOMARNE', order: 0 }
const MINISO: Taxon = { id: 'miniso', zh: '名创', en: 'MINISO', order: 1 }
const CAP: Taxon = { id: 'cap', zh: '棒球帽', en: 'Baseball cap', order: 0 }
const SCARF: Taxon = { id: 'scarf', zh: '围巾', en: 'Scarf', order: 1 }

/**
 * Copy the close-up bundle into `root` under `id` with the supplied shelf and
 * ranges, hashing it the way the authoring script does.
 */
async function shelve(
  root: string,
  id: string,
  brand: Taxon,
  category: Taxon,
  supportedRanges: readonly ProductPipelineRange[] = ['main-sku', 'images', 'all'],
): Promise<void> {
  const folder = join(root, id)
  await cp(join(templates, 'hat-closeup-ulzzang-v1'), folder, { recursive: true })
  const data = JSON.parse(await readFile(join(folder, 'template.json'), 'utf8')) as Record<string, unknown>
  data.version = id
  data.supportedRanges = supportedRanges
  ;(data.detail as Record<string, unknown>).taxonomy = { brand, category }
  await writeFile(join(folder, 'template.json'), `${JSON.stringify(data, null, 2)}\n`)
  await writeFile(join(folder, 'manifest.json'), `${JSON.stringify(await computeTemplateManifest(folder), null, 2)}\n`)
}

it('shelves the catalog by authored brand and category order, then bundle id', async () => {
  root = await mkdtemp(join(tmpdir(), 'dsh-template-shelf-'))
  await shelve(root, 'miniso-cap-v1', MINISO, CAP)
  await shelve(root, 'shomarne-scarf-v1', SHOMARNE, SCARF, ['images'])
  await shelve(root, 'shomarne-cap-b-v1', SHOMARNE, CAP)
  await shelve(root, 'shomarne-cap-a-v1', SHOMARNE, CAP)

  const choices = await listProductTemplates(root)

  expect(choices.map(choice => choice.workflowId))
    .toEqual(['shomarne-cap-a-v1', 'shomarne-cap-b-v1', 'shomarne-scarf-v1', 'miniso-cap-v1'])
  expect(choices[2]!.supportedRanges).toEqual(['images'])
  expect(choices[2]!.category.zh).toBe('围巾')
})

it('hashes a bundle that has no manifest yet, and keeps recorded kinds when it has one', async () => {
  root = await mkdtemp(join(tmpdir(), 'dsh-template-author-'))
  await writeFile(join(root, 'template.json'), JSON.stringify({ version: 'scarf-v1' }))
  await writeFile(join(root, 'preview.jpg'), 'preview bytes')

  const authored = await computeTemplateManifest(root)
  expect(authored.version).toBe('scarf-v1')
  expect(Object.fromEntries(Object.entries(authored.files).map(([name, file]) => [name, file.kind])))
    .toEqual({ 'template.json': 'template', 'preview.jpg': 'asset' })

  await writeFile(join(root, 'manifest.json'), JSON.stringify({
    ...authored,
    files: { ...authored.files, 'preview.jpg': { ...authored.files['preview.jpg']!, kind: 'preview' } },
  }))
  expect((await computeTemplateManifest(root)).files['preview.jpg']!.kind).toBe('preview')
})

it('refuses to hash a bundle whose template.json is not an object', async () => {
  root = await mkdtemp(join(tmpdir(), 'dsh-template-shelf-'))
  await writeFile(join(root, 'template.json'), '"not a bundle"')

  await expect(computeTemplateManifest(root)).rejects.toThrow('template.json is not an object')
})

it('refuses to hash a bundle whose template.json holds CRLF line endings', async () => {
  root = await mkdtemp(join(tmpdir(), 'dsh-template-shelf-'))
  await writeFile(join(root, 'template.json'), '{\r\n  "version": "hat-crlf-v1"\r\n}\r\n')

  await expect(computeTemplateManifest(root)).rejects.toThrow('template.json is not LF')
})

it('refuses a catalog that labels one shelf id two different ways', async () => {
  root = await mkdtemp(join(tmpdir(), 'dsh-template-shelf-'))
  await shelve(root, 'shomarne-cap-v1', SHOMARNE, CAP)
  await shelve(root, 'rival-cap-v1', { ...SHOMARNE, zh: '型麦服饰' }, CAP)

  await expect(listProductTemplates(root)).rejects.toThrow('disagrees with')
})

it('admits only the ranges a bundle declares', async () => {
  const cap = await loadProductTemplate(join(templates, 'hat-62604171-v1'))
  const scarf: ProductTemplate = { ...cap, supportedRanges: ['images'] }

  expect(() => { assertTemplateServesRange(cap, 'hat-62604171-v1', undefined) }).not.toThrow()
  expect(() => { assertTemplateServesRange(cap, 'hat-62604171-v1', 'main-sku') }).not.toThrow()
  expect(() => { assertTemplateServesRange(scarf, 'scarf-v1', 'images') }).not.toThrow()
  expect(() => { assertTemplateServesRange(scarf, 'scarf-v1', 'main-sku') })
    .toThrow('does not serve range main-sku')
  expect(() => { assertTemplateServesRange(scarf, 'scarf-v1', undefined) })
    .toThrow('requires an explicit range')
})

it('refuses corrupted bundles before generation', async () => {
  root = await mkdtemp(join(tmpdir(), 'dsh-template-test-'))
  await cp(join(templates, 'hat-closeup-ulzzang-v1'), root, { recursive: true })
  await writeFile(join(root, 'preview.jpg'), 'broken')
  await expect(validateTemplateBundle(root, 'hat-closeup-ulzzang-v1')).rejects.toThrow('corrupted')
})

it('requires exactly one parameter slot when a bundle declares its page inclusion policy', async () => {
  root = await mkdtemp(join(tmpdir(), 'dsh-template-parameters-'))
  await cp(join(templates, 'hat-closeup-ulzzang-v1'), root, { recursive: true })
  const template = await loadProductTemplate(root)
  for (const slots of [[], [['02', 790, 730, 'parameters'], ['09', 790, 730, 'parameters']]]) {
    await writeFile(join(root, 'template.json'), JSON.stringify({ ...template,
      detail: { ...template.detail, parameterPage: { alwaysPresent: true },
        slots: [['01', 790, 1243, 'model'], ...slots] },
    }))
    await expect(loadProductTemplate(root)).rejects.toThrow('requires exactly one parameter slot')
  }
})

it('requires hashes for every referenced preview and fixed image', async () => {
  root = await mkdtemp(join(tmpdir(), 'dsh-template-test-'))
  await cp(join(templates, 'hat-closeup-ulzzang-v1'), root, { recursive: true })
  const manifest = JSON.parse(await readFile(join(root, 'manifest.json'), 'utf8')) as { files: Record<string, unknown> }
  delete manifest.files['preview.jpg']
  await writeFile(join(root, 'manifest.json'), JSON.stringify(manifest))
  await expect(validateTemplateBundle(root, 'hat-closeup-ulzzang-v1')).rejects.toThrow('unverified template asset')
})

for (const name of ['scarf-universal-v1', 'scarf-pierre-cardin-v1']) {
  it(`refuses unverified parameter artwork, mismatched image sizes, and out-of-page value columns in ${name}`, async () => {
    root = await mkdtemp(join(tmpdir(), 'dsh-template-artwork-'))
    await cp(join(templates, name), root, { recursive: true })
    const template = await loadProductTemplate(root)
    const artwork = template.detail!.parameterPage!.artwork!
    for (const [invalid, reason] of [
      [{ ...artwork, asset: 'preview.jpg' }, 'artwork size differs'],
      [{ ...artwork, layout: { ...artwork.layout, left: 700 } }, 'value area exceeds'],
      [{ ...artwork, layout: { ...artwork.layout, top: 600 } }, 'value area exceeds'],
      [{ ...artwork, layout: { ...artwork.layout, fontSize: 50 } }, 'value area exceeds'],
    ] as const) {
      await writeFile(join(root, 'template.json'), JSON.stringify({ ...template,
        detail: { ...template.detail, parameterPage: { alwaysPresent: true, artwork: invalid } },
      }) + '\n')
      await writeFile(join(root, 'manifest.json'), JSON.stringify(await computeTemplateManifest(root)))
      await expect(validateTemplateBundle(root, name)).rejects.toThrow(reason)
    }
    await writeFile(join(root, 'template.json'), JSON.stringify(template) + '\n')
    const manifest = await computeTemplateManifest(root)
    const files = { ...manifest.files }
    delete files['parameter-10.png']
    await writeFile(join(root, 'manifest.json'), JSON.stringify({ ...manifest, files }))
    await expect(validateTemplateBundle(root, name)).rejects.toThrow('unverified template asset parameter-10.png')
  })
}

it('keeps successful information pages when a sibling page fails and retries without paid calls', async () => {
  root = await mkdtemp(join(tmpdir(), 'dsh-template-layout-'))
  const template = await loadProductTemplate(join(templates, 'hat-closeup-ulzzang-v1'))
  if (template.detail === undefined) throw new Error('missing detail design')
  const design: ProductTemplate = { ...template, fixedSlots: { '02': 'missing.jpg', '09': 'fixed-09.jpg' },
    detail: { ...template.detail, slots: [['02', 790, 681, 'fixed'], ['09', 790, 688, 'fixed']] } }
  const input = {
    classification: { colors: [], details: [], warnings: [] }, prepared: [], namedDetails: [],
    template: design,
    templateRoot: join(templates, 'hat-closeup-ulzzang-v1'), baseName: 'cap', stagingRoot: root,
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


it('rejects duplicate, unreadable, and wrong-format preview samples', async () => {
  root = await mkdtemp(join(tmpdir(), 'dsh-template-previews-'))
  await cp(join(templates, 'hat-closeup-ulzzang-v1'), root, { recursive: true })
  const template = await loadProductTemplate(root)
  const detail = template.detail
  if (detail === undefined) throw new Error('expected a detail design')
  const jpeg = await sharp({ create: { width: 8, height: 8, channels: 3, background: '#ffffff' } }).jpeg().toBuffer()
  const png = await sharp({ create: { width: 8, height: 8, channels: 3, background: '#ffffff' } }).png().toBuffer()
  await writeFile(join(root, 'preview-02.jpg'), jpeg)
  const base = root
  const publish = async (previews: readonly string[]): Promise<void> => {
    await writeFile(join(base, 'template.json'), `${JSON.stringify({ ...template, detail: { ...detail, previews } })}\n`)
    await writeFile(join(base, 'manifest.json'), `${JSON.stringify(await computeTemplateManifest(base))}\n`)
  }
  await publish(['preview.jpg', 'preview-02.jpg'])
  await expect(validateTemplateBundle(root, 'hat-closeup-ulzzang-v1')).resolves.toHaveProperty('version', 'hat-closeup-ulzzang-v1')
  await publish(['preview.jpg', 'preview.jpg'])
  await expect(validateTemplateBundle(root, 'hat-closeup-ulzzang-v1')).rejects.toThrow('duplicate preview sample preview.jpg')
  await writeFile(join(root, 'notes.txt'), 'not an image')
  await publish(['notes.txt'])
  await expect(validateTemplateBundle(root, 'hat-closeup-ulzzang-v1')).rejects.toThrow('preview sample notes.txt must be JPEG or PNG')
  await writeFile(join(root, 'preview-02.jpg'), 'not really jpeg')
  await publish(['preview-02.jpg'])
  await expect(validateTemplateBundle(root, 'hat-closeup-ulzzang-v1')).rejects.toThrow('preview sample preview-02.jpg must be JPEG or PNG')
  await writeFile(join(root, 'preview-02.jpg'), png)
  await publish(['preview-02.jpg'])
  await expect(validateTemplateBundle(root, 'hat-closeup-ulzzang-v1')).rejects.toThrow('preview sample preview-02.jpg must be JPEG or PNG')
})

it('preserves every paid portrait prompt and frame when adding operator parameter pages', async () => {
  for (const id of ['hat-62604171', 'hat-closeup-ulzzang']) {
    const previous = await loadProductTemplate(join(templates, `${id}-v1`))
    const next = await loadProductTemplate(join(templates, `${id}-v2`))
    expect(next.detail?.frame.margin).toBe(previous.detail?.frame.margin ?? 0)
    for (const slot of templateSlots(previous).filter(page => page[3] === 'model')) {
      expect(buildModelPrompt(next, slot[0], 0, slot[1], slot[2]))
        .toBe(buildModelPrompt(previous, slot[0], 0, slot[1], slot[2]))
    }
  }
})
