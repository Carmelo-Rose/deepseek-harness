// @vitest-environment jsdom
import { fireEvent, render, screen } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import type { ProductImagePrompt } from '../src/client/ProductImagePrompt.tsx'
import { ProductImagePrompt as Prompt } from '../src/client/ProductImagePrompt.tsx'

type PromptProps = Parameters<typeof ProductImagePrompt>[0]

function renderPrompt(canAcceptDrop: boolean, onAddFiles: (files: readonly File[]) => void) {
  const props = {
    canAcceptDrop,
    onAddFiles,
    attachments: [],
    canSubmit: false,
    onRemoveAttachment: () => undefined,
    uploads: {},
    onRetryFile: () => undefined,
    uploadFailureText: () => '',
    t: (key: string) => key === 'upload.product' ? '上传商品图' : key,
  } as PromptProps
  return render(<Prompt {...props} />)
}

it('adds the picked product image', () => {
  const onAddFiles = vi.fn()
  const view = renderPrompt(true, onAddFiles)
  const file = new File([Uint8Array.of(1)], 'product.png', { type: 'image/png' })
  fireEvent.click(screen.getByRole('button', { name: '上传商品图' }))
  const input = view.container.querySelector('input[type="file"]')
  if (input === null) throw new Error('missing file input')
  fireEvent.change(input, { target: { files: [file] } })
  expect(onAddFiles).toHaveBeenCalledWith([file])
  fireEvent.change(input, { target: { files: [] } })
  expect(onAddFiles).toHaveBeenCalledTimes(1)
  view.unmount()
})

it('disables the upload control when the composer cannot accept a file', () => {
  renderPrompt(false, vi.fn())
  expect(screen.getByRole('button', { name: '上传商品图' }).hasAttribute('disabled')).toBe(true)
})
