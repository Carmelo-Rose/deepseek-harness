// @vitest-environment jsdom

import { readFileSync } from 'node:fs'
import { useState } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, within } from '@testing-library/react'
import { ImageLightbox } from '../src/client/ImageLightbox.tsx'
import { Menu } from '../src/client/Menu.tsx'

afterEach(cleanup)

const labels = { dialog: '原图预览', close: '关闭原图预览' }

/** Gallery width rules, read from the repo root. The thread-safe pool does not give this file a file-scheme URL. */
function lightboxCss(): string {
  return readFileSync('packages/client/ui-primitives/src/client/ImageLightbox.module.css', 'utf8')
}

function cssRule(selector: string): string {
  const css = lightboxCss()
  const start = css.indexOf(`${selector} {`)
  if (start < 0) throw new Error(`missing ${selector}`)
  return css.slice(start, css.indexOf('}', start) + 1)
}

function ruleBody(selector: string): string {
  const css = lightboxCss()
  const token = `${selector} {`
  const start = css.indexOf(token)
  if (start < 0) throw new Error(`missing ${selector}`)
  const bodyStart = start + token.length
  return css.slice(bodyStart, css.indexOf('}', bodyStart)).replace(/\/\*[\s\S]*?\*\//g, '')
}

function declarations(selector: string): Map<string, string> {
  const declared = new Map<string, string>()
  for (const part of ruleBody(selector).split(';')) {
    const splitAt = part.indexOf(':')
    if (splitAt < 0) continue
    declared.set(part.slice(0, splitAt).trim(), part.slice(splitAt + 1).trim())
  }
  return declared
}

function pixels(value: string | undefined): number {
  if (value === undefined || !value.endsWith('px')) throw new Error(`expected a px length, got ${value}`)
  return Number(value.slice(0, -2))
}

/**
 * jsdom does not place flex items. Apply the strip's padding, gap, and justification
 * to the frame width the lightbox measured.
 */
function stripPlacement(frame: number, count: number): { offset: number; content: number; center: number } {
  const strip = declarations('.thumbs')
  const thumb = declarations('.thumb')
  const justify = strip.get('justify-content') ?? ''
  const padding = pixels(strip.get('padding'))
  const gap = pixels(strip.get('gap'))
  const content = count * pixels(thumb.get('width')) + Math.max(0, count - 1) * gap
  const inner = frame - padding * 2
  const tokens = justify.split(/\s+/)
  const centers = tokens.includes('center')
  const safe = tokens.includes('safe')
  let offset = 0
  if (centers && (safe ? content <= inner : true)) offset = (inner - content) / 2
  return { offset, content, center: padding + offset + content / 2 }
}

class FrameObserver implements ResizeObserver {
  static latest: FrameObserver | undefined
  readonly observed = new Set<Element>()
  constructor(private readonly callback: ResizeObserverCallback) {
    FrameObserver.latest = this
  }
  observe(target: Element): void { this.observed.add(target) }
  unobserve(target: Element): void { this.observed.delete(target) }
  disconnect(): void { this.observed.clear() }
  takeRecords(): ResizeObserverEntry[] { return [] }
  fire(target: Element): void {
    this.callback([{ target } as ResizeObserverEntry], this)
  }
}

function frameOf(view: { getByRole: (role: string, options: { name: string }) => HTMLElement }): HTMLElement {
  const frame = view.getByRole('img', { name: '原图' }).parentElement
  if (frame === null) throw new Error('expected the image frame')
  return frame
}

function installFrameMeasurement(box: { natural: number; locked: number }): { restore: () => void } {
  const previous = globalThis.ResizeObserver
  let nested = false
  globalThis.ResizeObserver = FrameObserver
  const rect = vi.spyOn(HTMLImageElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLImageElement) {
    if (this.getAttribute('alt') !== '原图') return new DOMRect()
    const framed = this.parentElement?.hasAttribute('data-frame') === true
    if (!nested && FrameObserver.latest !== undefined) {
      nested = true
      const observed = [...FrameObserver.latest.observed]
      const stage = observed.find(element => element.tagName !== 'IMG')
      const image = observed.find(element => element.tagName === 'IMG')
      if (stage !== undefined) FrameObserver.latest.fire(stage)
      if (image !== undefined) FrameObserver.latest.fire(image)
    }
    return new DOMRect(0, 0, framed ? box.locked : box.natural, 400)
  })
  return {
    restore: () => {
      rect.mockRestore()
      FrameObserver.latest = undefined
      if (previous === undefined) Reflect.deleteProperty(globalThis, 'ResizeObserver')
      else globalThis.ResizeObserver = previous
    },
  }
}

