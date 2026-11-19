/**
 * Multi-format resume intake, ZIP archive expansion, SHA-256 deduplication,
 * native PDF text extraction, and scanned-page multimodal vision fallback.
 * @module @deepseek-ai/dsh-recruitment/intake
 */

import { Buffer } from 'node:buffer'
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { basename, extname } from 'node:path'
import { unzipSync } from 'fflate'
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs'
import type { AttachmentId, FileAttachmentRef, ImageAttachmentRef, ImageMediaType } from '@deepseek-ai/dsh-attachment/types'
import type { AttachmentStore } from '@deepseek-ai/dsh-attachment'
import type { FileSystem } from '@deepseek-ai/dsh-fs'
import { OfficeSourceKey, type OfficeDocumentExtension, type OfficeKit, type OfficeKitSource } from '@deepseek-ai/dsh-office-kit'
import type { Session } from '@deepseek-ai/dsh-session'
import { randomUUID } from '@deepseek-ai/dsh-util-crypto'
import { errorMessageOf, RecruitmentError } from './error.ts'
import type { ParsedResumeSnapshot, UncheckedReasonCode } from './types.ts'

const TEXT_EXTENSIONS = new Set(['txt', 'md', 'markdown'])
const OFFICE_WORD_EXTENSIONS = new Set<OfficeDocumentExtension>(['doc', 'docx', 'odt'])
const IMAGE_EXTENSIONS: Readonly<Record<string, ImageMediaType>> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
}
const IGNORED_ARCHIVE_BASENAMES = new Set(['.ds_store', 'thumbs.db'])

/** Limits and thresholds governing resume parsing and multimodal fallback. */
export interface IntakeLimits {
  /** Maximum byte size of a single raw resume or archive file. */
  readonly maxResumeBytes: number
  /** Maximum deduplicated candidate entries admitted in one batch. */
  readonly maxCandidatesPerBatch: number
  /** Minimum extracted characters per PDF page before treating the PDF as scanned. */
  readonly pdfMinCharsPerPageForTextLayer: number
  /** Maximum rendered pages sent to vision OCR for a scanned PDF. */
  readonly maxVisionPagesPerResume: number
}

/** Callback that transcribes one or more normalized resume page images via an image-capable model. */
export type VisionTranscribeFn = (
  images: readonly ImageAttachmentRef[],
  fileName: string,
  signal: AbortSignal,
) => Promise<string>

/** Optional native PDF text extractor override for deterministic testing. */
export type PdfNativeExtractFn = (
  bytes: Uint8Array,
  signal: AbortSignal,
) => Promise<{ readonly pageCount: number; readonly pages: readonly string[] }>

/** Services consumed during resume intake. */
export interface IntakeDependencies {
  readonly fs?: FileSystem | undefined
  readonly attachments?: AttachmentStore | undefined
  readonly officeKit?: OfficeKit | undefined
  readonly visionTranscribe?: VisionTranscribeFn | undefined
  readonly extractPdfPages?: PdfNativeExtractFn | undefined
  readonly ownerId: string
}

/** Raw file entry discovered before format-specific text extraction. */
export interface RawResumeInput {
  readonly fileName: string
  readonly bytes?: Uint8Array | undefined
  readonly imageRef?: ImageAttachmentRef | undefined
  readonly oversizeBytes?: number | undefined
}

/** Deduplicated intake outcome across all submitted files. */
export interface IntakeBatchOutcome {
  readonly resumes: readonly ParsedResumeSnapshot[]
  readonly duplicateFiles: readonly string[]
}

/**
 * Compute lowercase hex SHA-256 of raw file bytes.
 * @param bytes - raw file content.
 * @returns 64-character hex digest.
 */
export function sha256Hex(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex')
}

function normalizedExtension(fileName: string): string {
  return extname(fileName).toLowerCase().replace(/^\./u, '')
}

