// @vitest-environment jsdom
/**
 * Subject creation panel: three picture sources (upload, the composer rail,
 * this Session's generated images), the optional name, and the refusal to
 * create a subject with no picture.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { ImageAttachmentRef } from '@deepseek-ai/dsh-attachment'
import { makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import type { ComposerImageAttachment, DraftAttachmentId } from '@deepseek-ai/dsh-client-ui-conversation/client'
import { zh } from '../src/client/locales.ts'
import { SubjectPanel, type SubjectPanelProps } from '../src/client/SubjectPanel.tsx'

const t = makeTranslate(zh)

const REF: ImageAttachmentRef = {
  attachmentId: 'sha256:a' as ImageAttachmentRef['attachmentId'],
  mediaType: 'image/png',
  bytes: 3,
  width: 8,
  height: 8,
}

const RAIL: ComposerImageAttachment = {
  kind: 'image',
  id: 'd1' as DraftAttachmentId,
  file: new File(['x'], 'hat.png', { type: 'image/png' }),
  previewUrl: 'blob:d1',
}

function mount(over: Partial<SubjectPanelProps> = {}) {
  const onCreate = vi.fn()
  const onClose = vi.fn()
  const view = render(<SubjectPanel {...{
    open: true,
    references: [RAIL],
    history: [{ ref: REF, prompt: '一只戴帽子的猫' }],
    loadImage: async () => 'blob:history',
    onCreate,
    onClose,
    t,
    ...over,
  }} />)
  return { view, onCreate, onClose }
}

beforeEach(() => {
  vi.stubGlobal('URL', Object.assign(Object.create(URL), {
    createObjectURL: vi.fn(() => 'blob:upload'),
    revokeObjectURL: vi.fn(),
  }))
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe('SubjectPanel', () => {
  it('creates a subject from a rail image under the typed name', async () => {
    const { onCreate, onClose } = mount()
    await waitFor(() => { expect(screen.getByAltText('')).toBeTruthy() })
    fireEvent.change(screen.getByPlaceholderText(zh['subject.panel.namePlaceholder']), {
      target: { value: '红帽子' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'hat.png' }))
    fireEvent.click(screen.getByRole('button', { name: '创建' }))
    expect(onCreate).toHaveBeenCalledWith('红帽子', { kind: 'reference', attachment: RAIL })
    expect(onClose).toHaveBeenCalled()
  })

  it('creates a subject from an image this Session generated', async () => {
    const { onCreate } = mount()
    await waitFor(() => {
      expect(screen.getByRole('button', { name: '一只戴帽子的猫' }).querySelector('img')?.getAttribute('src'))
        .toBe('blob:history')
    })
    fireEvent.click(screen.getByRole('button', { name: '一只戴帽子的猫' }))
    fireEvent.click(screen.getByRole('button', { name: '创建' }))
    expect(onCreate).toHaveBeenCalledWith('', { kind: 'history', item: { ref: REF, prompt: '一只戴帽子的猫' } })
  })

  it('keeps a history tile pickable when its thumbnail cannot load', async () => {
    const { onCreate } = mount({ loadImage: async () => { throw new Error('gone') } })
    const tile = screen.getByRole('button', { name: '一只戴帽子的猫' })
    await waitFor(() => { expect(tile.querySelector('img')).toBeNull() })
    fireEvent.click(tile)
    fireEvent.click(screen.getByRole('button', { name: '创建' }))
    expect(onCreate).toHaveBeenCalled()
  })

  it('adopts an uploaded file and shows its preview', () => {
    const { onCreate } = mount()
    const input = document.querySelector('input[type="file"]') as HTMLInputElement
    const file = new File(['y'], 'shoe.png', { type: 'image/png' })
    fireEvent.change(input, { target: { files: [file] } })
    expect(screen.getByRole('button', { name: 'shoe.png' }).querySelector('img')?.getAttribute('src'))
      .toBe('blob:upload')
    fireEvent.click(screen.getByRole('button', { name: '创建' }))
    expect(onCreate).toHaveBeenCalledWith('', { kind: 'upload', file })
  })

  it('ignores a cancelled file dialog', () => {
    const { onCreate } = mount()
    const input = document.querySelector('input[type="file"]') as HTMLInputElement
    fireEvent.change(input, { target: { files: [] } })
    fireEvent.click(screen.getByRole('button', { name: '创建' }))
    expect(onCreate).not.toHaveBeenCalled()
    expect(screen.getByRole('alert').textContent).toBe('请先选择一张图片')
  })

  it('opens the file dialog from the upload tile', () => {
    mount()
    const input = document.querySelector('input[type="file"]') as HTMLInputElement
    const click = vi.spyOn(input, 'click')
    fireEvent.click(screen.getByRole('button', { name: '+' }))
    expect(click).toHaveBeenCalled()
  })

  it('names the empty sections when there is nothing to pick, and resets when closed', () => {
    const { view } = mount({ references: [], history: [] })
    expect(screen.getAllByText('暂无可选图片')).toHaveLength(2)
    view.rerender(<SubjectPanel {...{
      open: false,
      references: [],
      history: [],
      loadImage: async () => 'blob:x',
      onCreate: vi.fn(),
      onClose: vi.fn(),
      t,
    }} />)
    expect(screen.queryByRole('button', { name: '创建' })).toBeNull()
  })
})
