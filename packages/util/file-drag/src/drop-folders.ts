/** Folder drops: expand dropped directories into files shaped like a folder pick (`webkitRelativePath`). */

function fileOf(entry: FileSystemFileEntry): Promise<File> {
  return new Promise((resolve, reject) => { entry.file(resolve, reject) })
}

/** `readEntries` yields batches; an empty batch ends the directory. */
async function childrenOf(directory: FileSystemDirectoryEntry): Promise<FileSystemEntry[]> {
  const reader = directory.createReader()
  const children: FileSystemEntry[] = []
  for (;;) {
    const batch = await new Promise<FileSystemEntry[]>((resolve, reject) => { reader.readEntries(resolve, reject) })
    if (batch.length === 0) return children
    children.push(...batch)
  }
}

async function collect(entry: FileSystemEntry, files: File[]): Promise<void> {
  if (entry.isFile) {
    const file = await fileOf(entry as FileSystemFileEntry)
    const path = entry.fullPath.replace(/^\//u, '')
    // A loose top-level file keeps the plain name, like any other dropped file.
    if (path.includes('/')) Object.defineProperty(file, 'webkitRelativePath', { value: path })
    files.push(file)
    return
  }
  for (const child of await childrenOf(entry as FileSystemDirectoryEntry)) await collect(child, files)
}

/**
 * Take over a drop only when it carries a directory. The entries must be read
 * synchronously inside the event; the walk itself may then finish later.
 * @param items - the drop's `DataTransfer.items`.
 * @returns every dropped file with folder paths preserved, or `null` when no directory was dropped.
 */
export function readDroppedFolders(items: DataTransferItemList): Promise<readonly File[]> | null {
  const entries: FileSystemEntry[] = []
  let hasDirectory = false
  for (const item of items) {
    if (item.kind !== 'file' || typeof item.webkitGetAsEntry !== 'function') continue
    const entry = item.webkitGetAsEntry()
    if (entry === null) continue
    entries.push(entry)
    if (entry.isDirectory) hasDirectory = true
  }
  if (!hasDirectory) return null
  return (async () => {
    const files: File[] = []
    for (const entry of entries) await collect(entry, files)
    return files
  })()
}
