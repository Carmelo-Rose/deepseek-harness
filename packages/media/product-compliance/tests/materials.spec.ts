import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import sharp from 'sharp'
import ExcelJS from 'exceljs'
import { strToU8, zipSync } from 'fflate'
import type { AttachmentId, FileAttachmentRef } from '@deepseek-ai/dsh-attachment/types'
import { normalizeMaterialPath, prepareMaterials, type ComplianceMaterialIO } from '../src/materials.ts'
import type { ComplianceLimits, ComplianceMaterialFile } from '../src/types.ts'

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
    expect(product?.assets[1]?.unavailableReason).toContain('内嵌图片未检测')
    expect(product?.assets[1]?.unavailableReason).toContain('无缓存结果')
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
    expect(product?.assets[1]?.unavailableReason).toBe('文件大小超限')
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
    expect(product?.assets[0]?.unavailableReason).toBe('文件大小超限')
    expect(product?.assets[0]?.file).toBeUndefined()
    const [failed] = await prepareMaterials([await fixture.file('save.zip', zipSync({ 'a.txt': strToU8('text') }))], 'single',
      { ...fixture.io, saveFile: async () => { throw new Error('/private/host/secret-path') } }, limits, signal())
    expect(failed?.assets[0]?.unavailableReason).not.toContain('/private/')
    expect(failed?.assets[0]?.unavailableReason).toContain('文件存储失败')
  })
})

function signal(): AbortSignal { return AbortSignal.timeout(5000) }
