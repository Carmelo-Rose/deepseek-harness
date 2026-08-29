/** Composer file classification and text-file conversion. */
import type { ImageMediaType } from '@deepseek-ai/dsh-attachment'

const IMAGE_TYPES: readonly ImageMediaType[] = ['image/png', 'image/jpeg', 'image/webp', 'image/gif']
const IMAGE_FILE_EXTENSIONS = ['.png', '.jpg', '.jpeg', '.webp', '.gif'] as const
/** Extensions treated as text when the browser MIME is empty or generic. */
export const TEXT_FILE_EXTENSIONS = [
  '.txt', '.md', '.markdown', '.json', '.csv', '.yml', '.yaml', '.xml', '.log',
] as const
const TEXT_TYPES = new Set([
  'text/plain', 'application/json', 'text/markdown', 'text/csv', 'text/xml', 'application/yaml',
])
/** `accept` value for the composer plus-menu file picker. */
export const COMPOSER_FILE_ACCEPT = [...IMAGE_TYPES, ...TEXT_FILE_EXTENSIONS, ...TEXT_TYPES].join(',')

type TextContents = { readonly file: File; readonly text: string }
type ClassifiedFiles = { images: File[]; texts: File[]; unsupported: File[] }
type ReadTextFilesResult = { accepted: TextContents[]; rejected: File[] }

/**
 * Split a picker or drop batch into images, text files, and everything else.
 * @param files - files chosen by the user.
 * @returns disjoint image, text, and unsupported lists.
 */
export function classifyFiles(files: readonly File[]): ClassifiedFiles {
  const images: File[] = []
  const texts: File[] = []
  const unsupported: File[] = []
  for (const file of files) {
    const type = file.type.toLowerCase()
    const name = file.name.toLowerCase()
    if (IMAGE_TYPES.includes(type as ImageMediaType) || IMAGE_FILE_EXTENSIONS.some(ext => name.endsWith(ext))) {
      images.push(file)
    } else if (TEXT_TYPES.has(type) || TEXT_FILE_EXTENSIONS.some(ext => name.endsWith(ext))) {
      texts.push(file)
    } else {
      unsupported.push(file)
    }
  }
  return { images, texts, unsupported }
}

/**
 * Read text files as UTF-8 and drop any file that contains a NUL byte.
 * @param files - classified text files.
 * @returns accepted contents and files that failed to read as text.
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
  const accepted: TextContents[] = []
  const rejected: File[] = []
  for (const result of results) {
    if (result.ok) accepted.push({ file: result.file, text: result.text })
    else rejected.push(result.file)
  }
  return { accepted, rejected }
}

/**
 * Format accepted text files as fenced composer inserts.
 * @param files - successfully read text files.
 * @returns concatenated file blocks for draft insertion.
 */
export function formatTextFiles(files: readonly TextContents[]): string {
  return files.map(({ file, text }) => `--- file: ${file.name} ---\n${text}\n--- end file ---`).join('\n')
}
