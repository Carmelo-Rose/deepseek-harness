/** Bounded, read-only material intake with retained paths and unsupported-file evidence. */
import { createHash } from 'node:crypto'
import { posix } from 'node:path'
import { crc32 } from 'node:zlib'
import ExcelJS from 'exceljs'
import Papa from 'papaparse'
import sharp from 'sharp'
import { Unzip, UnzipInflate } from 'fflate'
import type { FileAttachmentRef } from '@deepseek-ai/dsh-attachment/types'
import type {
  ComplianceAsset, ComplianceAssetId, ComplianceGrouping, ComplianceLimits, ComplianceMaterialFile,
  CompliancePart, ComplianceProduct, ComplianceProductId, ComplianceText, ComplianceMaterialGroup,
} from './types.ts'

/** Immutable attachment operations used by local files and browser-collected images. */
export interface ComplianceMaterialIO {
  /**
   * @param ref - Owned file reference.
   * @param signal - Cancellation.
   * @returns Exact verified bytes.
   */
  readFile(ref: FileAttachmentRef, signal: AbortSignal): Promise<Uint8Array>
  /**
   * @param data - Exact bytes.
   * @param name - Display name.
   * @returns Durable immutable reference.
   */
  saveFile(data: Uint8Array, name: string): Promise<FileAttachmentRef>
}

interface ArchiveEntry { readonly name: string; readonly size: number; readonly checksum: number; readonly directory: boolean }
const PARTS: readonly Exclude<CompliancePart, 'unclassified'>[] = ['title', 'main', 'sku', 'detail']
class MaterialInputError extends /* plain-error: package-local error class; no coded public contract. */ Error {}
class MaterialLimitError extends MaterialInputError {
  constructor(readonly code: 'files' | 'total' | 'products' | 'text') {
    super({ files: '素材文件数量超限', total: '素材总数量或总大小超限', products: '商品数量超限', text: '文字内容超限' }[code])
  }
}

/**
 * Normalize a user-supplied relative material path without resolving on the Host.
 * @param input - Browser or archive member path.
 * @returns Canonical slash-separated path.
 */
export function normalizeMaterialPath(input: string): string {
  const value = input.replaceAll('\\', '/')
  if (!value || value.startsWith('/') || /^[a-z]:/i.test(value) || /[\u0000-\u001f:]/u.test(value)
    || value.split('/').some(part => part === '..' || part === '.')) throw new MaterialInputError('素材路径无效')
  const parts = value.split('/').filter(Boolean)
  return parts.join('/')
}

function inferredPart(path: string): CompliancePart {
  const parts = path.toLowerCase().split('/').map(part => posix.parse(part).name)
  if (parts.some(part => /^(标题|title)$/u.test(part))) return 'title'
  if (parts.some(part => /^(sku|规格|规格图)$/u.test(part))) return 'sku'
  const main = /^(主图|main|main-images)$/u
  const parent = parts.at(-2)
  if (parent !== undefined && main.test(parent) && /(?:^|[^a-z])sku(?:$|[^a-z])/iu.test(posix.parse(path).name)) return 'sku'
  if (parts.some(part => main.test(part))) return 'main'
  if (parts.some(part => /^(详情|详情图|详情页|detail|images)$/u.test(part))) return 'detail'
  return 'unclassified'
}

function isThumbnailCache(path: string): boolean {
  return posix.basename(path).toLowerCase() === 'thumbs.db'
}

function assetOf(input: ComplianceMaterialFile, kind: ComplianceAsset['kind'], extra: Partial<ComplianceAsset> = {}): ComplianceAsset {
  const relativePath = normalizeMaterialPath(input.relativePath)
  return {
    id: createHash('sha256').update(relativePath).update('\0').update(input.file?.attachmentId ?? input.unavailableReason ?? 'unavailable').digest('hex') as ComplianceAssetId,
    relativePath, part: input.part ?? inferredPart(relativePath), kind, ...(input.file === undefined ? {} : { file: input.file }), ...extra,
  }
}

function unsupported(input: ComplianceMaterialFile, reason: string): ComplianceAsset {
  return assetOf(input, 'unsupported', { unavailableReason: reason })
}

