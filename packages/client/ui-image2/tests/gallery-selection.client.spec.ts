/**
 * Process-wide Image2 feed selection map: cross-card keys, one dock host, and
 * continue/download helpers used by the results gallery.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ImageAttachmentRef } from '@deepseek-ai/dsh-attachment'
import {
  claimGallerySelectionDock,
  clearGallerySelection,
  continueGallerySelection,
  gallerySelectionCanContinue,
  gallerySelectionDockOwner,
  listGallerySelection,
  releaseGallerySelectionDock,
  setGallerySelection,
  subscribeGallerySelection,
  unregisterGallerySelectionOwner,
} from '../src/client/gallery-selection.ts'
import type { GeneratedImage } from '../src/client/meta.ts'

const image = (id: string): GeneratedImage => ({
  attachmentId: id as ImageAttachmentRef['attachmentId'],
  mediaType: 'image/png',
  bytes: 3,
  width: 64,
  height: 64,
})

afterEach(() => {
  unregisterGallerySelectionOwner('a')
  unregisterGallerySelectionOwner('b')
  clearGallerySelection()
  releaseGallerySelectionDock('a')
  releaseGallerySelectionDock('b')
  // Drop the process-wide store so the next file starts clean.
  delete (globalThis as { __dshImage2GallerySelection__?: unknown }).__dshImage2GallerySelection__
})

describe('gallery-selection', () => {
  it('claims one dock host and reassigns on release', () => {
    expect(claimGallerySelectionDock('a')).toBe(true)
    expect(claimGallerySelectionDock('b')).toBe(false)
    expect(gallerySelectionDockOwner()).toBe('a')
    setGallerySelection('a', [], false, undefined)
    setGallerySelection('b', [], false, undefined)
    releaseGallerySelectionDock('a')
    expect(gallerySelectionDockOwner()).toBe('b')
    expect(claimGallerySelectionDock('b')).toBe(true)
  })

  it('merges per-owner selection and notifies subscribers', () => {
    const listener = vi.fn()
    const stop = subscribeGallerySelection(listener)
    const loadImage = vi.fn(async () => 'blob:x')
    setGallerySelection('a', [{
      key: 'a:0', image: image('sha256:a'), index: 0, loadImage,
    }], true, vi.fn())
    setGallerySelection('b', [{
      key: 'b:0', image: image('sha256:b'), index: 0, loadImage,
    }], false, undefined)
    expect(listGallerySelection().map(item => item.key)).toEqual(['a:0', 'b:0'])
    expect(gallerySelectionCanContinue()).toBe(true)
    expect(listener.mock.calls.length).toBeGreaterThanOrEqual(2)
    clearGallerySelection()
    expect(listGallerySelection()).toEqual([])
    stop()
  })

  it('continues through the first capable owner and clears', () => {
    const continueWith = vi.fn()
    const loadImage = vi.fn(async () => 'blob:x')
    setGallerySelection('a', [{
      key: 'a:0', image: image('sha256:a'), index: 0, loadImage,
    }], true, continueWith)
    expect(continueGallerySelection()).toBe(true)
    expect(continueWith).toHaveBeenCalledWith([expect.objectContaining({ attachmentId: 'sha256:a' })])
    expect(listGallerySelection()).toEqual([])
    expect(continueGallerySelection()).toBe(false)
  })

  it('unregisters one owner without dropping another gallery selection', () => {
    const loadImage = vi.fn(async () => 'blob:x')
    setGallerySelection('a', [{
      key: 'a:0', image: image('sha256:a'), index: 0, loadImage,
    }], false, undefined)
    setGallerySelection('b', [{
      key: 'b:0', image: image('sha256:b'), index: 0, loadImage,
    }], false, undefined)
    claimGallerySelectionDock('a')
    unregisterGallerySelectionOwner('a')
    expect(listGallerySelection().map(item => item.key)).toEqual(['b:0'])
    expect(gallerySelectionDockOwner()).toBe('b')
  })

  it('skips owners that cannot continue and reports no capable owner', () => {
    const loadImage = vi.fn(async () => 'blob:x')
    // An owner holding a selection but offering no continuer: it is neither a
    // capable owner for `gallerySelectionCanContinue` nor a stopper for
    // `continueGallerySelection`, which walks past it.
    setGallerySelection('a', [{
      key: 'a:0', image: image('sha256:a'), index: 0, loadImage,
    }], false, undefined)
    expect(gallerySelectionCanContinue()).toBe(false)
    expect(continueGallerySelection()).toBe(false)
    // The walk found no capable owner, so the selection is left intact.
    expect(listGallerySelection().map(item => item.key)).toEqual(['a:0'])
  })

  it('walks past an incapable owner to the first capable one', () => {
    const continueWith = vi.fn()
    const loadImage = vi.fn(async () => 'blob:x')
    setGallerySelection('a', [{
      key: 'a:0', image: image('sha256:a'), index: 0, loadImage,
    }], false, undefined)
    setGallerySelection('b', [{
      key: 'b:0', image: image('sha256:b'), index: 0, loadImage,
    }], true, continueWith)
    expect(continueGallerySelection()).toBe(true)
    // The capable owner runs with the whole selection, its own item included.
    expect(continueWith).toHaveBeenCalledWith([
      expect.objectContaining({ attachmentId: 'sha256:a' }),
      expect.objectContaining({ attachmentId: 'sha256:b' }),
    ])
  })

  it('shares one store across duplicate module evaluations via globalThis', async () => {
    const loadImage = vi.fn(async () => 'blob:x')
    setGallerySelection('a', [{
      key: 'a:0', image: image('sha256:a'), index: 0, loadImage,
    }], false, undefined)
    claimGallerySelectionDock('a')
    const again = await import('../src/client/gallery-selection.ts')
    expect(again.listGallerySelection().map(item => item.key)).toEqual(['a:0'])
    expect(again.claimGallerySelectionDock('b')).toBe(false)
    expect(again.gallerySelectionDockOwner()).toBe('a')
  })
})
