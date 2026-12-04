// @vitest-environment jsdom

import { readFileSync } from 'node:fs'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, within } from '@testing-library/react'
import { ImageLightbox } from '../src/ImageLightbox.tsx'

afterEach(cleanup)

const labels = { dialog: '原图预览', close: '关闭原图预览' }

/** Gallery width rules, read from the repo root. The thread-safe pool does not give this file a file-scheme URL. */
function lightboxCss(): string {
  return readFileSync('packages/client/ui-primitives/src/ImageLightbox.module.css', 'utf8')
}

function cssRule(selector: string): string {
  const css = lightboxCss()
  const start = css.indexOf(`${selector} {`)
  if (start < 0) throw new Error(`missing ${selector}`)
  return css.slice(start, css.indexOf('}', start) + 1)
}

describe('ImageLightbox', () => {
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

  it('closes on a mask press but not on a press over the image', () => {
    const onClose = vi.fn()
    const view = render(<ImageLightbox src="blob:original" alt="原图" labels={labels} onClose={onClose} />)
    fireEvent.mouseDown(view.getByRole('img'))
    expect(onClose).not.toHaveBeenCalled()
    const mask = document.querySelector('[aria-hidden="true"]') as HTMLElement
    fireEvent.mouseDown(mask)
    expect(onClose).toHaveBeenCalledTimes(1)
    fireEvent.mouseDown(view.getByRole('dialog', { name: '原图预览' }))
    expect(onClose).toHaveBeenCalledTimes(2)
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