function shouldIgnoreArchiveEntry(entryPath: string): boolean {
  const normalized = entryPath.replaceAll('\\', '/')
  if (normalized.endsWith('/') || normalized.includes('__MACOSX/')) return true
  const base = basename(normalized)
  return base.startsWith('._') || IGNORED_ARCHIVE_BASENAMES.has(base.toLowerCase())
}

function uncheckedSnapshot(
  fileName: string,
  extension: string,
  bytes: number,
  sha256: string,
  reason: UncheckedReasonCode,
  detail: string,
): ParsedResumeSnapshot {
  return {
    fileName,
    extension,
    bytes,
    sha256,
    extractionMethod: 'none',
    text: '',
    uncheckedReason: reason,
    uncheckedDetail: detail,
  }
}

/**
 * Default `pdfjs-dist` page text extractor running in-process without worker font loading.
 * @param bytes - raw PDF bytes.
 * @param signal - cancellation signal.
 * @returns page count and extracted text per 1-based page.
 */
export async function defaultExtractPdfPages(
  bytes: Uint8Array,
  signal: AbortSignal,
): Promise<{ readonly pageCount: number; readonly pages: readonly string[] }> {
  signal.throwIfAborted()
  const copy = new Uint8Array(bytes.byteLength)
  copy.set(bytes)
  const loadingTask = getDocument({
    data: copy,
    useSystemFonts: true,
    disableFontFace: true,
    verbosity: 0,
  })
  try {
    const doc = await loadingTask.promise
    const pages: string[] = []
    for (let pageNumber = 1; pageNumber <= doc.numPages; pageNumber += 1) {
      signal.throwIfAborted()
      const page = await doc.getPage(pageNumber)
      const textContent = await page.getTextContent()
      const chunks: string[] = []
      for (const item of textContent.items) {
        /* v8 ignore next 3 -- pdfjs TextMarkedContent items carry no string content */
        if ('str' in item) {
          chunks.push(item.str, item.hasEOL ? '\n' : ' ')
        }
      }
      pages.push(chunks.join('').replace(/[ \t]+\n/gu, '\n').trim())
    }
    return { pageCount: doc.numPages, pages }
  } finally {
    await loadingTask.destroy()
  }
}

function memoryOfficeSource(ownerId: string, fileName: string, bytes: Uint8Array, sha256: string): OfficeKitSource {
  return {
    key: OfficeSourceKey(JSON.stringify(['recruitment', ownerId, fileName, sha256])),
    version: sha256,
    bytes: bytes.byteLength,
    read(signal, maxBytes) {
      signal.throwIfAborted()
      if (bytes.byteLength > maxBytes) {
        return Promise.reject(new RecruitmentError('RECRUITMENT_LIMIT_EXCEEDED', 'Resume exceeds Office converter byte limit.'))
      }
      return Promise.resolve({ bytes, version: sha256 })
    },
  }
}

async function transcribeSingleImage(
  refs: readonly ImageAttachmentRef[],
  fileName: string,
  ext: string,
  byteLength: number,
  digest: string,
  visionTranscribe: VisionTranscribeFn | undefined,
  signal: AbortSignal,
): Promise<ParsedResumeSnapshot> {
  if (visionTranscribe === undefined) {
    return uncheckedSnapshot(
      fileName,
      ext,
      byteLength,
      digest,
      'scanned_pdf_requires_vision',
      '图片简历需要支持视觉输入的模型进行识别，当前模型路由未声明图像输入能力',
    )
  }
  try {
    const text = (await visionTranscribe(refs, fileName, signal)).trim()
    if (text.length === 0) {
      return uncheckedSnapshot(fileName, ext, byteLength, digest, 'empty_resume_content', '图片简历未识别出有效文字内容')
    }
    return {
      fileName,
      extension: ext,
      bytes: byteLength,
      sha256: digest,
      extractionMethod: 'image-vision-ocr',
      text: `[Page 1]\n${text}`,
    }
  } catch (error) {
    signal.throwIfAborted()
    return uncheckedSnapshot(fileName, ext, byteLength, digest, 'model_evaluation_failed', `图片简历识别失败：${errorMessageOf(error)}`)
  }
}

