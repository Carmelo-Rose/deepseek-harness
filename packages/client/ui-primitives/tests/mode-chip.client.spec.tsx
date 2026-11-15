// @vitest-environment jsdom
import { createRef } from 'react'
import type { MouseEventHandler } from 'react'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ModeChip } from '@deepseek-ai/dsh-client-ui-primitives'
import css from '../src/ModeChip.module.css'

afterEach(cleanup)

describe('ModeChip', () => {
  it('renders an idle chip as one plain segment, with no menu affordance', () => {
    const onClick = vi.fn()
    render(
      <ModeChip>
        <ModeChip.Segment kind="identity" label="Generate image" onClick={onClick}>
          Generate image
        </ModeChip.Segment>
      </ModeChip>,
    )

    const segment = screen.getByRole('button', { name: 'Generate image' })
    expect(segment.getAttribute('aria-haspopup')).toBeNull()
    expect(segment.getAttribute('aria-expanded')).toBeNull()
    fireEvent.click(segment)
    expect(onClick).toHaveBeenCalledOnce()
  })

  it('shows an optional status tag beside the segment text', () => {
    render(
      <ModeChip focused>
        <ModeChip.Segment kind="identity" label="Generate video" tag="Beta" onClick={() => {}}>
          Generate video
        </ModeChip.Segment>
      </ModeChip>,
    )

    // The accessible name stays the label; the tag is visible copy beside it.
    const segment = screen.getByRole('button', { name: 'Generate video' })
    expect(within(segment).getByText('Beta')).toBeInstanceOf(HTMLSpanElement)
  })

  it('keeps both the full label and the short label inside the text node', () => {
    render(
      <ModeChip>
        <ModeChip.Segment kind="identity" label="Open image generation" compact="Image" onClick={() => {}}>
          Generate image
        </ModeChip.Segment>
      </ModeChip>,
    )

    const text = screen.getByRole('button', { name: 'Open image generation' }).querySelector(`.${css.text}`)
    expect(text?.querySelector(`.${css.textFull}`)?.textContent).toBe('Generate image')
    expect(text?.querySelector(`.${css.textCompact}`)?.textContent).toBe('Image')
  })

  it('keeps an unavailable segment focusable and still reports the click', () => {
    const onClick = vi.fn<MouseEventHandler<HTMLButtonElement>>()
    render(
      <ModeChip>
        <ModeChip.Segment kind="identity" label="This model does not support it" unavailable onClick={onClick}>
          Reverse video
        </ModeChip.Segment>
      </ModeChip>,
    )

    const segment = screen.getByRole('button', { name: 'This model does not support it' })
    expect(segment.getAttribute('aria-disabled')).toBe('true')
    expect(segment.hasAttribute('disabled')).toBe(false)
    fireEvent.click(segment)
    expect(onClick).toHaveBeenCalledOnce()
    expect(onClick.mock.calls[0]?.[0].defaultPrevented).toBe(true)
  })

  it('forwards a ref, data attributes, and pointer events to the button', () => {
    const ref = createRef<HTMLElement>()
    const onPointerEnter = vi.fn()
    const onClick = vi.fn()
    render(
      <ModeChip>
        <ModeChip.Segment
          ref={ref}
          kind="identity"
          label="Reverse video"
          unavailable
          data-anchor="chip"
          onPointerEnter={onPointerEnter}
          onClick={onClick}
        >
          Reverse video
        </ModeChip.Segment>
      </ModeChip>,
    )

    const segment = screen.getByRole('button', { name: 'Reverse video' })
    expect(ref.current).toBe(segment)
    expect(segment.getAttribute('data-anchor')).toBe('chip')
    fireEvent.pointerEnter(segment)
    expect(onPointerEnter).toHaveBeenCalledOnce()
    fireEvent.click(segment)
    expect(onClick).toHaveBeenCalledOnce()
  })

  it('renders a one-value parameter as a static label', () => {
    render(
      <ModeChip focused>
        <ModeChip.Segment kind="param" label="Quality" labelOnly>Standard</ModeChip.Segment>
      </ModeChip>,
    )

    expect(screen.queryByRole('button', { name: 'Quality' })).toBeNull()
    expect(screen.getByRole('group', { name: 'Quality' }).textContent).toContain('Standard')
    expect(screen.queryByRole('menuitem')).toBeNull()
  })

  it('marks a segment as a menu trigger once it carries an expanded state', () => {
    render(
      <ModeChip focused>
        <ModeChip.Segment kind="param" label="Aspect ratio" icon={<i />} expanded onClick={() => {}}>
          1:1
        </ModeChip.Segment>
      </ModeChip>,
    )

    const segment = screen.getByRole('button', { name: 'Aspect ratio' })
    expect(segment.getAttribute('aria-haspopup')).toBe('menu')
    expect(segment.getAttribute('aria-expanded')).toBe('true')
  })

  it('disables a segment with no action and one told to be disabled', () => {
    render(
      <ModeChip focused>
        <ModeChip.Segment kind="identity" label="Product set">Product set</ModeChip.Segment>
        <ModeChip.Segment kind="target" label="Pick a code" expanded={false} disabled onClick={() => {}}>
          Pick a code
        </ModeChip.Segment>
      </ModeChip>,
    )

    expect(screen.getByRole('button', { name: 'Product set' }).hasAttribute('disabled')).toBe(true)
    expect(screen.getByRole('button', { name: 'Pick a code' }).hasAttribute('disabled')).toBe(true)
  })

  it('switches tools from the back control, and closes its menu on Escape', () => {
    const onSelect = vi.fn()
    render(
      <ModeChip focused>
        <ModeChip.Back
          label="Switch tool"
          items={[{ id: 'image2', label: 'Generate image' }, { id: 'product', label: 'Product set' }]}
          selectedId="image2"
          onSelect={onSelect}
        />
      </ModeChip>,
    )

    const back = screen.getByRole('button', { name: 'Switch tool' })
    fireEvent.click(back)
    expect(back.getAttribute('aria-expanded')).toBe('true')
    fireEvent.click(screen.getByRole('menuitem', { name: 'Product set' }))
    expect(onSelect).toHaveBeenCalledWith('product')
    expect(back.getAttribute('aria-expanded')).toBe('false')

    fireEvent.click(back)
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(back.getAttribute('aria-expanded')).toBe('false')
  })

  it('releases the mode from the exit control', () => {
    const onClick = vi.fn()
    render(
      <ModeChip focused>
        <ModeChip.Exit label="Exit generate-image mode" onClick={onClick} />
      </ModeChip>,
    )

    fireEvent.click(screen.getByRole('button', { name: 'Exit generate-image mode' }))
    expect(onClick).toHaveBeenCalledOnce()
  })
})
