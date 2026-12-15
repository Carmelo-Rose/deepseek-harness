// @vitest-environment jsdom
/**
 * The inspiration-template track and its manage dialog: applying a card,
 * arranging the track by drag and by keyboard, and renaming or retiring the
 * templates the reader saved.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { ImageAttachmentRef } from '@deepseek-ai/dsh-attachment'
import { makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import type { Image2SavedTemplate, Image2SavedTemplateId } from '@deepseek-ai/dsh-image2-mode/types'
import {
  Image2TemplatesDialog, Image2TemplateTrack, type Image2TemplateVerbs,
} from '../src/client/Image2Templates.tsx'
import { image2TemplateCards } from '../src/client/template-cards.ts'
import { zh } from '../src/client/locales.ts'

const t = makeTranslate(zh)

afterEach(cleanup)

const mine: Image2SavedTemplate = {
  id: 's1' as Image2SavedTemplateId,
  createdAt: 1,
  title: '我的模板',
  prompt: '我的提示词',
}

const cards = image2TemplateCards({ saved: [mine], order: [], t })

const withPicture = image2TemplateCards({
  saved: [{
    ...mine,
    thumbnail: {
      attachmentId: 'sha256:tpl' as ImageAttachmentRef['attachmentId'],
      mediaType: 'image/png',
      bytes: 3,
      width: 64,
      height: 64,
    },
  }],
  order: ['s1'],
  t,
})

function verbsOf(over: Partial<Image2TemplateVerbs> = {}): Image2TemplateVerbs {
  return {
    renameTemplate: vi.fn(async () => undefined),
    deleteTemplate: vi.fn(async () => undefined),
    setTemplateOrder: vi.fn(async () => undefined),
    loadImage: vi.fn(async () => 'blob:card'),
    ...over,
  }
}

/** One HTML5 drag, as the browser delivers it: start on a card, drop on another. */
function drag(from: HTMLElement, onto: HTMLElement): void {
  const dataTransfer = { effectAllowed: '', dropEffect: '', setData: vi.fn(), getData: () => '' }
  fireEvent.dragStart(from, { dataTransfer })
  fireEvent.dragOver(onto, { dataTransfer })
  fireEvent.drop(onto, { dataTransfer })
  fireEvent.dragEnd(from, { dataTransfer })
}