async function parseSingleFile(
  input: RawResumeInput,
  limits: IntakeLimits,
  deps: IntakeDependencies,
  signal: AbortSignal,
): Promise<ParsedResumeSnapshot> {
  signal.throwIfAborted()
  const ext = normalizedExtension(input.fileName) || 'unknown'

  if (input.oversizeBytes !== undefined) {
    return uncheckedSnapshot(
      input.fileName,
      ext,
      input.oversizeBytes,
      `oversize:${input.fileName}:${String(input.oversizeBytes)}`,
      'file_too_large',
      `文件大小（${String(input.oversizeBytes)} 字节）超出单份简历上限（${String(limits.maxResumeBytes)} 字节）`,
    )
  }

  if (input.imageRef !== undefined) {
    const ref = input.imageRef
    return transcribeSingleImage([ref], input.fileName, ext, ref.bytes, `image:${ref.attachmentId}`, deps.visionTranscribe, signal)
  }

  const bytes = input.bytes ?? new Uint8Array(0)
  if (bytes.byteLength > limits.maxResumeBytes) {
    return uncheckedSnapshot(
      input.fileName,
      ext,
      bytes.byteLength,
      `oversize:${input.fileName}:${String(bytes.byteLength)}`,
      'file_too_large',
      `文件大小（${String(bytes.byteLength)} 字节）超出单份简历上限（${String(limits.maxResumeBytes)} 字节）`,
    )
  }
  const digest = sha256Hex(bytes)
  if (bytes.byteLength === 0) {
    return uncheckedSnapshot(input.fileName, ext, 0, digest, 'empty_resume_content', '简历文件为空（0 字节）')
  }

  if (TEXT_EXTENSIONS.has(ext)) {
    if (bytes.includes(0)) {
      return uncheckedSnapshot(input.fileName, ext, bytes.byteLength, digest, 'binary_or_corrupted_text', '文本文件包含二进制空字节或编码损坏')
    }
    let decoded: string
    try {
      decoded = new TextDecoder('utf-8', { fatal: true }).decode(bytes).trim()
    } catch {
      return uncheckedSnapshot(input.fileName, ext, bytes.byteLength, digest, 'binary_or_corrupted_text', '文本文件不是有效的 UTF-8 编码')
    }
    if (decoded.length === 0) {
      return uncheckedSnapshot(input.fileName, ext, bytes.byteLength, digest, 'empty_resume_content', '文本简历内容为空')
    }
    return {
      fileName: input.fileName,
      extension: ext,
      bytes: bytes.byteLength,
      sha256: digest,
      extractionMethod: 'utf8-text',
      text: decoded,
    }
  }

  const imageMediaType = IMAGE_EXTENSIONS[ext]
  if (imageMediaType !== undefined) {
    if (deps.attachments === undefined || deps.visionTranscribe === undefined) {
      return uncheckedSnapshot(
        input.fileName,
        ext,
        bytes.byteLength,
        digest,
        'scanned_pdf_requires_vision',
        '图片简历需要挂载附件存储与支持图像输入的模型路由',
      )
    }
    const saved = await deps.attachments.saveImages([{ data: bytes, mediaType: imageMediaType, name: input.fileName }])
    return transcribeSingleImage(saved, input.fileName, ext, bytes.byteLength, digest, deps.visionTranscribe, signal)
  }

  if (OFFICE_WORD_EXTENSIONS.has(ext as OfficeDocumentExtension)) {
    if (deps.officeKit === undefined) {
      return uncheckedSnapshot(
        input.fileName,
        ext,
        bytes.byteLength,
        digest,
        'office_converter_unavailable',
        '未挂载 Office 文档转换服务（officeKit），无法解析 Word/ODT 简历',
      )
    }
    try {
      const converted = await deps.officeKit.convertTo({
        extension: ext as OfficeDocumentExtension,
        format: 'txt',
        source: memoryOfficeSource(deps.ownerId, input.fileName, bytes, digest),
        output: { owner: deps.ownerId, name: `${randomUUID()}.txt` },
      }, signal)
      const text = (await readFile(converted.path, { encoding: 'utf8', signal })).trim()
      if (text.length === 0) {
        return uncheckedSnapshot(input.fileName, ext, bytes.byteLength, digest, 'empty_resume_content', 'Word 简历转换后无有效文字（可能为纯图片排版）')
      }
      return {
        fileName: input.fileName,
        extension: ext,
        bytes: bytes.byteLength,
        sha256: digest,
        extractionMethod: 'office-convert-txt',
        text,
      }
    } catch (error) {
      signal.throwIfAborted()
      return uncheckedSnapshot(input.fileName, ext, bytes.byteLength, digest, 'office_conversion_failed', `Word 文档转换失败：${errorMessageOf(error)}`)
    }
  }

  if (ext === 'pdf') {
    const extractPdf = deps.extractPdfPages ?? defaultExtractPdfPages
    let extracted: { readonly pageCount: number; readonly pages: readonly string[] }
    try {
      extracted = await extractPdf(bytes, signal)
    } catch (error) {
      signal.throwIfAborted()
      return uncheckedSnapshot(
        input.fileName,
        ext,
        bytes.byteLength,
        digest,
        'corrupted_or_encrypted_pdf',
        `PDF 解析失败（文件损坏或受密码保护）：${errorMessageOf(error)}`,
      )
    }

    const totalChars = extracted.pages.reduce((sum, page) => sum + page.replace(/\s+/gu, '').length, 0)
    const avgCharsPerPage = totalChars / Math.max(1, extracted.pageCount)

    if (avgCharsPerPage >= limits.pdfMinCharsPerPageForTextLayer) {
      const formatted = extracted.pages
        .map((pageText, idx) => `[Page ${String(idx + 1)}]\n${pageText}`)
        .join('\n\n')
        .trim()
      return {
        fileName: input.fileName,
        extension: ext,
        bytes: bytes.byteLength,
        sha256: digest,
        extractionMethod: 'pdf-text-layer',
        text: formatted,
      }
    }

    if (deps.officeKit !== undefined && deps.attachments !== undefined && deps.visionTranscribe !== undefined) {
      try {
        const pageNumbers = Array.from(
          { length: Math.min(extracted.pageCount, limits.maxVisionPagesPerResume) },
          (_, idx) => idx + 1,
        )
        const imageLimits = deps.attachments.imageLimits
        const rendered = await deps.officeKit.renderImages({
          extension: 'pdf',
          source: memoryOfficeSource(deps.ownerId, input.fileName, bytes, digest),
          pages: pageNumbers,
          maxImages: Math.min(pageNumbers.length, imageLimits.maxImagesPerMessage),
          maxPixels: imageLimits.maxImagePixels,
          maxDimension: imageLimits.maxImageDimension,
          maxBytes: imageLimits.maxMessageImageBytes,
        }, signal)
        const refs = await deps.attachments.saveImages(
          rendered.images.map((img, idx) => ({
            data: img.png,
            mediaType: 'image/png' as const,
            name: `${basename(input.fileName, '.pdf')}-p${String(idx + 1)}.png`,
          })),
        )
        const visionText = (await deps.visionTranscribe(refs, input.fileName, signal)).trim()
        if (visionText.length > 0) {
          return {
            fileName: input.fileName,
            extension: ext,
            bytes: bytes.byteLength,
            sha256: digest,
            extractionMethod: 'pdf-vision-ocr',
            text: visionText,
          }
        }
      } catch (error) {
        signal.throwIfAborted()
        return uncheckedSnapshot(
          input.fileName,
          ext,
          bytes.byteLength,
          digest,
          'scanned_pdf_requires_vision',
          `扫描版 PDF 视觉识别失败：${errorMessageOf(error)}`,
        )
      }
    }

    return uncheckedSnapshot(
      input.fileName,
      ext,
      bytes.byteLength,
      digest,
      'scanned_pdf_requires_vision',
      '检测到扫描版或极低文字密度 PDF，需同时启用 Office 渲染与多模态模型路由，或由人工核验原件',
    )
  }

  return uncheckedSnapshot(
    input.fileName,
    ext,
    bytes.byteLength,
    digest,
    'unsupported_format',
    `暂不支持自动解析 .${ext} 格式简历，支持 PDF、DOCX、DOC、ODT、TXT、MD、PNG/JPG 及 ZIP 压缩包`,
  )
}

