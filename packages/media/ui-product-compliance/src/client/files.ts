/** Directory-aware browser selection; paths remain distinct from display filenames. */

/** One pending file before Session-owned upload admission. */
export interface PendingFile { readonly file: File; readonly relativePath: string }

/** The complete dropped selection exceeds the configured file-count limit. */
export class FileCountLimitError extends Error {}

/**
 * Convert an ordinary or directory file input without losing nested paths.
 * @param files - browser-selected files.
 * @returns selections in browser order.
 */
export function selectedFiles(files: Iterable<File>): PendingFile[] {
  return Array.from(files, file => ({ file, relativePath: file.webkitRelativePath || file.name }))
}

/**
 * Keep one selection per exact relative path while retaining names in other folders.
 * @param previous - retained selections.
 * @param incoming - new selections.
 * @returns selections with unchanged path identities.
 */
export function mergeFiles(previous: readonly PendingFile[], incoming: readonly PendingFile[]): PendingFile[] {
  const paths = new Set(previous.map(item => item.relativePath))
  return [...previous, ...incoming.filter((item) => {
    if (paths.has(item.relativePath)) return false
    paths.add(item.relativePath)
    return true
  })]
}

/**
 * Read dropped directories in bounded batches; browsers without entries use flat files.
 * @param transfer - drop payload supplied by the browser.
 * @param maxFiles - deployment file-count limit.
 * @returns files with their directory paths.
 */
export async function droppedFiles(transfer: DataTransfer, maxFiles: number): Promise<PendingFile[]> {
  const items: readonly { readonly kind: string; readonly webkitGetAsEntry?: () => FileSystemEntry | null }[] = Array.from(transfer.items)
  const entries = items.filter(item => item.kind === 'file').map(item => item.webkitGetAsEntry?.() ?? null)
  if (!entries.some(entry => entry?.isDirectory)) return selectedFiles(transfer.files)
  const output: PendingFile[] = []
  const visit = async (entry: FileSystemEntry, parent: string): Promise<void> => {
    const relativePath = `${parent}${entry.name}`
    if (entry.isFile) {
      if (output.length >= maxFiles) throw new FileCountLimitError('file-limit')
      const file = await new Promise<File>((resolve, reject) =>{  (entry as FileSystemFileEntry).file(resolve, reject) })
      output.push({ file, relativePath })
      return
    }
    if (!entry.isDirectory) return
    const reader = (entry as FileSystemDirectoryEntry).createReader()
    while (true) {
      const batch = await new Promise<FileSystemEntry[]>((resolve, reject) =>{  reader.readEntries(resolve, reject) })
      if (batch.length === 0) break
      for (const child of batch) await visit(child, `${relativePath}/`)
    }
  }
  for (const entry of entries) {
    if (entry === null) continue
    await visit(entry, '')
  }
  return output
}
