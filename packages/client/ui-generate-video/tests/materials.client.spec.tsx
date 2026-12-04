// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { bindSnapshotSelector, makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import type { ComposerAttachment, DraftAttachmentId, PickedAttachments } from '@deepseek-ai/dsh-client-ui-conversation/client'
import { VideoMaterials } from '../src/client/VideoMaterials.tsx'
import { createVideoStore } from '../src/client/settings.ts'
import { zh } from '../src/client/locales.ts'

afterEach(cleanup)
const t = makeTranslate(zh)
const id = (value: string): DraftAttachmentId => value as DraftAttachmentId

function image(value: string): ComposerAttachment {
  return { kind: 'image', id: id(value), file: new File([Uint8Array.of(1)], `${value}.png`, { type: 'image/png' }), previewUrl: `blob:${value}` }
}

function row(attachments: readonly ComposerAttachment[], pick?: (onPicked?: (picked: PickedAttachments) => void) => void) {
  const store = createVideoStore().create()
  const remove = vi.fn()
  const renderRow = (next: readonly ComposerAttachment[]) => (
    <VideoMaterials useStore={bindSnapshotSelector(store)} actions={store.actions} t={t}
      attachments={next} onRemoveAttachment={remove} {...(pick === undefined ? {} : { pickAttachments: pick })} />)
  const view = render(renderRow(attachments))
  return { store, remove, view, rerender: (next: readonly ComposerAttachment[]): void => { view.rerender(renderRow(next)) } }
}

describe('video material row', () => {
  it('collapses when the mode has no materials and keeps one horizontal row', () => {
    const empty = row([])
    expect(empty.view.container.querySelector('[class*="materialRow"]')).toBeNull()
    empty.view.unmount()
    const filled = row([image('a'), image('b')])
    act(() => {
      filled.store.actions.addReference(id('a'))
      filled.store.actions.addReference(id('b'))
      filled.store.actions.removeReference(id('a'))
      filled.store.actions.addReference(id('c'))
    })
    const labels = screen.getAllByRole('group', { name: zh['materials.row'] })[0]?.textContent
    expect(labels).toContain('参考 2')
    expect(labels).not.toContain('参考 1')
    expect(filled.view.container.querySelector('[class*="materialRow"]')?.className).not.toContain('grid')
  })

  it('assigns first and last frames by role and leaves a gap unfilled', () => {
    const h = row([image('first'), image('last'), image('spare')])
    act(() => { h.store.actions.setInputMode('frames') })
    fireEvent.click(screen.getAllByRole('button', { name: zh['materials.assignFirst'] })[0]!)
    fireEvent.click(screen.getAllByRole('button', { name: zh['materials.assignLast'] })[1]!)
    expect(h.store.getSnapshot()).toMatchObject({ frameFirstId: id('first'), frameLastId: id('spare') })
    expect(screen.getByRole('img', { name: zh['materials.first'] })).toBeTruthy()
    expect(screen.getByRole('img', { name: zh['materials.last'] })).toBeTruthy()
    expect(screen.getByRole('img', { name: zh['materials.unassigned'] })).toBeTruthy()
  })

  it('moves focus to a remaining remove control, or requests the add control when the row collapses', () => {
    const h = row([image('a'), image('b')])
    act(() => {
      h.store.actions.addReference(id('a'))
      h.store.actions.addReference(id('b'))
    })
    fireEvent.click(screen.getByRole('button', { name: t('materials.remove', { label: '参考 1' }) }))
    expect(h.remove).toHaveBeenCalledWith(id('a'))
    expect(document.activeElement).toBe(screen.getByRole('button', { name: t('materials.remove', { label: '参考 2' }) }))
    expect(h.store.getSnapshot().referenceItems).toEqual([{ attachmentId: id('b'), n: 2 }])
    act(() => { h.rerender([image('b')]) })
    fireEvent.click(screen.getByRole('button', { name: t('materials.remove', { label: '参考 2' }) }))
    expect(h.store.getSnapshot().focusAdd).toBe(1)
    expect(h.store.getSnapshot().referenceItems).toEqual([])
  })

  it('keeps the other mode when one mode removes its own image', () => {
    const h = row([image('shared'), image('frame')])
    act(() => {
      h.store.actions.addReference(id('shared'))
      h.store.actions.setFrame('last', id('frame'))
      h.store.actions.setInputMode('frames')
    })
    fireEvent.click(screen.getByRole('button', { name: t('materials.remove', { label: zh['materials.last'] }) }))
    expect(h.remove).toHaveBeenCalledWith(id('frame'))
    expect(h.store.getSnapshot().referenceItems).toEqual([{ attachmentId: id('shared'), n: 1 }])
    expect(h.store.getSnapshot().frameLastId).toBeNull()
  })
})
