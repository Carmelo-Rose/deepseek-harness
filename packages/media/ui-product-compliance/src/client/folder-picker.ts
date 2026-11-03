/** Local folder sources for the compliance composer, with paths rooted at each chosen product folder. */

/** A granted local folder and its selectable immediate children. */
export interface ComplianceFolderSource {
  readonly name: string
  readonly children: readonly string[]
  /** A null selection keeps the root as one product. An empty child prevents a partial import. */
  readonly read: (names: readonly string[] | null, signal: AbortSignal) => Promise<ComplianceFolderRead>
}

interface ComplianceFolderRead {
  readonly files: readonly File[]
  readonly emptyChild?: string
}

/**
 * Whether a filename has a supported folder image extension.
 * @param name - original filename.
 * @returns true for JPG, JPEG, PNG, or WebP.
 */
export function isComplianceFolderImage(name: string): boolean {
  return /\.(?:jpe?g|png|webp)$/i.test(name)
}

function sortedNames(names: Iterable<string>): string[] {
  return Array.from(names).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))
}

function setRelativePath(file: File, path: string): File {
  return Object.defineProperty(file, 'webkitRelativePath', { value: path })
}

async function collectImages(directory: FileSystemDirectoryHandle, path: string, files: File[], signal: AbortSignal): Promise<void> {
  signal.throwIfAborted()
  for await (const entry of directory.values()) {
    signal.throwIfAborted()
    const relativePath = `${path}/${entry.name}`
    if (entry.kind === 'directory') await collectImages(entry, relativePath, files, signal)
    else if (isComplianceFolderImage(entry.name)) files.push(setRelativePath(await entry.getFile(), relativePath))
  }
}

/**
 * Request browser access to one local directory and list its immediate subdirectories.
 * @param signal - stops listing or reading after the composer leaves this mode.
 * @returns the directory source, or undefined when the browser requires a file input.
 */
export function pickComplianceFolder(signal: AbortSignal): Promise<ComplianceFolderSource> | undefined {
  const browser: Window & { showDirectoryPicker?: () => Promise<FileSystemDirectoryHandle> } = window
  const pick = browser.showDirectoryPicker
  if (pick === undefined) return undefined
  return (async () => {
    const root = await pick.call(browser)
    signal.throwIfAborted()
    const children = new Map<string, FileSystemDirectoryHandle>()
    for await (const child of root.values()) {
      signal.throwIfAborted()
      if (child.kind === 'directory') children.set(child.name, child)
    }
    return {
      name: root.name, children: sortedNames(children.keys()),
      read: async (names, readSignal) => {
        const files: File[] = []
        if (names === null) await collectImages(root, root.name, files, readSignal)
        else for (const name of names) {
          const child = children.get(name)
          if (child === undefined) continue
          const count = files.length
          await collectImages(child, name, files, readSignal)
          if (files.length === count) return { files: [], emptyChild: name }
        }
        return { files }
      },
    }
  })()
}

/**
 * Build the subfolder list from the file input's granted directory.
 * @param picked - files enumerated by the browser under the chosen root.
 * @returns the source, or null if the file input exposes no root path.
 */
export function complianceFolderFromFiles(picked: readonly File[]): ComplianceFolderSource | null {
  const name = (picked[0]?.webkitRelativePath || '').split('/')[0]
  if (!name) return null
  const children = new Set<string>()
  const images = picked.filter(file => isComplianceFolderImage(file.name))
  for (const file of images) {
    const [, child, nested] = (file.webkitRelativePath || '').split('/', 3)
    if (child !== undefined && nested !== undefined) children.add(child)
  }
  return {
    name, children: sortedNames(children),
    read: (names) => {
      if (names === null) return Promise.resolve({ files: images })
      const selected = new Set(names)
      const files = images.flatMap((file) => {
        const path = file.webkitRelativePath.slice(name.length + 1)
        const slash = path.indexOf('/')
        return slash >= 0 && selected.has(path.slice(0, slash)) ? [setRelativePath(file, path)] : []
      })
      return Promise.resolve({ files })
    },
  }
}