describe('Image2TemplateTrack', () => {
  it('applies the card that was clicked', () => {
    const onApply = vi.fn()
    render(
      <Image2TemplateTrack
        cards={cards}
        activeId="tpl-ecommerce"
        onApply={onApply}
        onReorder={vi.fn()}
        loadImage={verbsOf().loadImage}
        label="生成模板"
        t={t}
      />,
    )
    expect(screen.getByRole('button', { name: '电商详情页' }).getAttribute('data-active')).toBe('true')
    expect(screen.getByRole('button', { name: '爆款主图裂变' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '我的模板' }))
    expect(onApply).toHaveBeenCalledWith(expect.objectContaining({ id: 's1', kind: 'saved' }))
  })

  it('exposes end-fade arrow controls and scrolls the track when overflow exists', async () => {
    const onApply = vi.fn()
    render(
      <Image2TemplateTrack
        cards={cards}
        activeId={null}
        onApply={onApply}
        onReorder={vi.fn()}
        loadImage={verbsOf().loadImage}
        label="生成模板"
        t={t}
      />,
    )
    const track = screen.getByRole('group', { name: '生成模板' }) as HTMLDivElement
    const prev = screen.getByRole('button', { name: '向左查看更多模板' })
    const next = screen.getByRole('button', { name: '向右查看更多模板' })
    expect(prev).toBeTruthy()
    expect(next).toBeTruthy()
    // jsdom has no layout: force an overflow reading the arrow path still drives.
    Object.defineProperty(track, 'clientWidth', { configurable: true, value: 200 })
    Object.defineProperty(track, 'scrollWidth', { configurable: true, value: 800 })
    Object.defineProperty(track, 'scrollLeft', { configurable: true, writable: true, value: 0 })
    const scrollBy = vi.fn()
    track.scrollBy = scrollBy as typeof track.scrollBy
    fireEvent.scroll(track)
    await waitFor(() => { expect(track.parentElement?.getAttribute('data-can-next')).toBe('true') })
    fireEvent.click(next)
    expect(scrollBy).toHaveBeenCalledWith({ left: 176, behavior: 'smooth' })
    track.scrollLeft = 400
    fireEvent.scroll(track)
    await waitFor(() => { expect(track.parentElement?.getAttribute('data-can-prev')).toBe('true') })
    fireEvent.click(prev)
    expect(scrollBy).toHaveBeenCalledWith({ left: -176, behavior: 'smooth' })
  })

  it('keeps the previous arrow and left fade off at the padding/snap resting inset', async () => {
    render(
      <Image2TemplateTrack
        cards={cards}
        activeId={null}
        onApply={vi.fn()}
        onReorder={vi.fn()}
        loadImage={verbsOf().loadImage}
        label="生成模板"
        t={t}
      />,
    )
    const track = screen.getByRole('group', { name: '生成模板' }) as HTMLDivElement
    const prev = screen.getByRole('button', { name: '向左查看更多模板' })
    Object.defineProperty(track, 'clientWidth', { configurable: true, value: 200 })
    Object.defineProperty(track, 'scrollWidth', { configurable: true, value: 800 })
    // First paint with 2px inline padding + snap-start can settle here.
    Object.defineProperty(track, 'scrollLeft', { configurable: true, writable: true, value: 2 })
    fireEvent.scroll(track)
    await waitFor(() => {
      expect(track.parentElement?.getAttribute('data-can-prev')).toBeNull()
      expect(track.parentElement?.getAttribute('data-can-next')).toBe('true')
    })
    expect((prev as HTMLButtonElement).disabled).toBe(true)
  })

  it('applies the card from Enter or Space, and ignores a click left over from a drag', () => {
    const onApply = vi.fn()
    render(
      <Image2TemplateTrack
        cards={cards}
        activeId={null}
        onApply={onApply}
        onReorder={vi.fn()}
        loadImage={verbsOf().loadImage}
        label="生成模板"
        t={t}
      />,
    )
    const mine = screen.getByRole('button', { name: '我的模板' })
    fireEvent.keyDown(mine, { key: 'Enter' })
    fireEvent.keyDown(mine, { key: ' ' })
    fireEvent.keyDown(mine, { key: 'a' })
    expect(onApply).toHaveBeenCalledTimes(2)
    onApply.mockClear()
    drag(mine, screen.getByRole('button', { name: '电商详情页' }))
    fireEvent.click(screen.getByRole('button', { name: '电商详情页' }))
    expect(onApply).not.toHaveBeenCalled()
  })

  it('applies a later click once the drag leftover has cleared', async () => {
    const onApply = vi.fn()
    render(
      <Image2TemplateTrack
        cards={cards}
        activeId={null}
        onApply={onApply}
        onReorder={vi.fn()}
        loadImage={verbsOf().loadImage}
        label="生成模板"
        t={t}
      />,
    )
    drag(screen.getByRole('button', { name: '我的模板' }), screen.getByRole('button', { name: '电商详情页' }))
    await new Promise<void>((resolve) => { window.setTimeout(resolve, 0) })
    fireEvent.click(screen.getByRole('button', { name: '我的模板' }))
    expect(onApply).toHaveBeenCalledWith(expect.objectContaining({ id: 's1' }))
  })

  it('submits the whole arrangement when one card is dragged onto another', () => {
    const onReorder = vi.fn()
    render(
      <Image2TemplateTrack
        cards={cards}
        activeId={null}
        onApply={vi.fn()}
        onReorder={onReorder}
        loadImage={verbsOf().loadImage}
        label="生成模板"
        t={t}
      />,
    )
    drag(screen.getByRole('button', { name: '我的模板' }), screen.getByRole('button', { name: '电商详情页' }))
    expect(onReorder).toHaveBeenCalledTimes(1)
    expect((onReorder.mock.calls[0] as [readonly string[]])[0].slice(0, 4)).toEqual([
      'tpl-split-layers', 'tpl-transparent', 'tpl-miniso-logo', 's1',
    ])
  })

  it('ignores a drop that no drag of this track started', () => {
    const onReorder = vi.fn()
    render(
      <Image2TemplateTrack
        cards={cards}
        activeId={null}
        onApply={vi.fn()}
        onReorder={onReorder}
        loadImage={verbsOf().loadImage}
        label="生成模板"
        t={t}
      />,
    )
    const dataTransfer = { effectAllowed: '', dropEffect: '', setData: vi.fn(), getData: () => '' }
    const card = screen.getByRole('button', { name: '电商详情页' })
    fireEvent.dragOver(card, { dataTransfer })
    fireEvent.drop(card, { dataTransfer })
    expect(onReorder).not.toHaveBeenCalled()
  })

  it('stores nothing when a card is dropped on itself', () => {
    const onReorder = vi.fn()
    render(
      <Image2TemplateTrack
        cards={cards}
        activeId={null}
        onApply={vi.fn()}
        onReorder={onReorder}
        loadImage={verbsOf().loadImage}
        label="生成模板"
        t={t}
      />,
    )
    const card = screen.getByRole('button', { name: '电商详情页' })
    drag(card, card)
    expect(onReorder).not.toHaveBeenCalled()
  })

  it('moves the last-but-one card to the end', () => {
    const onReorder = vi.fn()
    render(
      <Image2TemplateTrack
        cards={cards}
        activeId={null}
        onApply={vi.fn()}
        onReorder={onReorder}
        loadImage={verbsOf().loadImage}
        label="生成模板"
        t={t}
      />,
    )
    // Nothing follows the card it swaps with, so it lands at the end.
    fireEvent.keyDown(screen.getByRole('button', { name: '围巾标准摆拍' }), { key: 'ArrowRight', altKey: true })
    expect((onReorder.mock.calls[0] as [readonly string[]])[0].at(-1)).toBe('tpl-scarf-fold')
  })

  it('moves a card with Alt and an arrow, and ignores every other key', () => {
    const onReorder = vi.fn()
    render(
      <Image2TemplateTrack
        cards={cards}
        activeId={null}
        onApply={vi.fn()}
        onReorder={onReorder}
        loadImage={verbsOf().loadImage}
        label="生成模板"
        t={t}
      />,
    )
    const ecommerce = screen.getByRole('button', { name: '电商详情页' })
    fireEvent.keyDown(ecommerce, { key: 'ArrowRight', altKey: true })
    expect((onReorder.mock.calls[0] as [readonly string[]])[0].slice(0, 5))
      .toEqual(['tpl-split-layers', 'tpl-transparent', 'tpl-miniso-logo', 'tpl-replace-product', 'tpl-ecommerce'])
    // The first card cannot move further back, and a plain arrow is navigation.
    const lead = screen.getByRole('button', { name: '拆分图层' })
    fireEvent.keyDown(lead, { key: 'ArrowLeft', altKey: true })
    fireEvent.keyDown(lead, { key: 'ArrowRight' })
    expect(onReorder).toHaveBeenCalledTimes(1)
    // The last card cannot move further forward.
    fireEvent.keyDown(screen.getByRole('button', { name: '我的模板' }), { key: 'ArrowDown', altKey: true })
    expect(onReorder).toHaveBeenCalledTimes(1)
    fireEvent.keyDown(screen.getByRole('button', { name: '我的模板' }), { key: 'ArrowUp', altKey: true })
    expect(onReorder).toHaveBeenCalledTimes(2)
  })
})

