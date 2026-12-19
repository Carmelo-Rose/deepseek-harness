/**
 * Author one detail-template bundle, or re-hash an edited one.
 *
 * `--hash <bundle>` rewrites `manifest.json` from the files on disk and then
 * loads the bundle the way the runtime does, so a hand-edited `template.json`
 * fails here rather than at the operator's first run. It refuses a
 * `template.json` that holds CRLF: Git commits that file as LF, so a digest of
 * the CRLF bytes is already stale in the commit that records it.
 *
 * `--from-published <images>` reads a finished detail set — the sets under
 * `<detailRoot>\【备份】\<货号>-<风格>\images` are the reference styles — and
 * writes the page order, pixel sizes and fixed-page assets of a new bundle.
 * Prompts, copy and preview stay `TODO:` placeholders for the author, so the
 * emitted bundle is deliberately not hashed; run `--hash` once they are filled in.
 *
 * Usage:
 *   tsx scripts/author-template.ts --hash templates/hat-closeup-ulzzang-v1
 *   tsx scripts/author-template.ts --from-published "Z:/型麦-得物-品牌/【详情页】-待审/【备份】/62608205-男女街头穿搭/images" \
 *     --out templates/scarf-shomarne-v1 --fixed 02 --care-tiled 09 --detail 10
 */
import { copyFile, mkdir, readdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import process from 'node:process'
import sharp from 'sharp'
import { computeTemplateManifest, loadProductTemplate, validateTemplateBundle } from '../src/template.ts'

type SlotKind = 'model' | 'fixed' | 'tiled' | 'care-tiled' | 'detail'

const PAGE_PATTERN = /_(\d{2})\.jpe?g$/iu

function flag(name: string): string | undefined {
  const index = process.argv.indexOf(`--${name}`)
  return index < 0 ? undefined : process.argv[index + 1]
}

function ids(name: string): Set<string> {
  const raw = flag(name)
  return new Set(raw === undefined ? [] : raw.split(',').map(value => value.trim()).filter(value => value.length > 0))
}

/** Write `manifest.json` from the bundle's own files, then load it as the runtime does. */
async function hashBundle(bundle: string): Promise<void> {
  const folder = path.basename(bundle)
  const manifest = await computeTemplateManifest(bundle)
  if (manifest.version !== folder) {
    throw new Error(`author-template: template.json version ${manifest.version} does not match folder ${folder}`)
  }
  await writeFile(path.join(bundle, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`)
  await validateTemplateBundle(bundle, folder)
  const template = await loadProductTemplate(bundle)
  console.log(`${folder}: ${Object.keys(manifest.files).length} files, ranges ${template.supportedRanges.join('/')}`)
}

/** Measure a published set and write the bundle skeleton it implies. */
async function fromPublished(images: string, bundle: string): Promise<void> {
  const fixed = ids('fixed')
  const tiled = ids('tiled')
  const careTiled = ids('care-tiled')
  const detail = ids('detail')
  const pages: { id: string; file: string; width: number; height: number; kind: SlotKind }[] = []
  for (const entry of (await readdir(images, { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name))) {
    const page = entry.isFile() ? PAGE_PATTERN.exec(entry.name) : null
    if (page === null) continue
    const id = page[1] as string
    const { width, height } = await sharp(await readFile(path.join(images, entry.name))).metadata()
    if (!width || !height) throw new Error(`author-template: cannot read page size: ${entry.name}`)
    let kind: SlotKind = 'model'
    if (fixed.has(id)) kind = 'fixed'
    else if (careTiled.has(id)) kind = 'care-tiled'
    else if (tiled.has(id)) kind = 'tiled'
    else if (detail.has(id)) kind = 'detail'
    pages.push({ id, file: entry.name, width, height, kind })
  }
  if (pages.length === 0) throw new Error(`author-template: no <name>_NN.jpg pages under ${images}`)
  await mkdir(bundle, { recursive: true })
  const carePage = pages.find(page => page.kind === 'care-tiled')
  for (const page of pages.filter(item => item.kind === 'fixed')) {
    await copyFile(path.join(images, page.file), path.join(bundle, `fixed-${page.id}.jpg`))
  }
  if (carePage !== undefined) {
    await copyFile(path.join(images, carePage.file), path.join(bundle, `fixed-${carePage.id}.jpg`))
  }
  await copyFile(path.join(images, (pages[0] as { file: string }).file), path.join(bundle, 'preview.jpg'))
  const template = {
    version: path.basename(bundle),
    supportedRanges: ['images'],
    category: 'TODO: category slug',
    categoryLabel: 'TODO: 品类',
    productLock: 'TODO: 商品还原约束',
    framingRule: 'TODO: 通用取景规则',
    negative: 'TODO: 负面约束',
    looks: [{ id: 'A', text: 'TODO: 场景与模特描述' }],
    modelSlots: Object.fromEntries(pages.filter(page => page.kind === 'model')
      .map(page => [page.id, { framing: `TODO: 第 ${page.id} 页取景指令` }])),
    pages: {
      10: { title: { chinese: '平铺展示', english: 'TILED DISPLAY' } },
      11: {
        title: { chinese: '细节展示', english: 'DETAIL PRESENTATION' },
        caption: { headline: 'TODO', english: 'TODO', sub: 'TODO' },
      },
    },
    fixedSlots: Object.fromEntries(pages.filter(page => page.kind === 'fixed')
      .map(page => [page.id, `fixed-${page.id}.jpg`])),
    detail: {
      name: { zh: 'TODO: 风格名', en: 'TODO: style name' },
      description: { zh: 'TODO: 一句话描述', en: 'TODO: one-line description' },
      taxonomy: {
        brand: { id: 'todo-brand', zh: 'TODO: 品牌', en: 'TODO: Brand', order: 0 },
        category: { id: 'todo-category', zh: 'TODO: 品类', en: 'TODO: Category', order: 0 },
      },
      order: 0,
      preview: 'preview.jpg',
      slots: pages.map(page => [page.id, page.width, page.height, page.kind]),
      photography: 'TODO: 摄影风格',
      frame: { margin: 0, background: '#ffffff' },
      careAsset: carePage === undefined ? 'TODO: 洗标素材' : `fixed-${carePage.id}.jpg`,
      careHeight: carePage === undefined ? 688 : Math.round(carePage.height / 2),
    },
  }
  await writeFile(path.join(bundle, 'template.json'), `${JSON.stringify(template, null, 2)}\n`)
  console.log(`${bundle}: ${pages.length} pages measured (${pages.map(page => `${page.id}:${page.kind}`).join(' ')})`)
  console.log('fill in every TODO, replace preview.jpg, then re-run with --hash')
}

const bundleToHash = flag('hash')
const published = flag('from-published')
if (bundleToHash !== undefined) {
  await hashBundle(path.resolve(bundleToHash))
} else if (published !== undefined) {
  const out = flag('out')
  if (out === undefined) throw new Error('author-template: --from-published requires --out <bundle directory>')
  await fromPublished(path.resolve(published), path.resolve(out))
} else {
  throw new Error('author-template: pass --hash <bundle> or --from-published <images> --out <bundle>')
}
