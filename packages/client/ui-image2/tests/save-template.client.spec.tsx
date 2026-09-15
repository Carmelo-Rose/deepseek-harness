// @vitest-environment jsdom
/** Naming one prompt and keeping it as an inspiration template. */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { ImageAttachmentRef } from '@deepseek-ai/dsh-attachment'
import { makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import {
  image2SuggestedTitle, SaveTemplateDialog,
} from '../src/client/SaveTemplateDialog.tsx'
import { createImage2SavedTemplatesStore } from '../src/client/saved-templates.ts'
import { zh } from '../src/client/locales.ts'

const t = makeTranslate(zh)

afterEach(cleanup)

const thumbnail: ImageAttachmentRef = {
  attachmentId: 'sha256:a' as ImageAttachmentRef['attachmentId'],
  mediaType: 'image/png',
  bytes: 3,
  width: 64,
  height: 64,
}

describe('image2SuggestedTitle', () => {
  it('takes the first non-empty line, cut to the stored maximum', () => {
    expect(image2SuggestedTitle('\n\n  夜间直闪  \n更多描述')).toBe('夜间直闪')
    expect(image2SuggestedTitle('x'.repeat(60))).toHaveLength(40)
    expect(image2SuggestedTitle('   ')).toBe('')
  })
})

describe('SaveTemplateDialog', () => {
  it('suggests a title, shows the picture, and saves on Enter', async () => {
    const loadImage = vi.fn(async () => 'blob:preview')
    const onSave = vi.fn(async () => undefined)
    const onClose = vi.fn()
    render(
      <SaveTemplateDialog
        open
        draft={{ prompt: '夜间直闪\n第二行', thumbnail }}
        loadImage={loadImage}
        onSave={onSave}
        onClose={onClose}
        t={t}
      />,
    )
    const name = screen.getByLabelText('模板名称') as HTMLInputElement
    expect(name.value).toBe('夜间直闪')
    await waitFor(() => { expect(loadImage).toHaveBeenCalledWith(thumbnail, 'display') })
    fireEvent.keyDown(name, { key: 'Enter' })
    await waitFor(() => { expect(onSave).toHaveBeenCalledWith('夜间直闪') })
    await waitFor(() => { expect(onClose).toHaveBeenCalled() })
  })

  it('refuses to save a blank name and keeps the reason a rejected save gave', async () => {
    const onSave = vi.fn(async () => { throw new Error('template title') })
    render(
      <SaveTemplateDialog
        open
        draft={{ prompt: '提示词' }}
        loadImage={vi.fn(async () => 'blob:x')}
        onSave={onSave}
        onClose={vi.fn()}
        t={t}
      />,
    )
    const name = screen.getByLabelText('模板名称')
    fireEvent.change(name, { target: { value: '  ' } })
    expect(screen.getByRole('button', { name: '保存' }).hasAttribute('disabled')).toBe(true)
    fireEvent.keyDown(name, { key: 'Enter' })
    expect(onSave).not.toHaveBeenCalled()
    fireEvent.change(name, { target: { value: '模板' } })
    fireEvent.click(screen.getByRole('button', { name: '保存' }))
    await waitFor(() => { expect(screen.getByRole('alert').textContent).toBe('template title') })
    // The dialog stays open on a refusal, carrying the name the reader typed.
    expect(screen.getByLabelText<HTMLInputElement>('模板名称').value).toBe('模板')
  })

  it('keeps the card savable when its picture cannot be read', async () => {
    const loadImage = vi.fn(async () => { throw new Error('gone') })
    const onSave = vi.fn(async () => undefined)
    render(
      <SaveTemplateDialog
        open
        draft={{ prompt: '提示词', thumbnail }}
        loadImage={loadImage}
        onSave={onSave}
        onClose={vi.fn()}
        t={t}
      />,
    )
    await waitFor(() => { expect(loadImage).toHaveBeenCalled() })
    fireEvent.click(screen.getByRole('button', { name: '保存' }))
    await waitFor(() => { expect(onSave).toHaveBeenCalledWith('提示词') })
  })

  it('cancels without saving, and renders nothing while closed', () => {
    const onClose = vi.fn()
    const { container, rerender } = render(
      <SaveTemplateDialog
        open
        draft={{ prompt: '提示词' }}
        loadImage={vi.fn(async () => 'blob:x')}
        onSave={vi.fn(async () => undefined)}
        onClose={onClose}
        t={t}
      />,
    )
    fireEvent.click(screen.getByRole('button', { name: '取消' }))
    expect(onClose).toHaveBeenCalled()
    rerender(
      <SaveTemplateDialog
        open={false}
        draft={null}
        loadImage={vi.fn(async () => 'blob:x')}
        onSave={vi.fn(async () => undefined)}
        onClose={onClose}
        t={t}
      />,
    )
    expect(container.querySelector('input')).toBeNull()
  })

  it('leaves a preview that resolves after the dialog closed unset', async () => {
    let settlePreview: ((url: string) => void) | undefined
    const pending = new Promise<string>((resolve) => { settlePreview = resolve })
    const loadImage = vi.fn(() => pending)
    const { rerender } = render(
      <SaveTemplateDialog
        open
        draft={{ prompt: '提示词', thumbnail }}
        loadImage={loadImage}
        onSave={vi.fn(async () => undefined)}
        onClose={vi.fn()}
        t={t}
      />,
    )
    await waitFor(() => { expect(loadImage).toHaveBeenCalled() })
    // Closed before the loader answered: the cleanup flips `live`, so the
    // resolved URL must not reach state.
    rerender(
      <SaveTemplateDialog
        open={false}
        draft={{ prompt: '提示词', thumbnail }}
        loadImage={loadImage}
        onSave={vi.fn(async () => undefined)}
        onClose={vi.fn()}
        t={t}
      />,
    )
    settlePreview?.('blob:late')
    await waitFor(() => { expect(loadImage).toHaveBeenCalledTimes(1) })
  })

  it('reports a rejected save that carried no Error as its own text', async () => {
    const onSave = vi.fn(async () => { throw 'plain reason' })
    render(
      <SaveTemplateDialog
        open
        draft={{ prompt: '提示词' }}
        loadImage={vi.fn(async () => 'blob:x')}
        onSave={onSave}
        onClose={vi.fn()}
        t={t}
      />,
    )
    fireEvent.click(screen.getByRole('button', { name: '保存' }))
    await waitFor(() => { expect(screen.getByRole('alert').textContent).toBe('plain reason') })
  })

  it('only treats Enter as a submit key', async () => {
    const onSave = vi.fn(async () => undefined)
    render(
      <SaveTemplateDialog
        open
        draft={{ prompt: '提示词' }}
        loadImage={vi.fn(async () => 'blob:x')}
        onSave={onSave}
        onClose={vi.fn()}
        t={t}
      />,
    )
    fireEvent.keyDown(screen.getByLabelText('模板名称'), { key: 'Escape' })
    expect(onSave).not.toHaveBeenCalled()
  })
})

describe('createImage2SavedTemplatesStore', () => {
  it('starts unloaded and takes the Host list whole', () => {
    const store = createImage2SavedTemplatesStore().create()
    expect(store.getSnapshot()).toEqual({ items: [], order: [], loaded: false })
    store.actions.load({ items: [], order: ['tpl-ecommerce'] })
    expect(store.getSnapshot()).toEqual({ items: [], order: ['tpl-ecommerce'], loaded: true })
  })
})