describe('ImageLightbox', () => {
  it('releases an unfinished original when closing its preview', () => {
    const view = render(<ImageLightbox src="original:1" previewSrc="thumb:1" alt="原图"
      labels={{ ...labels, failed: '失败' }} onClose={vi.fn()} />)
    const image = view.getByRole('img', { name: '原图' })
    Object.defineProperty(image, 'complete', { configurable: true, value: false })
    view.unmount()
    expect(image.hasAttribute('src')).toBe(false)
  })

  it('keeps a stable gallery while showing the preview until the original loads', () => {
    const frames = [1, 2].map(n => ({ src: `thumb:${n}`, label: `第 ${n} 张` }))
    const onImageLoad = vi.fn()
    const view = render(<ImageLightbox src="original:1" previewSrc="thumb:1" alt="原图"
      labels={{ ...labels, failed: '失败', position: '第 1 / 共 2 张' }}
      thumbnails={frames} thumbnailIndex={0} onSelectThumbnail={vi.fn()} onClose={vi.fn()} onImageLoad={onImageLoad} />)
    const image = view.getByRole('img', { name: '原图' })
    const frame = image.parentElement
    expect(frame?.hasAttribute('data-loading')).toBe(true)
    expect(frame?.querySelector('img[aria-hidden="true"][src="thumb:1"]')).not.toBeNull()
    expect(frame?.style.width).toBe('')
    fireEvent.load(image)
    expect(frame?.hasAttribute('data-loading')).toBe(false)
    expect(frame?.querySelector('img[aria-hidden="true"][src="thumb:1"]')).toBeNull()
    expect(onImageLoad).toHaveBeenCalledOnce()
  })

  it('shows the supplied title and starts a new image load when returning to a failed frame', () => {
    const onClose = vi.fn()
    const imageLabels = { ...labels, title: '原图 · 货号 444', failed: '原图加载失败' }
    const frame = (src: string) => <ImageLightbox src={src} alt="原图" labels={imageLabels} onClose={onClose} />
    const view = render(frame('blob:first'))
    expect(view.getByText('原图 · 货号 444')).toBeTruthy()
    const original = view.getByRole('img')
    fireEvent.error(original)
    expect(view.getByRole('alert').textContent).toBe('原图加载失败')
    expect(view.queryByRole('img')).toBeNull()

    view.rerender(frame('blob:second'))
    expect(view.queryByRole('alert')).toBeNull()
    expect(view.getByRole('img').getAttribute('src')).toBe('blob:second')
    view.rerender(frame('blob:first'))
    expect(view.getByRole('img').getAttribute('src')).toBe('blob:first')
    expect(view.getByRole('img')).not.toBe(original)
    expect(onClose).not.toHaveBeenCalled()
  })

  it('marks the preview so pan does not start a native file drag', () => {
    const view = render(<ImageLightbox src="blob:original" alt="原图" labels={labels} onClose={vi.fn()} />)
    expect(view.getByRole('dialog').hasAttribute('data-image-lightbox')).toBe(true)
    expect(view.getByRole('img').getAttribute('draggable')).toBe('false')
  })

  it('zooms toward the cursor, pans while zoomed, and offers download beside close', () => {
    const onDownload = vi.fn()
    const view = render(<ImageLightbox
      src="blob:original"
      alt="原图"
      labels={{ ...labels, download: '下载到本地' }}
      onClose={vi.fn()}
      onDownload={onDownload}
    />)
    const image = view.getByRole('img')
    const rect = vi.spyOn(image, 'getBoundingClientRect').mockReturnValue({
      x: 0, y: 0, top: 0, left: 0, bottom: 200, right: 100, width: 100, height: 200, toJSON() { return {} },
    })
    try {
      // Cursor at the visual center: scale without shifting the frame.
      fireEvent.wheel(image, { deltaY: -120, clientX: 50, clientY: 100 })
      expect(image.style.transform).toBe('scale(1.15)')
      expect(image.style.cursor).toBe('grab')
      // Cursor toward the top-left: the next zoom step pulls that corner under the pointer.
      fireEvent.wheel(image, { deltaY: -120, clientX: 20, clientY: 40 })
      expect(image.style.transform).toBe('translate(3.91px, 7.83px) scale(1.3)')
      fireEvent.pointerDown(image, { button: 0, clientX: 40, clientY: 20, pointerId: 1 })
      fireEvent.pointerMove(image, { clientX: 70, clientY: 50, pointerId: 1 })
      expect(image.style.transform).toBe('translate(33.91px, 37.83px) scale(1.3)')
      fireEvent.pointerUp(image, { pointerId: 1 })
      fireEvent.wheel(image, { deltaY: 120, clientX: 50, clientY: 100 })
      fireEvent.wheel(image, { deltaY: 120, clientX: 50, clientY: 100 })
      expect(image.style.transform).toBe('')
      expect(image.style.cursor).toBe('')
    } finally { rect.mockRestore() }
    fireEvent.click(view.getByRole('button', { name: '下载到本地' }))
    expect(onDownload).toHaveBeenCalledOnce()
    expect(view.getByRole('button', { name: '关闭原图预览' })).toBeTruthy()
  })

  it('focuses its close control, closes by button and Escape, and restores focus', () => {
    const opener = document.createElement('button')
    document.body.appendChild(opener)
    opener.focus()
    const onClose = vi.fn()
    const view = render(<ImageLightbox src="blob:original" alt="原图" labels={labels} onClose={onClose} />)
    const close = view.getByRole('button', { name: '关闭原图预览' })
    expect(document.activeElement).toBe(close)
    fireEvent.keyDown(window, { key: 'a' })
    fireEvent.keyDown(window, { key: 'ArrowLeft' })
    fireEvent.keyDown(window, { key: 'ArrowRight' })
    expect(onClose).not.toHaveBeenCalled()
    const outerKey = vi.fn()
    document.body.addEventListener('keydown', outerKey)
    try {
      fireEvent.keyDown(close, { key: 'Escape' })
      expect(outerKey).not.toHaveBeenCalled()
    } finally { document.body.removeEventListener('keydown', outerKey) }
    fireEvent.click(close)
    expect(onClose).toHaveBeenCalledTimes(2)
    view.unmount()
    expect(document.activeElement).toBe(opener)
    opener.remove()
  })

  it('tolerates a focus owner it cannot restore (no active element at mount)', () => {
    // jsdom always reports body as the fallback active element; stub the
    // element-less state a detached focus can leave.
    Object.defineProperty(document, 'activeElement', { configurable: true, get: () => null })
    try {
      const view = render(<ImageLightbox src="blob:original" alt="原图" labels={labels} onClose={vi.fn()} />)
      view.unmount()
    } finally {
      delete (document as { activeElement?: unknown }).activeElement
    }
  })

  it('closes on a mask press or a click on the image', () => {
    const onClose = vi.fn()
    const view = render(<ImageLightbox src="blob:original" alt="原图" labels={labels} onClose={onClose} />)
    const image = view.getByRole('img')
    fireEvent.pointerDown(image, { button: 0, clientX: 10, clientY: 10, pointerId: 1 })
    fireEvent.pointerUp(image, { pointerId: 1, clientX: 10, clientY: 10 })
    expect(onClose).toHaveBeenCalledTimes(1)
    const mask = document.querySelector('[aria-hidden="true"]') as HTMLElement
    fireEvent.mouseDown(mask)
    expect(onClose).toHaveBeenCalledTimes(2)
    fireEvent.mouseDown(view.getByRole('dialog', { name: '原图预览' }))
    expect(onClose).toHaveBeenCalledTimes(3)
  })

  it('closes from the dim area the gallery covers, and keeps the image and strip', () => {
    const onClose = vi.fn()
    const onSelectThumbnail = vi.fn()
    const frames = [
      { src: 'blob:one', label: '第 1 张' },
      { src: 'blob:two', label: '第 2 张' },
    ]
    const view = render(<ImageLightbox
      src="blob:one" alt="原图" labels={{ ...labels, position: '第 1 / 共 2 张' }}
      thumbnails={frames} thumbnailIndex={0} onSelectThumbnail={onSelectThumbnail} onClose={onClose}
    />)
    fireEvent.mouseDown(view.getByRole('img', { name: '原图' }))
    fireEvent.click(view.getByRole('button', { name: '第 2 张' }))
    expect(onClose).not.toHaveBeenCalled()
    expect(onSelectThumbnail).toHaveBeenCalledWith(1)
    const image = view.getByRole('img', { name: '原图' })
    const strip = view.getByRole('button', { name: '第 1 张' }).parentElement
    const frame = image.parentElement
    expect(frame).toBe(strip?.parentElement)
    expect(frame).toBe(view.getByText('第 1 / 共 2 张').parentElement)
    const gallery = cssRule('.gallery')
    const thumbs = cssRule('.thumbs')
    expect(gallery).toMatch(/(?<![\w-])width:\s*max-content/)
    expect(gallery).toMatch(/grid-template-columns:\s*max-content/)
    expect(gallery).not.toMatch(/(?<![\w-])width:\s*min\(100%,\s*1600px\)/)
    expect(thumbs).toMatch(/width:\s*0/)
    expect(thumbs).toMatch(/min-width:\s*100%/)
    expect(thumbs).toMatch(/overflow-x:\s*auto/)
    if (frame === null) throw new Error('expected the image frame')
    fireEvent.mouseDown(frame)
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('keeps Tab focus inside the dialog controls', () => {
    const view = render(<ImageLightbox
      src="blob:original" alt="原图"
      labels={{ ...labels, prev: '上一张', next: '下一张' }}
      onClose={vi.fn()} onPrev={vi.fn()} onNext={vi.fn()}
    />)
    const close = view.getByRole('button', { name: '关闭原图预览' })
    const prev = view.getByRole('button', { name: '上一张' })
    const next = view.getByRole('button', { name: '下一张' })
    expect(document.activeElement).toBe(close)
    fireEvent.keyDown(window, { key: 'Tab' })
    expect(document.activeElement).toBe(prev)
    fireEvent.keyDown(window, { key: 'Tab', shiftKey: true })
    expect(document.activeElement).toBe(close)
    const outside = document.createElement('button')
    document.body.appendChild(outside)
    outside.focus()
    fireEvent.keyDown(window, { key: 'Tab' })
    expect(document.activeElement).toBe(prev)
    outside.focus()
    fireEvent.keyDown(window, { key: 'Tab', shiftKey: true })
    expect(document.activeElement).toBe(next)
    outside.remove()
  })

  it('ignores Tab when the dialog reports no controls', () => {
    const view = render(<ImageLightbox src="blob:original" alt="原图" labels={labels} onClose={vi.fn()} />)
    const query = vi.spyOn(Element.prototype, 'querySelectorAll').mockImplementation(function (this: Element, selectors) {
      if (selectors === 'button') return undefined as never
      // oxlint-disable-next-line typescript/no-deprecated -- Delegate every other query to the document.
      return Document.prototype.querySelectorAll.call(document, selectors)
    })
    try {
      fireEvent.keyDown(window, { key: 'Tab' })
      fireEvent.keyDown(window, { key: 'Tab', shiftKey: true })
    } finally {
      query.mockRestore()
    }
    expect(view.getByRole('button', { name: '关闭原图预览' })).toBeTruthy()
  })

  it('navigates with arrow keys and on-screen controls when provided', () => {
    const onPrev = vi.fn()
    const onNext = vi.fn()
    const view = render(<ImageLightbox
      src="blob:original"
      alt="原图"
      labels={{ ...labels, prev: '上一张', next: '下一张' }}
      onClose={vi.fn()}
      onPrev={onPrev}
      onNext={onNext}
    />)
    fireEvent.keyDown(window, { key: 'ArrowLeft' })
    fireEvent.keyDown(window, { key: 'ArrowRight' })
    expect(onPrev).toHaveBeenCalledTimes(1)
    expect(onNext).toHaveBeenCalledTimes(1)
    fireEvent.click(view.getByRole('button', { name: '上一张' }))
    fireEvent.click(view.getByRole('button', { name: '下一张' }))
    expect(onPrev).toHaveBeenCalledTimes(2)
    expect(onNext).toHaveBeenCalledTimes(2)
  })

  it('shows a position line and selectable thumbnails only for two or more frames', () => {
    const onSelectThumbnail = vi.fn()
    const frames = [
      { src: 'blob:one', label: '第 1 张' },
      { src: 'blob:two', label: '第 2 张' },
    ]
    const hidden = render(<ImageLightbox
      src="blob:one" alt="原图" labels={{ ...labels, position: '第 1 / 共 1 张' }}
      thumbnails={frames.slice(0, 1)} thumbnailIndex={0} onSelectThumbnail={onSelectThumbnail} onClose={vi.fn()}
    />)
    expect(hidden.queryByRole('button', { name: '第 1 张' })).toBeNull()
    expect(hidden.queryByText('第 1 / 共 1 张')).toBeNull()
    hidden.unmount()

    const partial = render(<ImageLightbox
      src="blob:one" alt="原图" labels={labels}
      thumbnails={frames} thumbnailIndex={0} onClose={vi.fn()}
    />)
    expect(partial.queryByRole('button', { name: '第 1 张' })).toBeNull()
    partial.unmount()

    const unlabeled = render(<ImageLightbox
      src="blob:one" alt="原图" labels={labels}
      thumbnails={frames} thumbnailIndex={0} onSelectThumbnail={onSelectThumbnail} onClose={vi.fn()}
    />)
    expect(unlabeled.queryByRole('button', { name: '第 1 张' })).toBeNull()
    unlabeled.unmount()

    const scrollIntoView = vi.fn()
    Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', { configurable: true, value: scrollIntoView })
    const view = render(<ImageLightbox
      src="blob:two" alt="原图" labels={{ ...labels, position: '第 2 / 共 2 张' }}
      thumbnails={frames} thumbnailIndex={1} onSelectThumbnail={onSelectThumbnail} onClose={vi.fn()}
    />)
    expect(view.getByText('第 2 / 共 2 张')).toBeTruthy()
    expect(view.getByRole('button', { name: '第 2 张' })).toHaveProperty('ariaCurrent', 'true')
    expect(scrollIntoView).toHaveBeenCalled()
    fireEvent.click(view.getByRole('button', { name: '第 1 张' }))
    expect(onSelectThumbnail).toHaveBeenCalledWith(0)
  })

  it('loads a strip image only after that frame nears the strip', () => {
    class IntersectionObserverStub implements IntersectionObserver {
      static instances: IntersectionObserverStub[] = []
      readonly observed = new Set<Element>()
      readonly root: Element | Document | null
      readonly rootMargin: string
      readonly scrollMargin = ''
      readonly thresholds: readonly number[] = []
      constructor(private readonly callback: IntersectionObserverCallback, options?: IntersectionObserverInit) {
        this.root = options?.root ?? null
        this.rootMargin = options?.rootMargin ?? ''
        IntersectionObserverStub.instances.push(this)
      }
      observe(element: Element): void { this.observed.add(element) }
      unobserve(element: Element): void { this.observed.delete(element) }
      disconnect(): void { this.observed.clear() }
      takeRecords(): IntersectionObserverEntry[] { return [] }
      intersect(element: Element, isIntersecting: boolean): void {
        this.callback([{ target: element, isIntersecting } as IntersectionObserverEntry], this)
      }
    }
    vi.stubGlobal('IntersectionObserver', IntersectionObserverStub)
    const onSelect = vi.fn()
    try {
      const view = render(<ImageLightbox
        src="blob:one" alt="原图" labels={{ ...labels, position: '第 1 / 共 2 张' }}
        thumbnails={[{ src: 'blob:one', label: '第 1 张' }, { src: 'blob:two', label: '第 2 张' }]}
        thumbnailIndex={0} onSelectThumbnail={onSelect} onClose={vi.fn()}
      />)
      const first = view.getByRole('button', { name: '第 1 张' })
      const second = view.getByRole('button', { name: '第 2 张' })
      expect(within(first).queryByRole('presentation')).toBeNull()
      expect(within(second).queryByRole('presentation')).toBeNull()
      const observer = IntersectionObserverStub.instances.find(item => item.observed.has(first))
      expect(observer?.rootMargin).toBe('64px')
      if (observer === undefined) throw new Error('missing strip observer')
      act(() => { observer.intersect(first, true) })
      expect(within(first).getByRole('presentation').getAttribute('src')).toBe('blob:one')
      expect(within(second).queryByRole('presentation')).toBeNull()
      fireEvent.click(second)
      expect(onSelect).toHaveBeenCalledWith(1)
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('centers three thumbnails under the rendered image without widening the frame', () => {
    const box = { natural: 320, locked: 320 }
    const measurement = installFrameMeasurement(box)
    const onClose = vi.fn()
    try {
      const frames = [1, 2, 3].map(n => ({ src: `blob:${n}`, label: `第 ${n} 张` }))
      const view = render(<ImageLightbox
        src="blob:1" alt="原图" labels={{ ...labels, position: '第 1 / 共 3 张' }}
        thumbnails={frames} thumbnailIndex={0} onSelectThumbnail={vi.fn()} onClose={onClose}
      />)
      const frame = frameOf(view)
      const strip = view.getByRole('button', { name: '第 1 张' }).parentElement
      if (strip === null) throw new Error('expected the thumbnail strip')
      expect(frame.style.width).toBe('320px')
      expect(frame.hasAttribute('data-frame')).toBe(true)
      expect(strip.parentElement).toBe(frame)
      expect(declarations('.gallery').get('min-width')).toBe('0')
      expect(declarations('.gallery[data-frame]').get('grid-template-columns')).toBe('minmax(0, 100%)')
      expect(declarations('.thumbs').get('overflow-x')).toBe('auto')
      const placed = stripPlacement(320, 3)
      expect(placed.content).toBeLessThan(320)
      expect(placed.center).toBe(160)
      expect(placed.offset).toBeGreaterThan(0)
      fireEvent.mouseDown(view.getByRole('img', { name: '原图' }))
      fireEvent.mouseDown(view.getByRole('button', { name: '第 2 张' }))
      expect(onClose).not.toHaveBeenCalled()
      fireEvent.mouseDown(strip)
      fireEvent.mouseDown(view.getByText('第 1 / 共 3 张'))
      fireEvent.mouseDown(frame)
      const mask = document.querySelector('[aria-hidden="true"]')
      if (mask === null) throw new Error('expected the mask')
      fireEvent.mouseDown(mask)
      expect(onClose).toHaveBeenCalledTimes(4)
    } finally {
      measurement.restore()
    }
  })

  it('scrolls a long thumbnail row inside the rendered image instead of widening it', () => {
    const box = { natural: 320, locked: 320 }
    const measurement = installFrameMeasurement(box)
    const onClose = vi.fn()
    try {
      const frames = Array.from({ length: 12 }, (_, index) => ({
        src: `blob:${index}`, label: `第 ${index + 1} 张`,
      }))
      const view = render(<ImageLightbox
        src="blob:0" alt="原图" labels={{ ...labels, position: '第 1 / 共 12 张' }}
        thumbnails={frames} thumbnailIndex={0} onSelectThumbnail={vi.fn()} onClose={onClose}
      />)
      const frame = frameOf(view)
      expect(frame.style.width).toBe('320px')
      const placed = stripPlacement(320, 12)
      expect(placed.content).toBeGreaterThan(320)
      expect(placed.offset).toBe(0)
      expect(parseFloat(frame.style.width)).toBeLessThan(placed.content)
      fireEvent.mouseDown(view.getByRole('button', { name: '第 12 张' }))
      expect(onClose).not.toHaveBeenCalled()
      fireEvent.mouseDown(frame)
      expect(onClose).toHaveBeenCalledTimes(1)
    } finally {
      measurement.restore()
    }
  })

  it('uses the height-limited image width when that is narrower than the unlocked image', () => {
    const box = { natural: 1160, locked: 400 }
    const measurement = installFrameMeasurement(box)
    try {
      const frames = [1, 2, 3].map(n => ({ src: `blob:${n}`, label: `第 ${n} 张` }))
      const view = render(<ImageLightbox
        src="blob:1" alt="原图" labels={{ ...labels, position: '第 1 / 共 3 张' }}
        thumbnails={frames} thumbnailIndex={0} onSelectThumbnail={vi.fn()} onClose={vi.fn()}
      />)
      expect(frameOf(view).style.width).toBe('400px')
      view.unmount()
      box.natural = 200
      box.locked = 0
      const collapsed = render(<ImageLightbox
        src="blob:1" alt="原图" labels={{ ...labels, position: '第 1 / 共 3 张' }}
        thumbnails={frames} thumbnailIndex={0} onSelectThumbnail={vi.fn()} onClose={vi.fn()}
      />)
      expect(frameOf(collapsed).style.width).toBe('200px')
    } finally {
      measurement.restore()
    }
  })

  it('follows a narrower image and a wider stage without letting the strip set the width', () => {
    const box = { natural: 320, locked: 320 }
    const measurement = installFrameMeasurement(box)
    try {
      const frames = [1, 2, 3].map(n => ({ src: `blob:${n}`, label: `第 ${n} 张` }))
      const view = render(<ImageLightbox
        src="blob:1" alt="原图" labels={{ ...labels, position: '第 1 / 共 3 张' }}
        thumbnails={frames} thumbnailIndex={0} onSelectThumbnail={vi.fn()} onClose={vi.fn()}
      />)
      const frame = frameOf(view)
      const observer = FrameObserver.latest
      if (observer === undefined) throw new Error('expected a frame observer')
      const image = view.getByRole('img', { name: '原图' })
      frame.removeAttribute('data-frame')
      act(() => { observer.fire(image) })
      expect(frame.style.width).toBe('320px')
      expect(frame.hasAttribute('data-frame')).toBe(true)
      act(() => { observer.fire(image) })
      expect(frame.style.width).toBe('320px')
      box.locked = 300
      act(() => { observer.fire(image) })
      expect(frame.style.width).toBe('300px')
      box.locked = 0
      act(() => { observer.fire(image) })
      expect(frame.style.width).toBe('300px')
      box.natural = 480
      box.locked = 480
      const stage = [...observer.observed].find(element => element.tagName !== 'IMG')
      if (stage === undefined) throw new Error('expected the stage observer')
      act(() => { observer.fire(stage) })
      expect(frame.style.width).toBe('480px')
      const placed = stripPlacement(480, 3)
      expect(placed.center).toBe(240)
    } finally {
      measurement.restore()
    }
  })

  it('keeps the measured frame when a later read reports no image width', () => {
    const box = { natural: 320, locked: 320 }
    const measurement = installFrameMeasurement(box)
    try {
      const frames = [1, 2].map(n => ({ src: `blob:${n}`, label: `第 ${n} 张` }))
      const view = render(<ImageLightbox
        src="blob:1" alt="原图" labels={{ ...labels, position: '第 1 / 共 2 张' }}
        thumbnails={frames} thumbnailIndex={0} onSelectThumbnail={vi.fn()} onClose={vi.fn()}
      />)
      const frame = frameOf(view)
      expect(frame.style.width).toBe('320px')
      box.natural = 0
      const observer = FrameObserver.latest
      const stage = observer === undefined
        ? undefined
        : [...observer.observed].find(element => element.tagName !== 'IMG')
      if (observer === undefined || stage === undefined) throw new Error('expected the stage observer')
      act(() => { observer.fire(stage) })
      expect(frame.style.width).toBe('320px')
      expect(frame.hasAttribute('data-frame')).toBe(true)
      view.unmount()
      box.natural = 0
      box.locked = 0
      const empty = render(<ImageLightbox
        src="blob:1" alt="原图" labels={{ ...labels, position: '第 1 / 共 2 张' }}
        thumbnails={frames} thumbnailIndex={0} onSelectThumbnail={vi.fn()} onClose={vi.fn()}
      />)
      const unmeasured = frameOf(empty)
      expect(unmeasured.style.width).toBe('')
      expect(unmeasured.hasAttribute('data-frame')).toBe(false)
      box.natural = 280
      box.locked = 280
      fireEvent.load(empty.getByRole('img', { name: '原图' }))
      expect(unmeasured.style.width).toBe('280px')
    } finally {
      measurement.restore()
    }
  })

  it('clears the frame when the main image fails and ignores a later image-size notice', () => {
    const box = { natural: 320, locked: 320 }
    const measurement = installFrameMeasurement(box)
    try {
      const frames = [1, 2].map(n => ({ src: `blob:${n}`, label: `第 ${n} 张` }))
      const view = render(<ImageLightbox
        src="blob:1" alt="原图" labels={{ ...labels, failed: '原图加载失败', position: '第 1 / 共 2 张' }}
        thumbnails={frames} thumbnailIndex={0} onSelectThumbnail={vi.fn()} onClose={vi.fn()}
      />)
      const image = view.getByRole('img', { name: '原图' })
      const frame = image.parentElement
      if (frame === null) throw new Error('expected the image frame')
      Object.defineProperty(image, 'complete', { configurable: true, value: true })
      Object.defineProperty(image, 'naturalWidth', { configurable: true, value: 320 })
      fireEvent.load(image)
      expect(frame.style.width).toBe('320px')
      fireEvent.error(image)
      expect(view.getByRole('alert').textContent).toBe('原图加载失败')
      expect(frame.style.width).toBe('')
      expect(frame.hasAttribute('data-frame')).toBe(false)
      const observer = FrameObserver.latest
      if (observer === undefined) throw new Error('expected a frame observer')
      act(() => { observer.fire(document.body) })
      expect(frame.style.width).toBe('')
    } finally {
      measurement.restore()
    }
  })

  it('measures again from the window when ResizeObserver is unavailable', () => {
    const previous = globalThis.ResizeObserver
    Reflect.deleteProperty(globalThis, 'ResizeObserver')
    const box = { natural: 300, locked: 300 }
    const rect = vi.spyOn(HTMLImageElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLImageElement) {
      if (this.getAttribute('alt') !== '原图') return new DOMRect()
      const framed = this.parentElement?.hasAttribute('data-frame') === true
      return new DOMRect(0, 0, framed ? box.locked : box.natural, 400)
    })
    try {
      const frames = [1, 2, 3].map(n => ({ src: `blob:${n}`, label: `第 ${n} 张` }))
      const view = render(<ImageLightbox
        src="blob:1" alt="原图" labels={{ ...labels, position: '第 1 / 共 3 张' }}
        thumbnails={frames} thumbnailIndex={0} onSelectThumbnail={vi.fn()} onClose={vi.fn()}
      />)
      const frame = frameOf(view)
      expect(frame.style.width).toBe('300px')
      box.natural = 360
      box.locked = 360
      act(() => { window.dispatchEvent(new Event('resize')) })
      expect(frame.style.width).toBe('360px')
      expect(stripPlacement(360, 3).center).toBe(180)
      view.unmount()
    } finally {
      rect.mockRestore()
      if (previous === undefined) Reflect.deleteProperty(globalThis, 'ResizeObserver')
      else globalThis.ResizeObserver = previous
    }
  })
})

it('leaves Escape to an open context menu before closing the image', () => {
  const onClose = vi.fn()
  const view = render(<ImageLightbox src="blob:original" alt="Image" labels={labels} onClose={onClose} />)
  const menu = document.createElement('div')
  menu.setAttribute('role', 'menu')
  menu.tabIndex = 0
  document.body.append(menu)
  menu.focus()
  try {
    fireEvent.keyDown(view.getByRole('button'), { key: 'Escape' })
    expect(onClose).not.toHaveBeenCalled()
  } finally { menu.remove() }
  fireEvent.keyDown(view.getByRole('button'), { key: 'Escape' })
  expect(onClose).toHaveBeenCalledOnce()
})

it('leaves Tab and Escape to the search controls in a portaled image menu', () => {
  const onClose = vi.fn()
  function Preview() {
    const [point, setPoint] = useState<{ x: number; y: number }>()
    return <>
      <ImageLightbox src="blob:original" alt="Image" labels={labels} onClose={onClose}
        contextMenuProps={{ tabIndex: 0, onContextMenu: (event) => {
          event.preventDefault()
          setPoint({ x: event.clientX, y: event.clientY })
        } }} />
      <Menu open={point !== undefined} anchor={null} anchorPoint={point} portal contextual
        search={{ label: 'Search actions', clearLabel: 'Clear search', value: '', onChange: () => {} }}
        items={[{ id: 'copy', label: 'Copy image' }]} onClose={() => { setPoint(undefined) }} />
    </>
  }
  const view = render(<Preview />)
  const image = view.getByRole('img')
  image.focus()
  fireEvent.contextMenu(image)
  const search = view.getByRole('searchbox', { name: 'Search actions' })
  const clear = view.getByRole('button', { name: 'Clear search' })
  expect(document.activeElement).toBe(search)
  expect(fireEvent.keyDown(search, { key: 'Tab' })).toBe(true)
  clear.focus()
  fireEvent.keyDown(clear, { key: 'Tab' })
  expect(document.activeElement).toBe(view.getByRole('menuitem', { name: 'Copy image' }))
  clear.focus()
  fireEvent.keyDown(clear, { key: 'Escape' })
  expect(view.queryByRole('searchbox')).toBeNull()
  expect(document.activeElement).toBe(image)
  expect(onClose).not.toHaveBeenCalled()
  fireEvent.keyDown(image, { key: 'Escape' })
  expect(onClose).toHaveBeenCalledOnce()
})
