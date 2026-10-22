// @vitest-environment jsdom
/** Dropped folders preserve their complete directory tree and fail as one selection. */
import { describe, expect, it, vi } from 'vitest'
import { droppedFiles } from '../src/client/files.ts'

function fileEntry(name: string, file: File, error?: DOMException): FileSystemFileEntry {
  // Browser entries have native readonly members; these callbacks model their async result.
  return {
    name, isFile: true, isDirectory: false,
    file: (success, failure) => { if (error === undefined) success(file); else failure?.(error) },
  } as FileSystemFileEntry
}

function directory(name: string, batches: readonly FileSystemEntry[][]): FileSystemDirectoryEntry {
  let index = 0
  return {
    name, isFile: false, isDirectory: true,
    createReader: () => ({ readEntries: (success: FileSystemEntriesCallback) => { success(batches[index++] ?? []) } }),
  } as FileSystemDirectoryEntry
}

function transfer(entries: readonly (FileSystemEntry | null)[], files: readonly File[] = []): DataTransfer {
  const itemList = Object.assign(entries.map(entry => ({
    kind: 'file', type: '', webkitGetAsEntry: () => entry, getAsFile: () => null, getAsString: vi.fn(),
  })), { add: () => null, clear: vi.fn(), remove: vi.fn() })
  const fileList = Object.assign([...files], { item: (index: number) => files[index] ?? null })
  return {
    dropEffect: 'none', effectAllowed: 'all', types: [], items: itemList, files: fileList,
    clearData: vi.fn(), getData: () => '', setData: vi.fn(), setDragImage: vi.fn(),
  }
}

describe('directory drops', () => {
  it('reads every directory batch and retains equal filenames under different folders', async () => {
    const first = new File(['first'], 'same.png')
    const second = new File(['second'], 'same.png')
    const root = directory('batch', [
      [directory('P1', [[fileEntry('same.png', first)]])],
      [directory('P2', [[fileEntry('same.png', second)]])],
    ])
    expect(await droppedFiles(transfer([null, root]), 10)).toEqual([
      { file: first, relativePath: 'batch/P1/same.png' },
      { file: second, relativePath: 'batch/P2/same.png' },
    ])
  })

  it('uses the flat browser fallback when directory entries are unavailable', async () => {
    const image = new File(['image'], 'clipboard.png')
    const fallback = transfer([null], [image])
    const item = fallback.items[0]
    if (item === undefined) throw new Error('drop fixture missing')
    Reflect.deleteProperty(item, 'webkitGetAsEntry')
    expect(await droppedFiles(fallback, 10)).toEqual([{ file: image, relativePath: 'clipboard.png' }])
  })

  it('stops at the file count limit before requesting another file', async () => {
    const read = vi.fn<FileSystemFileEntry['file']>()
    const second = fileEntry('second.png', new File([], 'second.png'))
    Object.defineProperty(second, 'file', { value: read })
    const root = directory('batch', [[fileEntry('first.png', new File([], 'first.png')), second]])
    await expect(droppedFiles(transfer([root]), 1)).rejects.toThrow('file-limit')
    expect(read).not.toHaveBeenCalled()
  })

  it('rejects an unreadable child rather than silently dropping it from the preview', async () => {
    const root = directory('batch', [[fileEntry('broken.png', new File([], 'broken.png'), new DOMException('unreadable', 'NotReadableError'))]])
    await expect(droppedFiles(transfer([root]), 10)).rejects.toThrow('unreadable')
  })
  it('retains valid files around entries that expose neither native entry type', async () => {
    const unknown = { name: 'unsupported', isFile: false, isDirectory: false } as FileSystemEntry
    const root = directory('batch', [[unknown, fileEntry('ok.png', new File([], 'ok.png'))]])
    expect((await droppedFiles(transfer([root]), 10)).map(item => item.relativePath)).toEqual(['batch/ok.png'])
  })

})
