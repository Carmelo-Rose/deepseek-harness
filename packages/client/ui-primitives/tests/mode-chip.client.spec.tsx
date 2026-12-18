// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ModeChip } from '@deepseek-ai/dsh-client-ui-primitives/client'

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
