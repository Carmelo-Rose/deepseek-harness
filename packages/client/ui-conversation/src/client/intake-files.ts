/** Composer file classification and text-file conversion. */
import type { ImageMediaType } from '@deepseek-ai/dsh-attachment'

const IMAGE_TYPES: readonly ImageMediaType[] = ['image/png', 'image/jpeg', 'image/webp', 'image/gif']
const IMAGE_FILE_EXTENSIONS = ['.png', '.jpg', '.jpeg', '.webp', '.gif'] as const
/** Filename extensions accepted as plain-text input. */
export const PLAIN_FILE_EXTENSIONS = ['.txt', '.md', '.markdown', '.json', '.csv', '.yml', '.yaml', '.xml', '.log'] as const
const TEXT_TYPES = new Set(['text/plain', 'application/json', 'text/markdown', 'text/csv', 'text/xml', 'application/yaml'])
/** Native file-input accept value for Composer-supported images and text files. */
export const COMPOSER_FILE_ACCEPT = [...IMAGE_TYPES, ...PLAIN_FILE_EXTENSIONS, ...TEXT_TYPES].join(',')

type TextContents = { readonly file: File; readonly text: string }
type ClassifiedFiles = { images: File[]; texts: File[]; unsupported: File[] }
type ReadTextFilesResult = { accepted: TextContents[]; rejected: File[] }

/**
 * Split picker, drag/drop, or clipboard files into Composer-supported groups.
 * @param files - browser-owned files supplied by an intake source.
 * @returns accepted image and text files plus unsupported files.
 */
export function classifyFiles(files: readonly File[]): ClassifiedFiles {
  const images: File[] = []; const texts: File[] = []; const unsupported: File[] = []
  for (const file of files) {
    const type = file.type.toLowerCase()
    const name = file.name.toLowerCase()
    if (IMAGE_TYPES.includes(type as ImageMediaType) || IMAGE_FILE_EXTENSIONS.some(ext => name.endsWith(ext))) images.push(file)
    else if (TEXT_TYPES.has(type) || PLAIN_FILE_EXTENSIONS.some(ext => name.endsWith(ext))) texts.push(file)
    else unsupported.push(file)
  }
  return { images, texts, unsupported }
}

/**
 * Read text files and reject failed reads or NUL-containing content.
 * @param files - classified plain-text files to decode.
 * @returns accepted decoded text and rejected files.
 */
export async function readTextFiles(files: readonly File[]): Promise<ReadTextFilesResult> {
  const results = await Promise.all(files.map(async (file) => {
    try {
      const text = await file.text()
      return text.includes('\0') ? { file, ok: false as const } : { file, text, ok: true as const }
    } catch (error: unknown) {
      void error
      return { file, ok: false as const }
    }
  }))
  const accepted: TextContents[] = []; const rejected: File[] = []
  for (const result of results) {
    if (result.ok) accepted.push({ file: result.file, text: result.text })
    else rejected.push(result.file)
  }
  return { accepted, rejected }
}

/**
 * Wrap accepted text files so the prompt preserves their source names.
 * @param files - decoded text files admitted to the draft.
 * @returns draft text carrying filename delimiters for each file.
 */
export function formatTextFiles(files: readonly TextContents[]): string {
  return files.map(({ file, text }) => `--- file: ${file.name} ---\n${text}\n--- end file ---`).join('\n')
}
