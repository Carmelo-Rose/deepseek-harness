/** Dropped directories expand into files that carry folder paths, like a folder pick. */
import { describe, expect, it } from 'vitest'
import { readDroppedFolders } from '../src/client/drop-folders.ts'

function fileEntry(fullPath: string, content = 'x'): FileSystemFileEntry {
  const name = fullPath.split('/').at(-1) ?? ''
  return {
    isFile: true, isDirectory: false, name, fullPath,
    file: (resolve: (file: File) => void) => { resolve(new File([content], name)) },
  } as unknown as FileSystemFileEntry
}

/** Serves its children in batches of `batch`, like Chrome's 100-entry `readEntries`. */
function directoryEntry(fullPath: string, children: readonly FileSystemEntry[], batch = 2): FileSystemDirectoryEntry {
  return {
    isFile: false, isDirectory: true, name: fullPath.split('/').at(-1) ?? '', fullPath,
    createReader: () => {
      let offset = 0
      return {
        readEntries: (resolve: (entries: FileSystemEntry[]) => void) => {
          resolve(children.slice(offset, offset + batch))
          offset += batch
        },
      }
    },
  } as unknown as FileSystemDirectoryEntry
}

function items(entries: readonly (FileSystemEntry | null)[]): DataTransferItemList {
  return entries.map(entry => ({ kind: 'file', webkitGetAsEntry: () => entry })) as unknown as DataTransferItemList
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

  it('rejects when a directory cannot be read', async () => {
    const broken = {
      isFile: false, isDirectory: true, name: 'B', fullPath: '/B',
      createReader: () => ({ readEntries: (_: unknown, reject: (error: Error) => void) => { reject(new Error('denied')) } }),
    } as unknown as FileSystemDirectoryEntry
    await expect(readDroppedFolders(items([broken]))).rejects.toThrow('denied')
  })
})
