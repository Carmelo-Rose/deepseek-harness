// @vitest-environment jsdom
/** Offscreen cards preserve geometry while visible video cards load still posters only. */
import { act, render } from '@testing-library/react'
import { createRef } from 'react'
import { expect, it, vi } from 'vitest'
import type { AttachmentId } from '@deepseek-ai/dsh-attachment'
import { PERSONAL_SOURCE_ID, type MediaAssetId, type MediaAssetRecord } from '@deepseek-ai/dsh-media-library/types'
import { GalleryCard, GalleryViewport } from '../src/client/GalleryCard.tsx'

type Entry = { readonly target: Element; readonly isIntersecting: boolean }

class TestIntersectionObserver {
  target: Element | undefined
  readonly disconnect = vi.fn()

  constructor(private readonly update: (entries: Entry[]) => void) {}

  observe(target: Element): void { this.target = target }
  unobserve(target: Element): void { if (this.target === target) this.target = undefined }
  notify(visible: boolean): void {
    if (this.target !== undefined) this.update([{ target: this.target, isIntersecting: visible }])
  }
}

it('loads a still poster near the viewport and releases it when the card leaves', async () => {
  const observers: TestIntersectionObserver[] = []
  const Observer = class extends TestIntersectionObserver {
    constructor(update: (entries: Entry[]) => void) {
      super(update)
      observers.push(this)
    }
  }
  vi.stubGlobal('IntersectionObserver', Observer)
  vi.stubGlobal('ResizeObserver', undefined)
  const fetchPoster = vi.fn(async (_input: RequestInfo | URL) => ({
    ok: true,
    status: 200,
    headers: new Headers({ 'content-type': 'image/webp', 'x-media-duration-seconds': '2' }),
    blob: async () => new Blob(['poster'], { type: 'image/webp' }),
  }))
  vi.stubGlobal('fetch', fetchPoster)
  const oldCreateObjectUrl = URL['createObjectURL']
  const oldRevokeObjectUrl = URL['revokeObjectURL']
  const createObjectUrl = vi.fn(() => 'blob:gallery-video-poster')
  const revokeObjectUrl = vi.fn()
  Object.defineProperty(URL, 'createObjectURL', { configurable: true, value: createObjectUrl })
  Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: revokeObjectUrl })
  const asset: MediaAssetRecord = {
    id: 'gallery-video' as MediaAssetId, sourceId: PERSONAL_SOURCE_ID, scope: 'tenant', kind: 'video', role: 'footage',
    origin: 'video-output', name: 'sample.mp4', mediaType: 'video/mp4', bytes: 10, contentKey: 'gallery-video', version: 'gallery-poster-test',
    storage: { kind: 'file-attachment', ref: { attachmentId: 'gallery-video' as AttachmentId, name: 'sample.mp4', bytes: 10 }, mediaType: 'video/mp4' },
    favorite: false, pinnedSubject: false, tags: [], collectionIds: [], createdAt: 1, updatedAt: 1,
  }
  let view: ReturnType<typeof render> | undefined
  try {
    const viewport = new GalleryViewport(createRef<HTMLDivElement>())
    view = render(<GalleryCard viewport={viewport} asset={asset} fit="cover" t={key => key} />)
    await act(async () => { await Promise.resolve() })
    expect(view.container.querySelector('img')).toBeNull()
    expect(view.container.querySelector('video')).toBeNull()
    expect(fetchPoster).not.toHaveBeenCalled()

    const galleryObserver = observers[0]
    if (galleryObserver === undefined) throw new Error('Expected the gallery visibility observer')
    act(() => { galleryObserver.notify(true) })
    expect(view.container.querySelector('video')).toBeNull()
    expect(fetchPoster).not.toHaveBeenCalled()

    const posterObserver = observers[1]
    if (posterObserver === undefined) throw new Error('Expected the poster visibility observer')
    act(() => { posterObserver.notify(true) })
    await act(async () => { for (let tick = 0; tick < 8; tick++) await Promise.resolve() })
    expect(fetchPoster).toHaveBeenCalledTimes(1)
    expect(view.container.querySelector('img')?.getAttribute('src')).toBe('blob:gallery-video-poster')
    expect(view.container.querySelector('video')).toBeNull()

    act(() => { galleryObserver.notify(false) })
    expect(view.container.querySelector('img')).toBeNull()
    expect(revokeObjectUrl).toHaveBeenCalledWith('blob:gallery-video-poster')
    view.unmount()
    view = undefined
    expect(galleryObserver.disconnect).toHaveBeenCalled()
  } finally {
    view?.unmount()
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
    if (oldCreateObjectUrl === undefined) Reflect.deleteProperty(URL, 'createObjectURL')
    else Object.defineProperty(URL, 'createObjectURL', { configurable: true, value: oldCreateObjectUrl })
    if (oldRevokeObjectUrl === undefined) Reflect.deleteProperty(URL, 'revokeObjectURL')
    else Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: oldRevokeObjectUrl })
  }
})
