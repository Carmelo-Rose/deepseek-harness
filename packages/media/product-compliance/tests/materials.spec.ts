import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import sharp from 'sharp'
import ExcelJS from 'exceljs'
import { strToU8, zipSync } from 'fflate'
import type { AttachmentId, FileAttachmentRef } from '@deepseek-ai/dsh-attachment/types'
import { materialCoverage, normalizeMaterialPath, prepareMaterials, type ComplianceMaterialIO } from '../src/materials.ts'
import type { ComplianceAssetId, ComplianceLimits, ComplianceMaterialFile } from '../src/types.ts'

const limits: ComplianceLimits = {
  maxProducts: 10, maxFiles: 100, maxFileBytes: 1_000_000, maxTotalBytes: 5_000_000,
  maxArchiveBytes: 4_000_000, maxTextCharacters: 100_000, maxImagePixels: 1_000_000,
  tileWidth: 20, tileHeight: 20, tileOverlap: 5,
}

function memoryFiles(): { io: ComplianceMaterialIO; file: (path: string, bytes: Uint8Array) => Promise<ComplianceMaterialFile> } {
  const contents = new Map<AttachmentId, Uint8Array>()
  const io: ComplianceMaterialIO = {
    async saveFile(data, name) {
      const attachmentId = createHash('sha256').update(data).digest('hex') as AttachmentId
      contents.set(attachmentId, data)
      return { attachmentId, name, bytes: data.length }
    },
    async readFile(ref, signal) {
      signal.throwIfAborted()
      const data = contents.get(ref.attachmentId)
      if (data === undefined) throw new Error('missing fixture')
      return data
    },
  }
  return { io, file: async (path, data) => ({ relativePath: path, file: await io.saveFile(data, path.split('/').at(-1) ?? path) }) }
}