function expandRawInputs(inputs: readonly RawResumeInput[], limits: IntakeLimits): RawResumeInput[] {
  const expanded: RawResumeInput[] = []
  for (const input of inputs) {
    if (normalizedExtension(input.fileName) === 'zip' && input.bytes !== undefined) {
      if (input.bytes.byteLength > limits.maxResumeBytes * 4) {
        expanded.push({ fileName: input.fileName, oversizeBytes: input.bytes.byteLength })
        continue
      }
      try {
        const archive = unzipSync(input.bytes)
        const names = Object.keys(archive).filter(name => !shouldIgnoreArchiveEntry(name)).sort()
        for (const entryName of names) {
          expanded.push({ fileName: `${basename(input.fileName)}/${entryName}`, bytes: archive[entryName]! })
        }
      } catch {
        expanded.push({ fileName: input.fileName, bytes: new Uint8Array(0) })
      }
      continue
    }
    expanded.push(input)
  }
  return expanded
}

/**
 * Parse and deduplicate a batch of raw resume inputs while preserving `unchecked` status on unreadable files.
 * @param inputs - raw files or image attachments.
 * @param limits - byte, count, and PDF density thresholds.
 * @param deps - filesystem, Office converter, attachment store, and vision callback.
 * @param signal - cancellation signal.
 * @returns deduplicated {@link ParsedResumeSnapshot} list and skipped duplicate filenames.
 */
