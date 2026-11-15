// @vitest-environment jsdom
/**
 * Subject creation panel: three picture sources (upload/drop, the composer rail,
 * this Session's generated images), the optional name with Enter submission,
 * and the refusal to create a subject with no picture.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, createEvent, fireEvent, render, screen, waitFor } from '@testing-library/react'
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

const REF_B: ImageAttachmentRef = {
  attachmentId: 'sha256:b' as ImageAttachmentRef['attachmentId'],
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

let urlCounter = 0

beforeEach(() => {
  urlCounter = 0
  vi.stubGlobal('URL', Object.assign(Object.create(URL), {
    createObjectURL: vi.fn(() => `blob:upload-${String(++urlCounter)}`),
    revokeObjectURL: vi.fn(),
  }))
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe('SubjectPanel', () => {
  it('disables create until an image is picked, then creates from a rail image under the typed name', async () => {
    const { onCreate, onClose } = mount()
    const createButton = screen.getByRole('button', { name: '创建' }) as HTMLButtonElement
    expect(createButton.disabled).toBe(true)
    await waitFor(() => {
      expect(screen.getByRole('button', { name: '一只戴帽子的猫' }).querySelector('img')).toBeTruthy()
    })
    fireEvent.change(screen.getByPlaceholderText(zh['subject.panel.namePlaceholder']), {
      target: { value: '红帽子' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'hat.png' }))
    expect(createButton.disabled).toBe(false)
    fireEvent.click(createButton)
    expect(onCreate).toHaveBeenCalledWith('红帽子', { kind: 'reference', attachment: RAIL })
    expect(onClose).toHaveBeenCalled()
  })

  it('submits on Enter from the name field, guards IME composition, and requires a picked image', () => {
    const { onCreate, onClose } = mount({ history: [] })
    const nameField = screen.getByPlaceholderText(zh['subject.panel.namePlaceholder'])
    fireEvent.keyDown(nameField, { key: 'a' })
    const composing = createEvent.keyDown(nameField, { key: 'Enter' })
    Object.defineProperty(composing, 'isComposing', { value: true })
    fireEvent(nameField, composing)
    expect(screen.queryByRole('alert')).toBeNull()

    fireEvent.keyDown(nameField, { key: 'Enter' })
    expect(onCreate).not.toHaveBeenCalled()
    expect(screen.getByRole('alert').textContent).toBe('请先选择一张图片')

    fireEvent.click(screen.getByRole('button', { name: 'hat.png' }))
    expect(screen.queryByRole('alert')).toBeNull()
    fireEvent.keyDown(nameField, { key: 'Enter' })
    expect(onCreate).toHaveBeenCalledWith('', { kind: 'reference', attachment: RAIL })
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

  it('isolates a failed history thumbnail so sibling tiles still render and the failed tile stays pickable', async () => {
    const { onCreate } = mount({
      history: [
        { ref: REF, prompt: '加载失败的图' },
        { ref: REF_B, prompt: '加载成功的图' },
      ],
      loadImage: async (ref) => {
        if (ref.attachmentId === REF.attachmentId) throw new Error('gone')
        return 'blob:ok'
      },
    })
    const failedTile = screen.getByRole('button', { name: '加载失败的图' })
    const okTile = screen.getByRole('button', { name: '加载成功的图' })
    await waitFor(() => {
      expect(okTile.querySelector('img')?.getAttribute('src')).toBe('blob:ok')
      expect(failedTile.querySelector('svg')).toBeTruthy()
    })
    expect(failedTile.querySelector('img')).toBeNull()
    fireEvent.click(failedTile)
    fireEvent.click(screen.getByRole('button', { name: '创建' }))
    expect(onCreate).toHaveBeenCalledWith('', { kind: 'history', item: { ref: REF, prompt: '加载失败的图' } })
  })

  it('ignores late history thumbnail resolutions after closing', async () => {
    let settleOk: (url: string) => void = () => undefined
    let settleErr: (err: Error) => void = () => undefined
    const { view } = mount({
      history: [
        { ref: REF, prompt: '慢成功' },
        { ref: REF_B, prompt: '慢失败' },
      ],
      loadImage: ref => new Promise<string>((resolve, reject) => {
        if (ref.attachmentId === REF.attachmentId) settleOk = resolve
        else settleErr = reject
      }),
    })
    view.unmount()
    settleOk('blob:late')
    settleErr(new Error('late-fail'))
    await Promise.resolve()
  })

  it('keeps an uploaded file selectable alongside rail images and replaces it on request', () => {
    const { onCreate } = mount({ history: [] })
    const input = document.querySelector('input[type="file"]') as HTMLInputElement
    const click = vi.spyOn(input, 'click')
    fireEvent.click(screen.getByRole('button', { name: '上传图片' }))
    expect(click).toHaveBeenCalledTimes(1)

    const firstFile = new File(['y'], 'shoe.png', { type: 'image/png' })
    fireEvent.change(input, { target: { files: [firstFile] } })
    const uploadedBtn = screen.getByRole('button', { name: 'shoe.png' })
    expect(uploadedBtn.getAttribute('aria-pressed')).toBe('true')
    expect(uploadedBtn.querySelector('img')?.getAttribute('src')).toBe('blob:upload-1')

    // Selecting a rail image keeps the uploaded card visible for re-selection.
    fireEvent.click(screen.getByRole('button', { name: 'hat.png' }))
    expect(uploadedBtn.getAttribute('aria-pressed')).toBe('false')
    fireEvent.click(uploadedBtn)
    expect(uploadedBtn.getAttribute('aria-pressed')).toBe('true')

    fireEvent.click(screen.getByRole('button', { name: '更换图片' }))
    expect(click).toHaveBeenCalledTimes(2)

    const secondFile = new File(['z'], 'coat.webp', { type: 'image/webp' })
    fireEvent.change(input, { target: { files: [secondFile] } })
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:upload-1')
    fireEvent.click(screen.getByRole('button', { name: '创建' }))
    expect(onCreate).toHaveBeenCalledWith('', { kind: 'upload', file: secondFile })
  })

  it('accepts dropped images and ignores cancelled dialogs or unsupported file types', () => {
    const { onCreate } = mount({ references: [], history: [] })
    const input = document.querySelector('input[type="file"]') as HTMLInputElement
    fireEvent.change(input, { target: { files: [] } })
    expect((screen.getByRole('button', { name: '创建' }) as HTMLButtonElement).disabled).toBe(true)

    const dropzone = screen.getByRole('button', { name: '上传图片' })
    const innerSpan = dropzone.querySelector('span')!
    fireEvent.dragOver(dropzone)
    expect(dropzone.hasAttribute('data-dragging')).toBe(true)
    const childLeave = createEvent.dragLeave(dropzone)
    Object.defineProperty(childLeave, 'relatedTarget', { value: innerSpan })
    fireEvent(dropzone, childLeave)
    expect(dropzone.hasAttribute('data-dragging')).toBe(true)
    fireEvent.dragLeave(dropzone)
    expect(dropzone.hasAttribute('data-dragging')).toBe(false)

    const textFile = new File(['hello'], 'notes.txt', { type: 'text/plain' })
    fireEvent.drop(dropzone, { dataTransfer: { files: [textFile] } })
    expect((screen.getByRole('button', { name: '创建' }) as HTMLButtonElement).disabled).toBe(true)

    const imageFile = new File(['img'], 'bag.jpeg', { type: 'image/jpeg' })
    fireEvent.dragOver(dropzone)
    fireEvent.drop(dropzone, { dataTransfer: { files: [imageFile] } })
    expect(screen.getByRole('button', { name: 'bag.jpeg' }).getAttribute('aria-pressed')).toBe('true')
    fireEvent.click(screen.getByRole('button', { name: '创建' }))
    expect(onCreate).toHaveBeenCalledWith('', { kind: 'upload', file: imageFile })
  })

  it('hides empty reference and history sections, cancels cleanly, and resets state when closed', () => {
    const { view, onCreate, onClose } = mount({ references: [], history: [] })
    expect(screen.queryByText('当前参考图')).toBeNull()
    expect(screen.queryByText('本会话生成的图片')).toBeNull()
    expect(screen.getByText('支持 PNG、JPG、WebP、GIF')).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: '取消' }))
    expect(onClose).toHaveBeenCalledTimes(1)
    expect(onCreate).not.toHaveBeenCalled()

    view.rerender(<SubjectPanel {...{
      open: false,
      references: [],
      history: [],
      loadImage: async () => 'blob:x',
      onCreate,
      onClose,
      t,
    }} />)
    expect(screen.queryByRole('button', { name: '创建' })).toBeNull()
  })
})
