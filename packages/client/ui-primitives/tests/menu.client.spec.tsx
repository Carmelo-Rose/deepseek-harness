// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { Menu } from '@deepseek-ai/dsh-client-ui-primitives'

afterEach(cleanup)

/** Portal menu placement is measured through the supplied anchor rectangle. */
function rect(top: number, bottom: number): DOMRect {
  return { top, bottom, left: 20, right: 80, width: 60, height: bottom - top, x: 20, y: top, toJSON: () => ({}) }
}

describe('Menu portal placement', () => {
  it('flips a top-preferred menu below its anchor when the top space is insufficient, including after scroll', () => {
    const priorHeight = window.innerHeight
    const priorWidth = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetWidth')!
    const priorHeightDescriptor = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetHeight')!
    let anchor = rect(250, 284)
    window.innerHeight = 300
    Object.defineProperty(HTMLElement.prototype, 'offsetWidth', { configurable: true, get: () => 160 })
    Object.defineProperty(HTMLElement.prototype, 'offsetHeight', { configurable: true, get: () => 100 })
    try {
      render(
        <Menu
          open
          portal
          side="top"
          anchor={<button type="button">add</button>}
          items={[{ id: 'attachment', label: 'Upload attachment' }]}
          onSelect={() => {}}
          onClose={() => {}}
          getAnchorRect={() => anchor}
        />,
      )
      const menu = screen.getByRole('menu')
      expect(menu.style.top).toBe('146px')

      anchor = rect(230, 264)
      act(() => { window.dispatchEvent(new Event('resize')) })
      expect(menu.style.top).toBe('126px')

      anchor = rect(20, 54)
      act(() => { window.dispatchEvent(new Event('scroll')) })
      expect(menu.style.top).toBe('58px')
    } finally {
      window.innerHeight = priorHeight
      Object.defineProperty(HTMLElement.prototype, 'offsetWidth', priorWidth)
      Object.defineProperty(HTMLElement.prototype, 'offsetHeight', priorHeightDescriptor)
    }
  })
})