export async function parseResumeInputs(
  inputs: readonly RawResumeInput[],
  limits: IntakeLimits,
  deps: IntakeDependencies,
  signal: AbortSignal,
): Promise<IntakeBatchOutcome> {
  const expanded = expandRawInputs(inputs, limits)
  if (expanded.length === 0) {
    throw new RecruitmentError('RECRUITMENT_INVALID_INPUT', 'No resume files were found in the supplied source.')
  }
  if (expanded.length > limits.maxCandidatesPerBatch) {
    throw new RecruitmentError(
      'RECRUITMENT_LIMIT_EXCEEDED',
      `Resume batch count (${String(expanded.length)}) exceeds maxCandidatesPerBatch (${String(limits.maxCandidatesPerBatch)}).`,
    )
  }

  const seenDigests = new Set<string>()
  const resumes: ParsedResumeSnapshot[] = []
  const duplicateFiles: string[] = []

  for (const item of expanded) {
    signal.throwIfAborted()
    const snapshot = await parseSingleFile(item, limits, deps, signal)
    if (snapshot.uncheckedReason === undefined && seenDigests.has(snapshot.sha256)) {
      duplicateFiles.push(snapshot.fileName)
      continue
    }
    if (snapshot.uncheckedReason === undefined) {
      seenDigests.add(snapshot.sha256)
    }
    resumes.push(snapshot)
  }
  return { resumes, duplicateFiles }
}

/**
 * Collect authorized Session attachments (`FileAttachmentRef` and `ImageAttachmentRef`) by id.
 * @param session - calling Agent's Session.
 * @param attachments - mounted AttachmentStore.
 * @param attachmentIds - requested attachment identifiers.
 * @param maxResumeBytes - per-file byte ceiling.
 * @param signal - cancellation signal.
 * @returns raw resume inputs ready for {@link parseResumeInputs}.
 */