/** ZIP central-directory validation precedes decompression, including Unix link attributes. */
function archiveEntries(bytes: Uint8Array, limits: ComplianceLimits): ArchiveEntry[] {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  let end = bytes.length - 22
  for (; end >= Math.max(0, bytes.length - 65_557); end--) {
    if (view.getUint32(end, true) === 0x06054b50 && end + 22 + view.getUint16(end + 20, true) === bytes.length) break
  }
  if (end < Math.max(0, bytes.length - 65_557)) throw new MaterialInputError('ZIP目录损坏或不支持该压缩格式')
  const count = view.getUint16(end + 10, true)
  if (view.getUint16(end + 4, true) !== 0 || view.getUint16(end + 6, true) !== 0
    || count !== view.getUint16(end + 8, true) || count === 0xffff) throw new MaterialInputError('不支持分卷或ZIP64压缩包')
  if (count > limits.maxFiles) throw new MaterialInputError('ZIP内文件数量超限')
  const length = view.getUint32(end + 12, true)
  let offset = view.getUint32(end + 16, true)
  if (offset + length !== end) throw new MaterialInputError('ZIP目录损坏')
  const entries: ArchiveEntry[] = []
  const seen = new Set<string>()
  let total = 0
  for (let i = 0; i < count; i++) {
    if (offset + 46 > end || view.getUint32(offset, true) !== 0x02014b50) throw new MaterialInputError('ZIP目录损坏')
    const flags = view.getUint16(offset + 8, true)
    const mode = view.getUint32(offset + 38, true) >>> 16
    if ((flags & 1) !== 0 || (mode & 0xf000) === 0xa000) throw new MaterialInputError('ZIP不得包含加密文件或符号链接')
    const nameLength = view.getUint16(offset + 28, true)
    const next = offset + 46 + nameLength + view.getUint16(offset + 30, true) + view.getUint16(offset + 32, true)
    if (next > end) throw new MaterialInputError('ZIP目录损坏')
    const originalName = new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(offset + 46, offset + 46 + nameLength))
    const name = normalizeMaterialPath(originalName)
    if (seen.has(name)) throw new MaterialInputError('ZIP包含重复路径')
    seen.add(name)
    const size = view.getUint32(offset + 24, true)
    total += size
    if (total > limits.maxArchiveBytes) throw new MaterialInputError('ZIP解压后总大小超限')
    entries.push({ name, size, checksum: view.getUint32(offset + 16, true), directory: originalName.endsWith('/') })
    offset = next
  }
  if (offset !== end) throw new MaterialInputError('ZIP目录损坏')
  return entries
}

function unpackArchive(bytes: Uint8Array, limits: ComplianceLimits, signal: AbortSignal): Map<string, Uint8Array | string> {
  const declared = new Map(archiveEntries(bytes, limits).map(entry => [entry.name, entry]))
  const output = new Map<string, Uint8Array | string>()
  const started = new Set<string>()
  let inflated = 0
  const unzip = new Unzip((file) => {
    signal.throwIfAborted()
    const name = normalizeMaterialPath(file.name)
    const entry = declared.get(name)
    if (entry === undefined || started.has(name)) throw new MaterialInputError('ZIP文件与目录记录不一致')
    started.add(name)
    if (entry.directory) return
    if (entry.size > limits.maxFileBytes) { output.set(name, '文件太大，请缩小后重新上传'); return }
    if (name.toLowerCase().endsWith('.zip')) { output.set(name, '不检测嵌套ZIP，请解压后上传'); return }
    const chunks: Uint8Array[] = []
    let size = 0
    file.ondata = (error, data, final) => {
      if (error) throw error
      signal.throwIfAborted()
      size += data.length
      inflated += data.length
      if (size > limits.maxFileBytes || size > entry.size || inflated > limits.maxArchiveBytes) {
        file.terminate()
        throw new MaterialInputError('ZIP实际解压大小超限或与目录不一致')
      }
      chunks.push(data)
      if (final) {
        if (size !== entry.size) throw new MaterialInputError('ZIP文件大小与目录不一致')
        const value = new Uint8Array(size)
        let at = 0
        for (const chunk of chunks) { value.set(chunk, at); at += chunk.length }
        if (crc32(value) !== entry.checksum) throw new MaterialInputError('ZIP文件校验失败')
        output.set(name, value)
      }
    }
    file.start()
  })
  unzip.register(UnzipInflate)
  for (let offset = 0; offset < bytes.length; offset += 4096) {
    signal.throwIfAborted()
    unzip.push(bytes.subarray(offset, offset + 4096), offset + 4096 >= bytes.length)
  }
  if ([...declared.values()].some(entry => !entry.directory && !output.has(entry.name))) throw new MaterialInputError('ZIP包含未完成文件')
  return output
}

