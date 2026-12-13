// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { startTabBadge } from '../src/client/tab-badge.ts'

function createCountSource(initial: number) {
  let value = initial
  const listeners = new Set<() => void>()
  return {
    get: () => value,
    subscribe: (listener: () => void) => {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
    set: (next: number) => {
      value = next
      for (const listener of [...listeners]) listener()
    },
  }
}

let dispose: (() => void) | undefined
const originalGetContext = Object.getOwnPropertyDescriptor(HTMLCanvasElement.prototype, 'getContext')

beforeEach(() => {
  document.head.innerHTML = '<title>12-08 — Baoluo</title><link rel="icon" type="image/png" href="/baoluo-logo.png" />'
  document.title = '12-08 — Baoluo'
})

afterEach(() => {
  dispose?.()
  dispose = undefined
  if (originalGetContext !== undefined) {
    Object.defineProperty(HTMLCanvasElement.prototype, 'getContext', originalGetContext)
  }
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

it('prefixes the tab title, keeps the prefix on host title updates, and restores on zero and dispose', async () => {
  const source = createCountSource(0)
  dispose = startTabBadge(source)
  expect(document.title).toBe('12-08 — Baoluo')

  source.set(2)
  expect(document.title).toBe('(2) 12-08 — Baoluo')

  source.set(1)
  expect(document.title).toBe('(1) 12-08 — Baoluo')

  // Simulate DocumentTitle switching the active conversation.
  document.title = '12-09 — Baoluo'
  await vi.waitFor(() => {
    expect(document.title).toBe('(1) 12-09 — Baoluo')
  })

  source.set(0)
  expect(document.title).toBe('12-09 — Baoluo')

  source.set(3)
  expect(document.title).toBe('(3) 12-09 — Baoluo')

  dispose()
  dispose = undefined
  expect(document.title).toBe('12-09 — Baoluo')
})

it('draws and restores the favicon dot cleanly, and tolerates image load errors', async () => {
  const fill = vi.fn()
  const drawImage = vi.fn()
  const beginPath = vi.fn()
  const arc = vi.fn()
  Object.defineProperty(HTMLCanvasElement.prototype, 'getContext', {
    configurable: true,
    value: () => ({ drawImage, beginPath, arc, fill, fillStyle: '' }),
  })
  vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockReturnValue('data:image/png;base64,badged')

  let imageBehavior: 'load' | 'error' = 'load'
  class MockImage {
    onload: (() => void) | null = null
    onerror: (() => void) | null = null
    set src(_value: string) {
      queueMicrotask(() => {
        if (imageBehavior === 'load') this.onload?.()
        else this.onerror?.()
      })
    }
  }
  vi.stubGlobal('Image', MockImage)

  const link = document.querySelector<HTMLLinkElement>('link[rel~="icon"]')
  expect(link?.getAttribute('href')).toBe('/baoluo-logo.png')

  const source = createCountSource(1)
  dispose = startTabBadge(source)

  await vi.waitFor(() => {
    expect(link?.getAttribute('href')).toBe('data:image/png;base64,badged')
  })
  expect(drawImage).toHaveBeenCalledTimes(1)
  expect(arc).toHaveBeenCalledTimes(1)
  expect(fill).toHaveBeenCalledTimes(1)

  // Incrementing while already badged reuses the badged icon without redrawing.
  source.set(2)
  expect(document.title).toBe('(2) 12-08 — Baoluo')
  expect(drawImage).toHaveBeenCalledTimes(1)

  source.set(0)
  expect(link?.getAttribute('href')).toBe('/baoluo-logo.png')

  // Image failure leaves the title badge working without throwing or mutating href.
  imageBehavior = 'error'
  source.set(1)
  await Promise.resolve()
  expect(document.title).toBe('(1) 12-08 — Baoluo')
  expect(link?.getAttribute('href')).toBe('/baoluo-logo.png')

  dispose()
  dispose = undefined
  expect(document.title).toBe('12-08 — Baoluo')
  expect(link?.getAttribute('href')).toBe('/baoluo-logo.png')
})