export async function collectSessionAttachmentInputs(
  session: Session,
  attachments: AttachmentStore,
  attachmentIds: readonly AttachmentId[],
  maxResumeBytes: number,
  signal: AbortSignal,
): Promise<RawResumeInput[]> {
  if (attachmentIds.length === 0) {
    throw new RecruitmentError('RECRUITMENT_INVALID_INPUT', 'attachmentIds must contain at least one Session attachment id.')
  }
  const available = new Map<AttachmentId, FileAttachmentRef | ImageAttachmentRef>()
  for (const event of session.snapshotEvents()) {
    if (event.type !== 'user/message') continue
    for (const part of event.data.content) {
      if (part.type === 'file' || part.type === 'image') {
        available.set(part.attachment.attachmentId, part.attachment)
      }
    }
  }

  const inputs: RawResumeInput[] = []
  for (const id of attachmentIds) {
    signal.throwIfAborted()
    const ref = available.get(id)
    if (ref === undefined) {
      throw new RecruitmentError(
        'RECRUITMENT_INVALID_INPUT',
        `Attachment "${id}" is not present in the current Session.`,
      )
    }
    if ('mediaType' in ref) {
      const ext = ref.mediaType.split('/')[1]!
      inputs.push({ fileName: ref.name ?? `resume-${id.slice(0, 8)}.${ext}`, imageRef: ref })
      continue
    }
    const maxAllowed = normalizedExtension(ref.name) === 'zip' ? maxResumeBytes * 4 : maxResumeBytes
    if (ref.bytes > maxAllowed) {
      inputs.push({ fileName: ref.name, oversizeBytes: ref.bytes })
      continue
    }
    const chunks: Uint8Array[] = []
    for await (const chunk of attachments.readFileStream(ref, signal)) {
      chunks.push(chunk)
    }
    inputs.push({ fileName: ref.name, bytes: Buffer.concat(chunks) })
  }
  return inputs
}

/**
 * Collect direct resume files inside a workspace directory using `ctx.fs` read authority.
 * @param fs - mounted FileSystem service.
 * @param directoryPath - path resolved relative to `cwd`.
 * @param cwd - optional Session working directory.
 * @param maxResumeBytes - per-file byte ceiling.
 * @param signal - cancellation signal.
 * @returns raw resume inputs sorted in directory name order.
 */
export async function collectDirectoryInputs(
  fs: FileSystem,
  directoryPath: string,
  cwd: string | undefined,
  maxResumeBytes: number,
  signal: AbortSignal,
): Promise<RawResumeInput[]> {
  const dirTarget = await fs.resolve(directoryPath, { ...(cwd === undefined ? {} : { cwd }), signal })
  const dirInfo = await fs.stat(dirTarget, signal)
  if (dirInfo === undefined) {
    throw new RecruitmentError('RECRUITMENT_INVALID_INPUT', `Resume directory "${dirTarget.displayPath}" does not exist.`)
  }
  if (dirInfo.type !== 'directory') {
    throw new RecruitmentError('RECRUITMENT_INVALID_INPUT', `"${dirTarget.displayPath}" is not a directory.`)
  }
  const entries = await fs.listDir(dirTarget, signal)
  const inputs: RawResumeInput[] = []
  for (const entry of entries) {
    signal.throwIfAborted()
    if (entry.type !== 'file' || entry.name.startsWith('.')) continue
    const maxAllowed = normalizedExtension(entry.name) === 'zip' ? maxResumeBytes * 4 : maxResumeBytes
    if (entry.size !== undefined && entry.size > maxAllowed) {
      inputs.push({ fileName: entry.name, oversizeBytes: entry.size })
      continue
    }
    const bytes = await fs.readBytes(entry.target, signal, maxAllowed)
    inputs.push({ fileName: entry.name, bytes })
  }
  return inputs
}
