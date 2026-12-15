import { expect, it, vi } from 'vitest'
import type { DraftAttachmentId } from '@deepseek-ai/dsh-client-ui-conversation/client'
import {
  createLatestVideoPicker,
  libraryAssetKey,
  roleForLibraryAsset,
  selectStudioDualTracks,
  selectStudioWallAssets,
  tagLibraryFile,
  type RemakeLibraryAsset,
} from '../src/client/library-bridge.ts'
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
  const fetchFile = vi.fn((item: RemakeLibraryAsset, _signal?: AbortSignal) => new Promise<File>((resolve) => {
    if (item.id === 'first') resolveFirst = resolve
    else resolveSecond = resolve
  }))
  const replace = vi.fn()
  const pending = vi.fn()
  const { pick } = createLatestVideoPicker(fetchFile, replace, pending)
  const first = pick(asset('first'))
  expect(pending).toHaveBeenCalledWith(asset('first'))
  const second = pick(asset('second'))
  expect(pending).toHaveBeenLastCalledWith(asset('second'))
  const firstFile = new File(['first'], 'same.mp4', { type: 'video/mp4' })
  const secondFile = new File(['second'], 'same.mp4', { type: 'video/mp4' })
  resolveSecond(secondFile)
  await second
  resolveFirst(firstFile)
  await first
  expect(replace).toHaveBeenCalledTimes(1)
  expect(replace).toHaveBeenCalledWith(secondFile)
})

it('aborts a pending video download when cleared and ignores a late response', async () => {
  let resolve!: (file: File) => void
  const fetchFile = vi.fn((_asset: RemakeLibraryAsset, _signal?: AbortSignal) =>
    new Promise<File>((done) => { resolve = done }))
  const replace = vi.fn()
  const pending = vi.fn()
  const picker = createLatestVideoPicker(fetchFile, replace, pending)
  const work = picker.pick(asset('video'))
  picker.cancel()
  expect(fetchFile.mock.calls[0]?.[1]?.aborted).toBe(true)
  expect(pending).toHaveBeenLastCalledWith(undefined)
  resolve(new File(['late'], 'late.mp4'))
  await work
  expect(replace).not.toHaveBeenCalled()
})

it('matches a selected library asset by identity, never by a manual file name', () => {
  const manual = new File(['manual'], 'same.mp4', { type: 'video/mp4' })
  const library = tagLibraryFile(new File(['library'], 'same.mp4', { type: 'video/mp4' }), libraryAssetKey(asset('asset-a')))
  const materials: DraftMaterial[] = [
    { id: 'manual' as DraftAttachmentId, file: manual, role: 'source' },
    { id: 'library' as DraftAttachmentId, file: library, role: 'source' },
  ]
  expect(roleForLibraryAsset(materials, libraryAssetKey(asset('asset-b')))).toBeUndefined()
  expect(roleForLibraryAsset(materials, libraryAssetKey(asset('asset-a')))).toBe('source')
  expect(roleForLibraryAsset(materials, libraryAssetKey({ ...asset('asset-a'), sourceId: 'other' }))).toBeUndefined()
})

it('shows only frequently used assets on the default Studio shelves', () => {
  const assets: RemakeLibraryAsset[] = [
    { ...asset('video-frequent'), favorite: true, createdAt: 1 },
    { ...asset('video-recent'), favorite: false, createdAt: 3 },
    { ...asset('image-frequent'), kind: 'image', favorite: false, pinnedSubject: true, createdAt: 2 },
    { ...asset('image-recent'), kind: 'image', favorite: false, pinnedSubject: false, createdAt: 4 },
  ]

  const tracks = selectStudioDualTracks(assets)

  expect(tracks.videos.map(item => item.id)).toEqual(['video-frequent'])
  expect(tracks.images.map(item => item.id)).toEqual(['image-frequent'])
  expect(selectStudioWallAssets(assets, 'all').items.map(item => item.id)).toEqual(['image-frequent', 'video-frequent'])
})

it('leaves empty default shelves empty when no assets are marked frequently used', () => {
  const assets: RemakeLibraryAsset[] = [
    { ...asset('video-recent'), favorite: false },
    { ...asset('image-recent'), kind: 'image', favorite: false, pinnedSubject: false },
  ]

  expect(selectStudioDualTracks(assets)).toEqual({ videos: [], images: [] })
  expect(selectStudioWallAssets(assets, 'all').items).toEqual([])
})

it('searches the full library when a Studio query is entered', () => {
  const assets = [
    { ...asset('video-frequent'), favorite: true, name: 'Featured.mp4' },
    { ...asset('video-library'), favorite: false, name: 'Library.mp4' },
  ]

  const tracks = selectStudioDualTracks(assets, 'library')

  expect(tracks.videos.map(item => item.id)).toEqual(['video-library'])
})