describe('TemplateCardThumb', () => {
  it('draws a saved card with the picture its prompt made', async () => {
    const loadImage = vi.fn(async () => 'blob:saved')
    render(
      <Image2TemplateTrack
        cards={withPicture}
        activeId={null}
        onApply={vi.fn()}
        onReorder={vi.fn()}
        loadImage={loadImage}
        label="生成模板"
        t={t}
      />,
    )
    await waitFor(() => {
      expect(loadImage).toHaveBeenCalledWith(expect.objectContaining({ attachmentId: 'sha256:tpl' }), 'display')
    })
    await waitFor(() => {
      const drawn = document.querySelectorAll('img')
      expect([...drawn].some(img => img.getAttribute('src') === 'blob:saved')).toBe(true)
    })
  })

  it('still applies a saved card whose picture cannot be read', async () => {
    const loadImage = vi.fn(async () => { throw new Error('gone') })
    const onApply = vi.fn()
    render(
      <Image2TemplateTrack
        cards={withPicture}
        activeId={null}
        onApply={onApply}
        onReorder={vi.fn()}
        loadImage={loadImage}
        label="生成模板"
        t={t}
      />,
    )
    await waitFor(() => { expect(loadImage).toHaveBeenCalled() })
    fireEvent.click(screen.getByRole('button', { name: '我的模板' }))
    expect(onApply).toHaveBeenCalled()
  })
})

