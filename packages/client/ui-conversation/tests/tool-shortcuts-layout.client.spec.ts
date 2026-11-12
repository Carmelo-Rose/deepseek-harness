// @vitest-environment jsdom
import './control-row-dom.ts'
import { expect, it, onTestFinished, vi } from 'vitest'
import { observeToolShortcuts } from '../src/client/skeleton/tool-shortcuts-layout.ts'

function fixture(width: number, pinned: readonly string[] = ['a', 'b', 'c']) {
  const row = document.createElement('div')
  row.style.columnGap = '8px'
  const entries = ['a', 'b', 'c'].map((id) => {
    const entry = document.createElement('div')
    entry.dataset.toolId = id
    entry.dataset.pinned = String(pinned.includes(id))
    entry.dataset.focused = 'false'
    const button = document.createElement('button')
    button.textContent = id
    entry.append(button)
    entry.getBoundingClientRect = () => new DOMRect(0, 0, 80, 28)
    row.append(entry)
    return entry
  })
  const more = document.createElement('span')
  more.dataset.toolsMore = ''
  more.append(document.createElement('button'))
  more.getBoundingClientRect = () => new DOMRect(0, 0, 50, 28)
  row.append(more)
  document.body.append(row)
  let available = width
  row.getBoundingClientRect = () => new DOMRect(0, 0, available, 28)
  let resize = () => {}
  const disconnect = vi.fn()
  vi.stubGlobal('ResizeObserver', class {
    constructor(callback: () => void) { resize = callback }
    observe() {}
    disconnect = disconnect
  })
  const visible = vi.fn()
  const dispose = observeToolShortcuts(row, visible)
  onTestFinished(() => { dispose(); row.remove() })
  return { row, entries, more, visible, disconnect, dispose, resize: (next = available) => { available = next; resize() } }
}

it('fits all selected pins without reserving an unnecessary More button', () => {
  const view = fixture(256)
  expect(view.visible).toHaveBeenLastCalledWith(['a', 'b', 'c'])
  expect(view.more.hidden).toBe(true)
})

it('reserves More before taking the ordered prefix that fits and restores pins on expansion', () => {
  const view = fixture(220)
  expect(view.visible).toHaveBeenLastCalledWith(['a'])
  expect(view.entries.map(entry => entry.hidden)).toEqual([false, true, true])
  expect(view.entries[1]?.inert).toBe(true)
  view.resize(320)
  expect(view.visible).toHaveBeenLastCalledWith(['a', 'b', 'c'])
  view.resize(100)
  expect(view.visible).toHaveBeenLastCalledWith([])
  expect(view.more.hidden).toBe(false)
})

it('keeps unselected entries out of the row even when there is enough space', () => {
  const view = fixture(600, ['b'])
  expect(view.visible).toHaveBeenLastCalledWith(['b'])
  expect(view.more.hidden).toBe(false)
})

it('shows an unpinned selected mode until its own exit, without unmounting other tools', () => {
  const view = fixture(100, [])
  view.entries[2]!.dataset.focused = 'true'
  view.resize()
  expect(view.visible).toHaveBeenLastCalledWith(['c'])
  expect(view.row.querySelectorAll('[data-tool-id]')).toHaveLength(3)
  view.entries[2]!.dataset.focused = 'false'
  view.resize()
  expect(view.visible).toHaveBeenLastCalledWith([])
})

it('moves keyboard focus to More when a focused shortcut is collapsed', () => {
  const view = fixture(320)
  view.entries[1]!.querySelector('button')!.focus()
  view.resize(100)
  expect(document.activeElement).toBe(view.more.querySelector('button'))
  view.dispose()
  expect(view.disconnect).toHaveBeenCalledOnce()
})
