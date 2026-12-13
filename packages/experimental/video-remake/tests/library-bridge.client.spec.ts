import { expect, it, vi } from 'vitest'
import type { DraftAttachmentId } from '@deepseek-ai/dsh-client-ui-conversation/client'
import { createLatestVideoPicker, roleForLibraryAsset, tagLibraryFile, type RemakeLibraryAsset } from '../src/client/library-bridge.ts'
import type { DraftMaterial } from '../src/client/draft.ts'

function asset(id: string): RemakeLibraryAsset {
  return {
    id, sourceId: 'local', kind: 'video', role: 'footage', name: 'same.mp4', version: '1',
    favorite: true, pinnedSubject: false, tags: [], createdAt: 1, updatedAt: 1, storage: { kind: 'local' },
  }
}

it('keeps the most recently clicked video when fetches resolve out of order', async () => {
  let resolveFirst!: (file: File) => void
  let resolveSecond!: (file: File) => void
  const fetchFile = vi.fn((item: RemakeLibraryAsset) => new Promise<File>((resolve) => {
    if (item.id === 'first') resolveFirst = resolve
    else resolveSecond = resolve
  }))
  const replace = vi.fn()
  const pick = createLatestVideoPicker(fetchFile, replace)
  const first = pick(asset('first'))
  const second = pick(asset('second'))
  const firstFile = new File(['first'], 'same.mp4', { type: 'video/mp4' })
  const secondFile = new File(['second'], 'same.mp4', { type: 'video/mp4' })
  resolveSecond(secondFile)
  await second
  resolveFirst(firstFile)
  await first
  expect(replace).toHaveBeenCalledTimes(1)
  expect(replace).toHaveBeenCalledWith(secondFile)
})

it('matches a selected library asset by identity, never by a manual file name', () => {
  const manual = new File(['manual'], 'same.mp4', { type: 'video/mp4' })
  const library = tagLibraryFile(new File(['library'], 'same.mp4', { type: 'video/mp4' }), 'asset-a')
  const materials: DraftMaterial[] = [
    { id: 'manual' as DraftAttachmentId, file: manual, role: 'source' },
    { id: 'library' as DraftAttachmentId, file: library, role: 'source' },
  ]
  expect(roleForLibraryAsset(materials, 'asset-b')).toBeUndefined()
  expect(roleForLibraryAsset(materials, 'asset-a')).toBe('source')
})