describe('Image2TemplatesDialog', () => {
  function show(verbs: Image2TemplateVerbs, onApply = vi.fn(), onChanged = vi.fn()) {
    render(
      <Image2TemplatesDialog
        open
        onClose={vi.fn()}
        cards={cards}
        onApply={onApply}
        verbs={verbs}
        onChanged={onChanged}
        t={t}
      />,
    )
    return { onApply, onChanged }
  }

  it('applies a card and closes', () => {
    const { onApply } = show(verbsOf())
    fireEvent.click(screen.getAllByRole('button', { name: '使用' })[0] as HTMLElement)
    expect(onApply).toHaveBeenCalledWith(expect.objectContaining({ id: 'tpl-split-layers' }))
  })

  it('renames one saved template from the row, by button and by Enter', async () => {
    const renameTemplate = vi.fn(async () => undefined)
    const { onChanged } = show(verbsOf({ renameTemplate }))
    // Only the saved row offers renaming; the built-in ones are code.
    expect(screen.getAllByRole('button', { name: '重命名' })).toHaveLength(1)
    fireEvent.click(screen.getByRole('button', { name: '重命名' }))
    fireEvent.change(screen.getByLabelText('重命名'), { target: { value: '新名字' } })
    fireEvent.click(screen.getByRole('button', { name: '保存名称' }))
    await waitFor(() => { expect(renameTemplate).toHaveBeenCalledWith('s1', '新名字') })
    await waitFor(() => { expect(onChanged).toHaveBeenCalled() })

    fireEvent.click(screen.getByRole('button', { name: '重命名' }))
    fireEvent.change(screen.getByLabelText('重命名'), { target: { value: '回车保存' } })
    fireEvent.keyDown(screen.getByLabelText('重命名'), { key: 'Enter' })
    await waitFor(() => { expect(renameTemplate).toHaveBeenLastCalledWith('s1', '回车保存') })
  })

  it('does not rename to a blank name on Enter', () => {
    const renameTemplate = vi.fn(async () => undefined)
    show(verbsOf({ renameTemplate }))
    fireEvent.click(screen.getByRole('button', { name: '重命名' }))
    fireEvent.change(screen.getByLabelText('重命名'), { target: { value: '   ' } })
    fireEvent.keyDown(screen.getByLabelText('重命名'), { key: 'Enter' })
    fireEvent.keyDown(screen.getByLabelText('重命名'), { key: 'a' })
    expect(renameTemplate).not.toHaveBeenCalled()
  })

  it('asks before retiring a saved template', async () => {
    const deleteTemplate = vi.fn(async () => undefined)
    show(verbsOf({ deleteTemplate }))
    fireEvent.click(screen.getByRole('button', { name: '删除模板' }))
    expect(deleteTemplate).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: '取消' }))
    fireEvent.click(screen.getByRole('button', { name: '删除模板' }))
    fireEvent.click(screen.getByRole('button', { name: '删除' }))
    await waitFor(() => { expect(deleteTemplate).toHaveBeenCalledWith('s1') })
  })

  it('stores the arrangement a drag in the dialog produced', async () => {
    const setTemplateOrder = vi.fn(async (_ids: readonly string[]) => undefined)
    const { onChanged } = show(verbsOf({ setTemplateOrder }))
    const rows = screen.getAllByRole('listitem')
    drag(rows.at(-1) as HTMLElement, rows[0] as HTMLElement)
    await waitFor(() => { expect(setTemplateOrder).toHaveBeenCalledTimes(1) })
    expect(setTemplateOrder.mock.calls[0]?.[0].slice(0, 2))
      .toEqual(['s1', 'tpl-split-layers'])
    await waitFor(() => { expect(onChanged).toHaveBeenCalled() })
  })

  it('does not arrange when the drag starts on a row action', () => {
    const setTemplateOrder = vi.fn(async () => undefined)
    show(verbsOf({ setTemplateOrder }))
    const rows = screen.getAllByRole('listitem')
    drag(screen.getAllByRole('button', { name: '使用' })[0] as HTMLElement, rows[1] as HTMLElement)
    expect(setTemplateOrder).not.toHaveBeenCalled()
  })
})