function decodeText(bytes: Uint8Array): string {
  let encoding: string
  if (bytes[0] === 0xff && bytes[1] === 0xfe) encoding = 'utf-16le'
  else if (bytes[0] === 0xfe && bytes[1] === 0xff) encoding = 'utf-16be'
  else encoding = 'utf-8'
  return new TextDecoder(encoding, { fatal: true }).decode(bytes)
}

async function parseMaterial(
  input: ComplianceMaterialFile, io: ComplianceMaterialIO, limits: ComplianceLimits, signal: AbortSignal,
): Promise<ComplianceAsset> {
  if (input.unavailableReason !== undefined || input.file === undefined) return unsupported(input, input.unavailableReason ?? '找不到原文件，请重新上传')
  if (input.file.bytes > limits.maxFileBytes) return unsupported(input, '文件太大，请缩小后重新上传')
  const extension = posix.extname(input.relativePath).toLowerCase()
  if (!['.jpg', '.jpeg', '.png', '.webp', '.txt', '.md', '.csv', '.tsv', '.xlsx'].includes(extension)) return unsupported(input, '不支持该文件格式')
  let bytes: Uint8Array
  try { bytes = await io.readFile(input.file, signal) }
  catch (error) { signal.throwIfAborted(); void error; return unsupported(input, '文件读取失败') }
  if (bytes.length > limits.maxFileBytes) return unsupported(input, '文件太大，请缩小后重新上传')
  try {
    if (['.jpg', '.jpeg', '.png', '.webp'].includes(extension)) {
      const metadata = await sharp(bytes, { limitInputPixels: limits.maxImagePixels }).metadata()
      if (!metadata.width || !metadata.height || !['jpeg', 'png', 'webp'].includes(metadata.format)) throw /* plain-error: parseMaterial throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('图片无法识别')
      const swap = metadata.orientation !== undefined && metadata.orientation >= 5
      return assetOf(input, 'image', { mediaType: `image/${metadata.format}`, width: swap ? metadata.height : metadata.width, height: swap ? metadata.width : metadata.height })
    }
    const texts: ComplianceText[] = []
    let characters = 0
    const add = (text: string, location: string): void => {
      characters += text.length
      if (characters > limits.maxTextCharacters) throw new MaterialLimitError('text')
      if (text.trim()) texts.push({ text, location })
    }
    let unavailableReason: string | undefined
    if (extension === '.xlsx') {
      if ([...unpackArchive(bytes, limits, signal).values()].some(value => typeof value === 'string')) throw new MaterialInputError('表格内部文件超限或格式不支持')
      const workbook = new ExcelJS.Workbook()
      await workbook.xlsx.load(Uint8Array.from(bytes).buffer)
      const omitted = new Set<string>()
      for (const sheet of workbook.worksheets) {
        if (sheet.getImages().length > 0) omitted.add('表格里的图片还没有检查，请另存为图片后上传')
        sheet.eachRow((row) => {
          row.eachCell((cell) => {
            const value = cell.value
            if (value !== null && typeof value === 'object' && 'formula' in value && value.result === undefined) {
              omitted.add('表格里的部分公式没有计算结果，请在 Excel 中计算并保存后重新上传')
              return
            }
            add(cell.text, `${sheet.name}!${cell.address}`)
          })
        })
      }
      unavailableReason = omitted.size ? [...omitted].join('；') : undefined
    } else {
      const content = decodeText(bytes)
      if (content.length > limits.maxTextCharacters) throw new MaterialLimitError('text')
      if (extension === '.csv' || extension === '.tsv') {
        const parsed = Papa.parse<string[]>(content, {
          delimiter: extension === '.csv' ? ',' : '\t', dynamicTyping: false,
        })
        if (parsed.errors.length > 0) throw new MaterialInputError('表格格式损坏')
        parsed.data.forEach((row, index) => {
          signal.throwIfAborted()
          row.forEach((value, column) => { add(value, `R${index + 1}C${column + 1}`) })
        })
      } else content.split(/\r?\n/u).forEach((line, index) => { add(line, `L${index + 1}`) })
    }
    return assetOf(input, 'text', { texts, ...(unavailableReason === undefined ? {} : { unavailableReason }) })
  } catch (error) {
    signal.throwIfAborted()
    return unsupported(input, error instanceof MaterialLimitError ? error.message : '无法读取文件内容，请确认文件能打开后重新上传')
  }
}

/**
 * Expand bounded archives and parse all selected files without changing the sources.
 * @param files - Resolved owned attachments retaining browser-relative paths.
 * @param grouping - Whole selection or first-level product directories.
 * @param io - Immutable attachment I/O.
 * @param limits - Deployment material limits.
 * @param signal - Owning operation cancellation.
 * @param requestedGroups - Confirmed membership of original uploads; archives stay in their assigned product.
 * @returns Queued products with explicit unsupported-file observations.
 */
export async function prepareMaterials(
  files: readonly ComplianceMaterialFile[], grouping: ComplianceGrouping, io: ComplianceMaterialIO,
  limits: ComplianceLimits, signal: AbortSignal,
  requestedGroups?: readonly Pick<ComplianceMaterialGroup, 'name' | 'paths'>[],
): Promise<ComplianceProduct[]> {
  const assignments = new Map<string, number>()
  if (requestedGroups !== undefined) {
    if (requestedGroups.length === 0 || requestedGroups.length > limits.maxProducts) throw new MaterialLimitError('products')
    const originals = new Set(files.map(file => normalizeMaterialPath(file.relativePath)))
    requestedGroups.forEach((group, index) => {
      if (group.name.trim() === '' || group.name.length > limits.maxTextCharacters || group.paths.length === 0) throw new MaterialInputError('商品分组名称或素材无效')
      for (const path of group.paths) {
        const normalized = normalizeMaterialPath(path)
        if (!originals.has(normalized) || assignments.has(normalized)) throw new MaterialInputError('商品分组包含不存在或重复分配的素材')
        assignments.set(normalized, index)
      }
    })
    if (assignments.size !== originals.size) throw new MaterialInputError('每份素材必须分配给一个商品')
  }
  if (files.length > limits.maxFiles) throw new MaterialLimitError('files')
  if (files.reduce((sum, input) => sum + (input.file !== undefined && input.file.bytes <= limits.maxFileBytes ? input.file.bytes : 0), 0) > limits.maxTotalBytes) throw new MaterialLimitError('total')
  const assets: ComplianceAsset[] = []
  const assetGroups = new Map<ComplianceAssetId, number>()
  let total = 0
  let characters = requestedGroups?.reduce((sum, group) => sum + group.name.length, 0) ?? 0
  const seen = new Set<string>()
  const admit = async (input: ComplianceMaterialFile, group?: number): Promise<void> => {
    signal.throwIfAborted()
    const relativePath = normalizeMaterialPath(input.relativePath)
    if (seen.has(relativePath)) throw new MaterialInputError('素材包含重复路径')
    seen.add(relativePath)
    total += input.file !== undefined && input.file.bytes <= limits.maxFileBytes ? input.file.bytes : 0
    if (assets.length >= limits.maxFiles || total > limits.maxTotalBytes) throw new MaterialLimitError('total')
    const asset = await parseMaterial({ ...input, relativePath }, io, limits, signal)
    characters += asset.texts?.reduce((sum, item) => sum + item.text.length, 0) ?? 0
    if (characters > limits.maxTextCharacters) throw new MaterialLimitError('text')
    assets.push(asset)
    if (group !== undefined) assetGroups.set(asset.id, group)
  }
  for (const original of files) {
    signal.throwIfAborted()
    const input = { ...original, relativePath: normalizeMaterialPath(original.relativePath) }
    const assigned = assignments.get(input.relativePath)
    if (isThumbnailCache(input.relativePath)) continue
    if (input.unavailableReason !== undefined || input.file === undefined || !input.relativePath.toLowerCase().endsWith('.zip')) { await admit(input, assigned); continue }
    if (input.file.bytes > limits.maxFileBytes) { await admit({ ...input, unavailableReason: 'ZIP文件大小超限' }, assigned); continue }
    try {
      const contents = unpackArchive(await io.readFile(input.file, signal), limits, signal)
      const parent = requestedGroups === undefined ? posix.dirname(input.relativePath) : input.relativePath
      for (const [name, content] of contents) {
        const relativePath = parent === '.' ? name : `${parent}/${name}`
        if (isThumbnailCache(relativePath)) continue
        if (typeof content === 'string') {
          await admit({ relativePath, unavailableReason: content, ...(input.part === undefined ? {} : { part: input.part }) }, assigned)
        } else {
          const file = await io.saveFile(content, posix.basename(name))
          await admit({ relativePath, file, ...(input.part === undefined ? {} : { part: input.part }) }, assigned)
        }
      }
    } catch (error) {
      signal.throwIfAborted()
      if (error instanceof MaterialLimitError) throw error
      await admit({ ...input, unavailableReason: 'ZIP无法安全解压：' + (error instanceof MaterialInputError ? error.message : '压缩包损坏或文件存储失败') }, assigned)
    }
  }
  const roots = new Set(assets.map(asset => asset.relativePath.split('/')[0]))
  const wrapper = roots.size === 1 && assets.every(asset => asset.relativePath.includes('/')) ? assets[0]?.relativePath.split('/')[0] : undefined
  const groups = new Map<string, ComplianceAsset[]>(requestedGroups?.map((_group, index) => [String(index), []]))
  for (const asset of assets) {
    const path = wrapper === undefined ? asset.relativePath : asset.relativePath.slice(wrapper.length + 1)
    let name: string
    if (requestedGroups !== undefined) name = String(assetGroups.get(asset.id))
    else if (grouping === 'single') name = wrapper ?? '素材'
    else if (path.includes('/')) name = path.slice(0, path.indexOf('/'))
    else name = '根目录素材'
    const group = groups.get(name) ?? []
    group.push(asset)
    groups.set(name, group)
  }
  if (groups.size > limits.maxProducts) throw new MaterialLimitError('products')
  return [...groups].map(([name, group]) => ({
    id: createHash('sha256').update(name).update('\0').update(group.map(asset => asset.id).join('\0')).digest('hex') as ComplianceProductId,
    name: requestedGroups?.[Number(name)]?.name ?? name, state: 'queued', assets: group,
    coverage: materialCoverage(group),
    findings: group.flatMap(asset => asset.unavailableReason === undefined ? [] : [{
      id: `${asset.id}:unavailable`, ruleId: 'source-coverage', status: 'unchecked',
      summary: asset.unavailableReason, suggestion: '请上传能正常打开的原文件后重新检测',
      evidence: { assetId: asset.id, quote: '', location: asset.relativePath },
    }]),
  }))
}

/**
 * Describe availability for the submitted sections without requiring unsubmitted listing content.
 * @param assets - imported files after section confirmation.
 * @returns availability for each submitted section, including unreadable files; empty input has no sections.
 */
export function materialCoverage(assets: readonly ComplianceAsset[]): ComplianceProduct['coverage'] {
  const selectedParts = PARTS.filter(part => assets.some(asset => asset.part === part))
  return selectedParts.map((part) => {
    const selected = assets.filter(asset => asset.part === part)
    const readable = selected.filter(asset => asset.kind !== 'unsupported')
    if (readable.length === 0) return { part, status: 'missing', reason: '这部分素材还无法读取' }
    if (readable.length !== selected.length || selected.some(asset => asset.unavailableReason !== undefined)) {
      return { part, status: 'partial', reason: '这部分还有素材未能检查' }
    }
    return { part, status: 'complete' }
  })
}
