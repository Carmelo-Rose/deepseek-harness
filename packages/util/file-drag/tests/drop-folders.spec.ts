/** Dropped directories expand into files that carry folder paths, like a folder pick. */
import { describe, expect, it } from 'vitest'
import { readDroppedFolders } from '../src/drop-folders.ts'

/** The drop walk reads entry identity and children only; every other DOM member fails loudly. */
function unsupported(): never {
  throw new Error('the folder-drop tests never read this DOM member')
}

const filesystem: FileSystem = {
  name: 'test',
  get root() { return directoryEntry('/', []) },
}

function entryBase(fullPath: string, isFile: boolean) {
  return {
    name: fullPath.split('/').at(-1) ?? '',
    fullPath,
    isFile,
    isDirectory: !isFile,
    filesystem,
    getParent: unsupported,
  }
}

function fileEntry(fullPath: string, content = 'x'): FileSystemFileEntry {
  const name = fullPath.split('/').at(-1) ?? ''
  return {
    ...entryBase(fullPath, true),
    file: (resolve: (file: File) => void) => { resolve(new File([content], name)) },
  }
}

/** Serves its children in batches of `batch`, like Chrome's 100-entry `readEntries`. */
function directoryEntry(fullPath: string, children: readonly FileSystemEntry[], batch = 2): FileSystemDirectoryEntry {
  return {
    ...entryBase(fullPath, false),
    createReader: () => {
      let offset = 0
      return {
        readEntries: (resolve: (entries: FileSystemEntry[]) => void) => {
          resolve(children.slice(offset, offset + batch))
          offset += batch
        },
      }
    },
    getDirectory: unsupported,
    getFile: unsupported,
  }
}

/** Array storage plus the list methods; only iteration is exercised by the drop walk. */
class DropItems extends Array<DataTransferItem> implements DataTransferItemList {
  add(): DataTransferItem { return unsupported() }
  clear(): void { this.length = 0 }
  remove(): void { this.length = 0 }
}

function items(entries: readonly (FileSystemEntry | null)[]): DataTransferItemList {
  const list = new DropItems()
  for (const entry of entries) {
    list.push({ kind: 'file', type: 'image/png', getAsFile: () => null, getAsString: () => {}, webkitGetAsEntry: () => entry })
  }
  return list
}

describe('readDroppedFolders', () => {
  it('leaves a drop without directories to the shared composer handler', () => {
    expect(readDroppedFolders(items([fileEntry('/a.png'), null]))).toBeNull()
  })

  it('walks nested folders across read batches and keeps each file path', async () => {
    const folder = directoryEntry('/商品A', [
      fileEntry('/商品A/文案.txt'),
      directoryEntry('/商品A/主图', [fileEntry('/商品A/主图/1.png'), fileEntry('/商品A/主图/2.png'), fileEntry('/商品A/主图/3.png')]),
      fileEntry('/商品A/详情.pdf'),
    ])
    const files = await readDroppedFolders(items([folder]))
    expect(files?.map(file => file.webkitRelativePath)).toEqual([
      '商品A/文案.txt', '商品A/主图/1.png', '商品A/主图/2.png', '商品A/主图/3.png', '商品A/详情.pdf',
    ])
  })

  it('takes loose files in a mixed drop along without inventing a folder path', async () => {
    const files = await readDroppedFolders(items([fileEntry('/单张.png'), directoryEntry('/B', [fileEntry('/B/b.txt')])]))
    expect(files?.map(file => [file.name, file.webkitRelativePath || ''])).toEqual([['单张.png', ''], ['b.txt', 'B/b.txt']])
  })

  it('skips non-file items and items without an entry accessor', async () => {
    const list = new DropItems()
    list.push({ kind: 'string', type: 'text/plain', getAsFile: () => null, getAsString: () => {}, webkitGetAsEntry: unsupported })
    const noAccessor: DataTransferItem = { kind: 'file', type: 'image/png', getAsFile: () => null, getAsString: () => {}, webkitGetAsEntry: () => null }
    Reflect.deleteProperty(noAccessor, 'webkitGetAsEntry')
    list.push(noAccessor)
    list.push({ kind: 'file', type: 'image/png', getAsFile: () => null, getAsString: () => {}, webkitGetAsEntry: () => directoryEntry('/B', [fileEntry('/B/b.txt')]) })
    const files = await readDroppedFolders(list)
    expect(files?.map(file => file.webkitRelativePath)).toEqual(['B/b.txt'])
  })

  it('rejects when a directory cannot be read', async () => {
    const broken: FileSystemDirectoryEntry = {
      ...entryBase('/B', false),
      createReader: () => ({
        readEntries: (_success: (entries: FileSystemEntry[]) => void, error: (cause: DOMException) => void) => {
          error(new DOMException('denied'))
        },
      }),
      getDirectory: unsupported,
      getFile: unsupported,
    }
    await expect(readDroppedFolders(items([broken]))).rejects.toThrow('denied')
  })
})