describe('product compliance material intake', () => {
  it.each([true, false])('classifies folder images while inspecting only selected sections (main images: %s)', async (includeMain) => {
    const fixture = memoryFiles()
    const image = await sharp({ create: { width: 12, height: 12, channels: 3, background: 'white' } }).png().toBuffer()
    const skuPaths = ['sku1', 'SKU2', 'sku3 拷贝', '商品-SkU4-拷贝 (2)', 'sku_5', 'sku6']
      .map(name => `MINISO-62609132/主图/${name}.png`)
    const mainPaths = includeMain ? ['750', '800'].flatMap(size => Array.from({ length: 7 }, (_, index) =>
      `MINISO-62609132/主图/${size}/${index + 1}.png`)) : []
    const detailPaths = Array.from({ length: 12 }, (_, index) => `MINISO-62609132/images/${index + 1}.png`)
    const paths = [...skuPaths, ...mainPaths, ...detailPaths]
    const files = await Promise.all(paths.map(path => fixture.file(path, image)))
    const [product] = await prepareMaterials(files, 'single', fixture.io, limits, signal(), [{ name: 'MINISO-62609132', paths }])
    expect(product?.assets.map(asset => asset.relativePath)).toEqual(paths)
    expect(product?.assets.filter(asset => asset.part === 'sku').map(asset => asset.relativePath)).toEqual(skuPaths)
    expect(product?.assets.filter(asset => asset.part === 'main').map(asset => asset.relativePath)).toEqual(mainPaths)
    expect(product?.assets.filter(asset => asset.part === 'detail').map(asset => asset.relativePath)).toEqual(detailPaths)
    expect(product?.coverage).toEqual([
      ...(includeMain ? [{ part: 'main', status: 'complete' }] : []),
      { part: 'sku', status: 'complete' }, { part: 'detail', status: 'complete' },
    ])
  })

  it('prioritizes SKU directories and explicit sections without inferring SKU from an unrelated filename', async () => {
    const fixture = memoryFiles()
    const image = await sharp({ create: { width: 12, height: 12, channels: 3, background: 'white' } }).png().toBuffer()
    const files = await Promise.all(['A/主图/SKU/1.png', 'A/主图/规格图/1.png', 'A/主图/skull.png',
      'A/主图/750/sku1.png', 'A/images/sku1.png', 'A/主图/sku1.png'].map(path => fixture.file(path, image)))
    files[5] = { ...files[5]!, part: 'detail' }
    const [product] = await prepareMaterials(files, 'single', fixture.io, limits, signal())
    expect(product?.assets.map(asset => asset.part)).toEqual(['sku', 'sku', 'main', 'main', 'detail', 'detail'])
  })

  it('inspects a submitted title and retains unreadable classified materials as missing sections', async () => {
    const fixture = memoryFiles()
    const files = [await fixture.file('A/标题.txt', strToU8('秋冬帽子')),
      await fixture.file('A/主图/sku1.png', strToU8('not an image')),
      { relativePath: 'A/images/1.png', unavailableReason: '文件读取失败' }]
    const [product] = await prepareMaterials(files, 'single', fixture.io, limits, signal())
    expect(product?.assets[0]?.texts).toEqual([{ text: '秋冬帽子', location: 'L1' }])
    expect(product?.coverage.map(({ part, status }) => ({ part, status }))).toEqual([
      { part: 'title', status: 'complete' }, { part: 'sku', status: 'missing' }, { part: 'detail', status: 'missing' },
    ])
    expect(product?.findings.map(finding => [finding.status, finding.evidence.location])).toEqual([
      ['unchecked', 'A/主图/sku1.png'], ['unchecked', 'A/images/1.png'],
    ])
  })

  it('ignores thumbnail caches in direct uploads and ZIPs while retaining other unsupported files', async () => {
    const fixture = memoryFiles()
    const image = await sharp({ create: { width: 12, height: 12, channels: 3, background: 'white' } }).png().toBuffer()
    const files = [await fixture.file('A/主图/1.png', image), await fixture.file('A/主图/Thumbs.db', strToU8('cache')),
      await fixture.file('A/other.db', strToU8('other')),
      await fixture.file('A/archive.zip', zipSync({ '详情/1.png': image, '详情/THUMBS.DB': strToU8('cache') }))]
    const [product] = await prepareMaterials(files, 'single', fixture.io, limits, signal())
    expect(product?.assets.map(asset => asset.relativePath)).toEqual(['A/主图/1.png', 'A/other.db', 'A/详情/1.png'])
    expect(product?.findings.map(finding => finding.evidence.location)).toEqual(['A/other.db'])
    expect(product?.coverage.filter(section => ['main', 'detail'].includes(section.part)).map(section => section.status)).toEqual(['complete', 'complete'])
  })

  it('uses explicit upload membership before ZIP expansion and keeps repeated names independent', async () => {
    const fixture = memoryFiles()
    const archive = await fixture.file('catalog.zip', zipSync({ 'A/title.txt': strToU8('帽子'), 'B/title.txt': strToU8('围巾') }))
    const separate = await fixture.file('other.txt', strToU8('杯子'))
    const products = await prepareMaterials([archive, separate], 'single', fixture.io, limits, signal(), [
      { name: '同名商品', paths: ['catalog.zip'] }, { name: '同名商品', paths: ['other.txt'] },
    ])
    expect(products.map(product => product.name)).toEqual(['同名商品', '同名商品'])
    expect(products[0]?.assets.map(asset => asset.relativePath)).toEqual(['catalog.zip/A/title.txt', 'catalog.zip/B/title.txt'])
    expect(products[1]?.assets.map(asset => asset.relativePath)).toEqual(['other.txt'])
    expect(products[0]?.id).not.toBe(products[1]?.id)
  })

  it('keeps identical ZIP member paths in separate confirmed products', async () => {
    const fixture = memoryFiles()
    const files = [await fixture.file('one.zip', zipSync({ 'title.txt': strToU8('帽子') })),
      await fixture.file('two.zip', zipSync({ 'title.txt': strToU8('围巾') }))]
    const products = await prepareMaterials(files, 'single', fixture.io, limits, signal(), [
      { name: 'A', paths: ['one.zip'] }, { name: 'B', paths: ['two.zip'] },
    ])
    expect(products.map(product => product.assets[0]?.relativePath)).toEqual(['one.zip/title.txt', 'two.zip/title.txt'])
    expect(products.map(product => product.assets[0]?.texts?.[0]?.text)).toEqual(['帽子', '围巾'])
    expect(products.every(product => product.findings.length === 0)).toBe(true)
  })

  it('rejects duplicate, unknown and unassigned group paths and enforces one batch budget', async () => {
    const fixture = memoryFiles()
    const files = [await fixture.file('one.txt', strToU8('first')), await fixture.file('two.txt', strToU8('other'))]
    for (const groups of [
      [{ name: 'A', paths: ['one.txt'] }],
      [{ name: 'A', paths: ['one.txt', 'two.txt'] }, { name: 'B', paths: ['two.txt'] }],
      [{ name: 'A', paths: ['unknown.txt', 'one.txt', 'two.txt'] }],
    ]) await expect(prepareMaterials(files, 'single', fixture.io, limits, signal(), groups)).rejects.toThrow()
    await expect(prepareMaterials(files, 'single', fixture.io, { ...limits, maxTotalBytes: 9 }, signal(), [
      { name: 'A', paths: ['one.txt'] }, { name: 'B', paths: ['two.txt'] },
    ])).rejects.toThrow('总大小超限')
    await expect(prepareMaterials(files, 'single', fixture.io, { ...limits, maxTextCharacters: 11 }, signal(), [
      { name: 'A', paths: ['one.txt'] }, { name: 'B', paths: ['two.txt'] },
    ])).rejects.toThrow('文字内容超限')
  })

  it('keeps same-named files under different products and infers their sections', async () => {
    const fixture = memoryFiles()
    const bytes = await sharp({ create: { width: 12, height: 24, channels: 3, background: 'white' } }).png().toBuffer()
    const files = await Promise.all(['batch/A/主图/1.png', 'batch/B/详情/1.png'].map(path => fixture.file(path, bytes)))
    const products = await prepareMaterials(files, 'subfolders', fixture.io, limits, AbortSignal.timeout(5000))
    expect(products.map(product => product.name)).toEqual(['A', 'B'])
    expect(products.map(product => product.assets[0]?.relativePath)).toEqual(['batch/A/主图/1.png', 'batch/B/详情/1.png'])
    expect(products.map(product => product.assets[0]?.part)).toEqual(['main', 'detail'])
    expect(products[0]?.assets[0]).toMatchObject({ width: 12, height: 24, kind: 'image' })
    expect(products[0]?.assets[0]?.id).not.toBe(products[1]?.assets[0]?.id)
  })

  it('retains literal CSV cells and XLSX sheet locations, formula gaps and embedded-image omissions', async () => {
    const fixture = memoryFiles()
    const workbook = new ExcelJS.Workbook()
    const sheet = workbook.addWorksheet('参数')
    sheet.getCell('A1').value = 'MINISO'
    sheet.getCell('B2').value = { formula: '1+1', result: 2 }
    sheet.getCell('C3').value = { formula: '1+1' }
    const imageBytes = await sharp({ create: { width: 1, height: 1, channels: 3, background: 'white' } }).png().toBuffer()
    const imageId = workbook.addImage({ base64: imageBytes.toString('base64'), extension: 'png' })
    sheet.addImage(imageId, 'A4:B5')
    const files = [
      await fixture.file('A/标题.csv', strToU8('品牌,文案\nMINISO,"最大尺码,XS"')),
      await fixture.file('A/参数.xlsx', new Uint8Array(await workbook.xlsx.writeBuffer())),
    ]
    const [product] = await prepareMaterials(files, 'single', fixture.io, limits, AbortSignal.timeout(5000))
    expect(product?.assets[0]?.texts).toContainEqual({ text: '最大尺码,XS', location: 'R2C2' })
    expect(product?.assets[0]?.part).toBe('title')
    expect(product?.assets[1]?.texts).toContainEqual({ text: 'MINISO', location: '参数!A1' })
    expect(product?.assets[1]?.texts).toContainEqual({ text: '2', location: '参数!B2' })
    expect(product?.assets[1]?.unavailableReason).toContain('表格里的图片还没有检查')
    expect(product?.assets[1]?.unavailableReason).toContain('公式没有计算结果')
    expect(product?.findings.some(finding => finding.status === 'unchecked')).toBe(true)
  })

  it('expands ZIPs into immutable files with their original relative paths', async () => {
    const fixture = memoryFiles()
    const archive = zipSync({ 'batch/A/文案.txt': strToU8('名创优品\n舒适棉质'), 'batch/B/文案.txt': strToU8('NIKE') })
    const products = await prepareMaterials([await fixture.file('batch.zip', archive)], 'subfolders', fixture.io, limits, AbortSignal.timeout(5000))
    expect(products.map(product => product.name)).toEqual(['A', 'B'])
    expect(products[0]?.assets[0]?.texts).toEqual([{ text: '名创优品', location: 'L1' }, { text: '舒适棉质', location: 'L2' }])
    expect(products[0]?.assets[0]?.file?.attachmentId).not.toBe(products[1]?.assets[0]?.file?.attachmentId)
  })

  it.each(['../outside.txt', '/absolute.txt', 'C:/outside.txt', 'a/../outside.txt'])('rejects unsafe archive member %s without saving it', async (path) => {
    const fixture = memoryFiles()
    let saved = 0
    const archive = zipSync({ [path]: strToU8('danger') })
    const file = await fixture.file('bad.zip', archive)
    const [product] = await prepareMaterials([file], 'single', { ...fixture.io, saveFile: async () => { saved++; throw new Error('must not save') } }, limits, AbortSignal.timeout(5000))
    expect(saved).toBe(0)
    expect(product?.assets[0]?.kind).toBe('unsupported')
    expect(product?.findings[0]?.status).toBe('unchecked')
  })

  it('rejects symbolic links and oversized archive expansion before saving payloads', async () => {
    const fixture = memoryFiles()
    const link = zipSync({ link: [strToU8('../target'), { os: 3, attrs: 0xa1ff0000 }] })
    const bomb = zipSync({ 'huge.txt': new Uint8Array(1000) })
    for (const archive of [link, bomb]) {
      let saved = 0
      const file = await fixture.file('bad.zip', archive)
      const [product] = await prepareMaterials([file], 'single', { ...fixture.io, saveFile: async () => { saved++; throw new Error('must not save') } }, { ...limits, maxArchiveBytes: 500 }, AbortSignal.timeout(5000))
      expect(saved).toBe(0)
      expect(product?.assets[0]?.unavailableReason).toMatch(/符号链接|总大小超限/u)
    }
  })

  it('lists nested archives, oversized source files and unsupported formats as unchecked', async () => {
    const fixture = memoryFiles()
    const nested = zipSync({ 'A/nested.zip': strToU8('not read'), 'A/原图.pdf': strToU8('not read') })
    const oversized: FileAttachmentRef = { attachmentId: 'large' as AttachmentId, name: 'large.png', bytes: limits.maxFileBytes + 1 }
    const [product] = await prepareMaterials([
      await fixture.file('materials.zip', nested), { relativePath: 'large.png', file: oversized },
      { relativePath: 'unavailable.txt', unavailableReason: '共享盘文件不可读' },
    ], 'single', fixture.io, limits, AbortSignal.timeout(5000))
    expect(product?.assets).toHaveLength(4)
    expect(product?.assets.every(asset => asset.kind === 'unsupported')).toBe(true)
    expect(product?.findings).toHaveLength(4)
  })

  it('reports a path collision across two ZIPs instead of overwriting the first file', async () => {
    const fixture = memoryFiles()
    const files = [
      await fixture.file('one.zip', zipSync({ 'A/文案.txt': strToU8('first') })),
      await fixture.file('two.zip', zipSync({ 'A/文案.txt': strToU8('second') })),
    ]
    const [product] = await prepareMaterials(files, 'single', fixture.io, limits, AbortSignal.timeout(5000))
    expect(product?.assets[0]?.texts?.[0]?.text).toBe('first')
    expect(product?.assets[1]?.unavailableReason).toContain('重复路径')
  })

  it('rejects invalid direct paths and propagates cancellation', async () => {
    expect(() => normalizeMaterialPath('..\\outside')).toThrow('素材路径无效')
    const fixture = memoryFiles()
    const controller = new AbortController()
    controller.abort(new Error('cancelled fixture'))
    await expect(prepareMaterials([await fixture.file('a.txt', strToU8('text'))], 'single', fixture.io, limits, controller.signal)).rejects.toThrow('cancelled fixture')
  })

  it('reads BOM-marked UTF-16 TSV and retains explicitly confirmed image roles', async () => {
    const fixture = memoryFiles()
    const content = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from('规格\t说明\nL\t名创优品', 'utf16le')])
    const file = await fixture.file('A/规格.tsv', content)
    const [product] = await prepareMaterials([{ ...file, part: 'sku' }], 'single', fixture.io, limits, signal())
    expect(product?.assets[0]?.part).toBe('sku')
    expect(product?.assets[0]?.texts).toContainEqual({ text: '名创优品', location: 'R2C2' })
  })

  it('does not let an oversized unexamined file consume the entire batch budget', async () => {
    const fixture = memoryFiles()
    const file = await fixture.file('A/文案.txt', strToU8('正文'))
    const [product] = await prepareMaterials([file, {
      relativePath: 'A/huge.png', file: { attachmentId: 'huge' as AttachmentId, name: 'huge.png', bytes: limits.maxTotalBytes + 1 },
    }], 'single', fixture.io, limits, signal())
    expect(product?.assets[0]?.kind).toBe('text')
    expect(product?.assets[1]?.unavailableReason).toBe('文件太大，请缩小后重新上传')
  })

  it('lists malformed images, encoding errors, CSV syntax errors, missing references and read failures', async () => {
    const fixture = memoryFiles()
    const files = await Promise.all([
      fixture.file('bad.png', strToU8('not an image')),
      fixture.file('bad.txt', new Uint8Array([0xff, 0xff, 0xff])),
      fixture.file('bad.csv', strToU8('"unterminated')),
    ])
    files.push({ relativePath: 'missing.txt' })
    files.push({ relativePath: 'unreadable.txt', file: { attachmentId: 'absent' as AttachmentId, name: 'unreadable.txt', bytes: 1 } })
    const [product] = await prepareMaterials(files, 'single', fixture.io, limits, signal())
    expect(product?.assets.every(asset => asset.kind === 'unsupported')).toBe(true)
    expect(product?.findings).toHaveLength(5)
    expect(product?.assets.at(-1)?.unavailableReason).toBe('文件读取失败')
  })

  it('enforces text, product, file-count and aggregate byte limits visibly', async () => {
    const fixture = memoryFiles()
    const file = await fixture.file('A/a.txt', strToU8('four'))
    const [product] = await prepareMaterials([file], 'single', fixture.io, { ...limits, maxTextCharacters: 3 }, signal())
    expect(product?.assets[0]?.unavailableReason).toBe('文字内容超限')
    await expect(prepareMaterials([file], 'single', fixture.io, { ...limits, maxFiles: 0 }, signal())).rejects.toThrow('数量超限')
    await expect(prepareMaterials([file], 'single', fixture.io, { ...limits, maxTotalBytes: 3 }, signal())).rejects.toThrow('总大小超限')
    await expect(prepareMaterials([file], 'single', fixture.io, { ...limits, maxProducts: 0 }, signal())).rejects.toThrow('商品数量超限')
  })

  it('validates CRC and actual expanded sizes rather than trusting ZIP directory declarations', async () => {
    const fixture = memoryFiles()
    for (const kind of ['crc', 'size'] as const) {
      const archive = Buffer.from(zipSync({ 'A/a.txt': strToU8('payload') }))
      const central = archive.indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02]))
      archive.writeUInt32LE(kind === 'crc' ? 0 : 1, central + (kind === 'crc' ? 16 : 24))
      const [product] = await prepareMaterials([await fixture.file('bad.zip', archive)], 'single', fixture.io, limits, signal())
      expect(product?.assets[0]?.kind).toBe('unsupported')
      expect(product?.assets[0]?.unavailableReason).toMatch(kind === 'crc' ? /校验失败/u : /大小超限/u)
    }
  })

  it('lists oversized ZIP members individually and does not expose Host I/O error details', async () => {
    const fixture = memoryFiles()
    const archive = zipSync({ 'A/large.txt': new Uint8Array(5000), 'A/small.txt': strToU8('正文') })
    const [product] = await prepareMaterials([await fixture.file('batch.zip', archive)], 'single', fixture.io, { ...limits, maxFileBytes: 1000 }, signal())
    expect(product?.assets).toHaveLength(2)
    expect(product?.assets[0]?.unavailableReason).toBe('文件太大，请缩小后重新上传')
    expect(product?.assets[0]?.file).toBeUndefined()
    const [failed] = await prepareMaterials([await fixture.file('save.zip', zipSync({ 'a.txt': strToU8('text') }))], 'single',
      { ...fixture.io, saveFile: async () => { throw new Error('/private/host/secret-path') } }, limits, signal())
    expect(failed?.assets[0]?.unavailableReason).not.toContain('/private/')
    expect(failed?.assets[0]?.unavailableReason).toContain('文件存储失败')
  })

  it('retains UTF-16BE lines, blank-cell locations, inferred SKU roles and oriented JPEG dimensions', async () => {
    const fixture = memoryFiles()
    const text = Buffer.from('\ufeff名创\n\n正文', 'utf16le').swap16()
    const image = await sharp({ create: { width: 8, height: 12, channels: 3, background: 'white' } }).jpeg().withMetadata({ orientation: 6 }).toBuffer()
    const products = await prepareMaterials([await fixture.file('sku/1.jpg', image), await fixture.file('文案.md', text)], 'subfolders', fixture.io, limits, signal())
    expect(products.map(product => product.name)).toEqual(['sku', '根目录素材'])
    expect(products[0]?.assets[0]).toMatchObject({ part: 'sku', width: 12, height: 8, mediaType: 'image/jpeg' })
    expect(products[1]?.assets[0]?.texts).toEqual([{ text: '名创', location: 'L1' }, { text: '正文', location: 'L3' }])
    expect(normalizeMaterialPath('A//text.txt')).toBe('A/text.txt')
  })

  it('reads workbook cells without omissions and rejects expanded internal members above their budget', async () => {
    const fixture = memoryFiles()
    const workbook = new ExcelJS.Workbook()
    workbook.addWorksheet('参数').getCell('A1').value = '棉'.repeat(2000)
    const data = new Uint8Array(await workbook.xlsx.writeBuffer())
    const file = await fixture.file('参数.xlsx', data)
    const [readable] = await prepareMaterials([file], 'single', fixture.io, limits, signal())
    expect(readable?.assets[0]?.texts?.[0]?.location).toBe('参数!A1')
    expect(readable?.assets[0]?.unavailableReason).toBeUndefined()
    const [limited] = await prepareMaterials([file], 'single', fixture.io, { ...limits, maxTextCharacters: 100 }, signal())
    expect(limited?.assets[0]?.unavailableReason).toBe('文字内容超限')
    const [internal] = await prepareMaterials([file], 'single', fixture.io, { ...limits, maxFileBytes: data.length }, signal())
    expect(internal?.assets[0]?.kind).toBe('unsupported')
  })

  it('does not trust a file reference byte count and rejects a non-raster payload using an image suffix', async () => {
    const fixture = memoryFiles()
    const input = await fixture.file('text.txt', strToU8('longer than declared'))
    const [product] = await prepareMaterials([{ ...input, file: { ...input.file!, bytes: 1 } }], 'single', fixture.io, { ...limits, maxFileBytes: 5 }, signal())
    expect(product?.assets[0]?.unavailableReason).toBe('文件太大，请缩小后重新上传')
    const gif = await sharp({ create: { width: 1, height: 1, channels: 3, background: 'white' } }).gif().toBuffer()
    const [wrongType] = await prepareMaterials([await fixture.file('fake.png', gif)], 'single', fixture.io, limits, signal())
    expect(wrongType?.assets[0]?.kind).toBe('unsupported')
  })

  it('preserves archive parent paths and roles while skipping directory-only entries', async () => {
    const fixture = memoryFiles()
    const archive = zipSync({ 'A/': new Uint8Array(), 'A/text.txt': strToU8('正文'), 'A/nested.zip': strToU8('ignored') })
    const input = await fixture.file('batch/选取.zip', archive)
    const [product] = await prepareMaterials([{ ...input, part: 'detail' }], 'single', fixture.io, limits, signal())
    expect(product?.assets.map(asset => asset.relativePath)).toEqual(['batch/A/text.txt', 'batch/A/nested.zip'])
    expect(product?.assets.every(asset => asset.part === 'detail')).toBe(true)
    expect(product?.coverage.find(item => item.part === 'detail')?.status).toBe('partial')
    const [large] = await prepareMaterials([{ relativePath: 'large.zip', file: { attachmentId: 'large' as AttachmentId, name: 'large.zip', bytes: limits.maxFileBytes + 1 } }], 'single', fixture.io, limits, signal())
    expect(large?.assets[0]?.unavailableReason).toBe('ZIP文件大小超限')
  })

  it('stops a batch when expanded files exhaust file or total admission limits', async () => {
    const fixture = memoryFiles()
    const files = [await fixture.file('one.zip', zipSync({ 'a.txt': strToU8('a') })), await fixture.file('two.zip', zipSync({ 'b.txt': strToU8('b') }))]
    await expect(prepareMaterials(files, 'single', fixture.io, { ...limits, maxFiles: 2, maxTotalBytes: files.reduce((sum, file) => sum + file.file!.bytes, 0) }, signal())).resolves.toHaveLength(1)
    const archive = await fixture.file('files.zip', zipSync({ 'a.txt': strToU8('a'.repeat(300)), 'b.txt': strToU8('b'.repeat(300)) }))
    await expect(prepareMaterials([archive], 'single', fixture.io, { ...limits, maxTotalBytes: 500 }, signal())).rejects.toThrow('总大小超限')
  })

  it.each(['missing-end', 'disk', 'disk-start', 'count', 'zip64', 'count-limit', 'directory-length', 'central-signature', 'central-short', 'name-length', 'duplicate', 'extra-directory', 'local-name', 'unfinished', 'short-size', 'compression'] as const)('rejects ZIP structure defect %s before treating its contents as checked', async (defect) => {
    const fixture = memoryFiles()
    let archive = Buffer.from(zipSync({ 'a.txt': strToU8('payload'), 'b.txt': strToU8('second') }))
    const central = archive.indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02]))
    const end = archive.length - 22
    if (defect === 'missing-end') archive = archive.subarray(0, end)
    if (defect === 'disk') archive.writeUInt16LE(1, end + 4)
    if (defect === 'disk-start') archive.writeUInt16LE(1, end + 6)
    if (defect === 'count') archive.writeUInt16LE(1, end + 8)
    if (defect === 'zip64') { archive.writeUInt16LE(0xffff, end + 8); archive.writeUInt16LE(0xffff, end + 10) }
    if (defect === 'directory-length') archive.writeUInt32LE(1, end + 12)
    if (defect === 'central-signature') archive[central] = 0
    if (defect === 'central-short') { archive.writeUInt32LE(10, end + 12); archive.writeUInt32LE(end - 10, end + 16) }
    if (defect === 'name-length') archive.writeUInt16LE(0xffff, central + 28)
    if (defect === 'duplicate') { const second = archive.indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02]), central + 4); archive.write('a.txt', second + 46) }
    if (defect === 'extra-directory') { archive.writeUInt16LE(1, end + 8); archive.writeUInt16LE(1, end + 10) }
    if (defect === 'local-name') archive.write('c.txt', 30)
    if (defect === 'unfinished') { archive[0] = 0; archive[archive.indexOf(Buffer.from([0x50, 0x4b, 0x03, 0x04]), 4)] = 0 }
    if (defect === 'short-size') archive.writeUInt32LE(100, central + 24)
    if (defect === 'compression') archive.writeUInt16LE(99, 8)
    const [product] = await prepareMaterials([await fixture.file('broken.zip', archive)], 'single', fixture.io,
      { ...limits, maxFiles: defect === 'count-limit' ? 1 : limits.maxFiles }, signal())
    expect(product?.assets.at(-1)?.kind).toBe('unsupported')
    expect(product?.findings.at(-1)?.status).toBe('unchecked')
  })

  it('distinguishes wholly missing, partial and complete confirmed sections', () => {
    const asset = { id: 'a' as ComplianceAssetId, relativePath: 'main.png', kind: 'image' as const, part: 'main' as const }
    const unclassified = { ...asset, id: 'u' as ComplianceAssetId, relativePath: 'screenshot.png', part: 'unclassified' as const }
    expect(materialCoverage([asset]).find(item => item.part === 'main')?.status).toBe('complete')
    expect(materialCoverage([asset, { ...asset, id: 'b' as ComplianceAssetId, kind: 'unsupported' }]).find(item => item.part === 'main')?.status).toBe('partial')
    expect(materialCoverage([{ ...asset, unavailableReason: '部分文字未读取' }]).find(item => item.part === 'main')?.status).toBe('partial')
    expect(materialCoverage([unclassified])).toEqual([])
    expect(materialCoverage([asset, unclassified]).map(item => item.part)).toEqual(['main'])
    expect(materialCoverage([])).toEqual([])
  })
})

function signal(): AbortSignal { return AbortSignal.timeout(5000) }
