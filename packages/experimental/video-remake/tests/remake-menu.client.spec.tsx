// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import type { ComponentProps } from 'react'
import { afterEach, expect, it, vi } from 'vitest'
import { allowAllAccess, bindSnapshotSelector, contextMenuHook, responsiveHooks, themeHooks, makeTranslate, sessionSnapshot } from '@deepseek-ai/dsh-client-test-runtime'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { ComposerAttachment, DraftAttachmentId, InputState } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { StandardPropsOf } from '@deepseek-ai/dsh-client-ui-slots/client'
import { SessionId } from '@deepseek-ai/dsh-session/types'
import { RemakeAttachments, RemakeEntry, VideoRemakeMenu } from '../src/client/RemakeEntry.tsx'
import type { RemakeDraft } from '../src/client/draft.ts'
import { zh } from '../src/client/locales.ts'

afterEach(cleanup)
const t = makeTranslate(zh)
const sid = SessionId('video-remake-menu')
const unused = (): never => { throw new Error('unused framework seat') }
const plain: InputState = { draft: '', attachmentIds: [], draftRev: 0, phase: 'plain', occurrences: [], queue: [] }
const standard: StandardPropsOf<'conversation.input.left'> = {
  sessionId: sid, useSession: bindSnapshotSelector(createSnapshotStore(sessionSnapshot(sid))),
  ...responsiveHooks(), ...themeHooks(), useContextMenu: contextMenuHook(),
  useProjection: () => undefined, useConversation: unused, useInput: bindSnapshotSelector(createSnapshotStore(plain)),
  inputActions: {
    captureInsertion: () => ({ start: 0, end: 0, draftRev: 0 }), insertText: () => false, insertQuote: () => false,
    setDraft: vi.fn(), persistDraft: vi.fn(), addAttachments: () => true,
    removeAttachment: vi.fn(), pruneAttachments: vi.fn(), submit: vi.fn(),
  },
  useChat: unused, useSessions: unused, useSessionStatus: unused, useSessionRetainInfo: unused,
  usePanelInfo: unused, useTrajectory: unused, useWorkspaces: unused, useResource: unused, ...allowAllAccess,
}
const fileId = 'clip' as DraftAttachmentId
const productId = 'product' as DraftAttachmentId
const extraProductId = 'product-2' as DraftAttachmentId
const personId = 'person' as DraftAttachmentId
const looseId = 'loose' as DraftAttachmentId

function file(name: string): File {
  return new File(['x'], name, { type: name.endsWith('.mp4') ? 'video/mp4' : 'image/png' })
}

function named(label: string): { name: (accessibleName: string) => boolean } {
  return { name: accessibleName => accessibleName === label }
}

function transfer(files: readonly File[]): DataTransfer {
  return Object.assign({} as DataTransfer, { files })
}

function drop(target: EventTarget, dataTransfer: DataTransfer | null, prevented = false): void {
  const event = new Event('drop', { bubbles: true, cancelable: true })
  Object.defineProperty(event, 'dataTransfer', { value: dataTransfer })
  if (prevented) event.preventDefault()
  target.dispatchEvent(event)
}

function draftStore(initial: RemakeDraft) {
  return createSnapshotStore(initial)
}

it('switches directly between generation and video remake from the identity menu', () => {
  const onClose = vi.fn()
  const onReturn = vi.fn()
  const openRemake = vi.fn(() => true)
  const view = render(<VideoRemakeMenu {...standard} label={zh.generation} expanded onToggle={() => {}} onClose={onClose}
    onReturn={onReturn} openRemake={openRemake} matched t={t} />)
  const generation = screen.getByRole('menuitem', named(zh.generation))
  const remake = screen.getByRole('menuitem', named(zh.title))
  expect(generation.textContent).toBe(zh.generation)
  expect(remake.textContent).toBe(zh.title)
  fireEvent.click(generation)
  expect(openRemake).not.toHaveBeenCalled()
  expect(onClose).toHaveBeenCalledOnce()
  fireEvent.click(remake)
  expect(openRemake).toHaveBeenCalledWith(onReturn)
  expect(onClose).toHaveBeenCalledTimes(2)
  openRemake.mockReturnValue(false)
  fireEvent.click(remake)
  expect(onClose).toHaveBeenCalledTimes(2)
  view.unmount()
})

it('keeps symmetric mode and variant segments plus direct exit on the active remake chip', () => {
  const draft = draftStore({ active: false, mode: null, materials: [], pendingImages: [] })
  const input = createSnapshotStore(plain)
  const select = vi.fn(() => false)
  const backToGeneration = vi.fn()
  const reopenStudio = vi.fn()
  const exit = vi.fn()
  const setPlaceholder = vi.fn()
  const view = render(<RemakeEntry {...standard} useRemake={bindSnapshotSelector(draft)} useInput={bindSnapshotSelector(input)}
    registerActivation={() => () => {}} pickAttachments={() => {}}
    select={select} backToGeneration={backToGeneration} reopenStudio={reopenStudio} exit={exit} setPlaceholder={setPlaceholder} t={t} />)
  expect(screen.queryByRole('button', { name: zh.title })).toBeNull()
  expect(setPlaceholder).not.toHaveBeenCalled()
  act(() => { draft.set({ active: true, mode: 'product', materials: [], pendingImages: [] }) })
  const modeButton = screen.getByRole('button', { name: zh.title })
  const submodeButton = screen.getByRole('button', { name: zh.product })
  expect(modeButton.textContent).toContain(zh.title)
  expect(submodeButton.textContent).toContain(zh.product)
  expect(setPlaceholder).toHaveBeenCalledWith(zh.notes)
  fireEvent.click(modeButton)
  fireEvent.click(screen.getByRole('menuitem', named(zh.generation)))
  expect(backToGeneration).toHaveBeenCalledOnce()
  fireEvent.click(modeButton)
  fireEvent.click(screen.getByRole('menuitem', named(zh.title)))
  expect(reopenStudio).toHaveBeenCalledOnce()
  expect(backToGeneration).toHaveBeenCalledOnce()
  fireEvent.click(submodeButton)
  act(() => { document.body.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true })) })
  expect(screen.queryByRole('menuitem', named(zh.both))).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: zh.product }))
  fireEvent.click(screen.getByRole('menuitem', named(zh.person)))
  expect(select).toHaveBeenCalledWith('person')
  fireEvent.click(screen.getByRole('menuitem', named(zh.both)))
  expect(select).toHaveBeenCalledWith('both')
  expect(screen.getByRole('menuitem', named(zh.product))).toBeTruthy()
  select.mockReturnValue(true)
  fireEvent.click(screen.getByRole('menuitem', named(zh.product)))
  expect(screen.queryByRole('menuitem', named(zh.product))).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: zh.close }))
  expect(exit).toHaveBeenCalledOnce()
  act(() => {
    draft.set({ active: true, mode: 'both', materials: [], pendingImages: [] })
    input.set({ ...plain, phase: 'submitting' })
  })
  const busyMode = screen.getByRole('button', { name: zh.title })
  const busySubmode = screen.getByRole('button', { name: zh.both })
  expect(busySubmode.textContent).toContain(zh.bothShort)
  expect(busyMode.hasAttribute('disabled')).toBe(true)
  expect(busySubmode.hasAttribute('disabled')).toBe(true)
  view.unmount()
})

it('files materials from the tiles, the composer picker, and drops', () => {
  const source = file('clip.mp4')
  const product = file('shoe.png')
  const second = file('bag.png')
  const person = file('face.png')
  const dragged = file('dragged.mp4')
  const draft = draftStore({ active: true, mode: null, materials: [], pendingImages: [] })
  const input = createSnapshotStore(plain)
  const replace = vi.fn(() => true)
  const addImages = vi.fn()
  const retryImage = vi.fn()
  const assignImage = vi.fn()
  const removePendingImage = vi.fn()
  const moveImage = vi.fn()
  const readFileDrag = vi.fn<(transfer: DataTransfer) => File | undefined>(() => undefined)
  const renderFactorySlot = vi.fn<NonNullable<ComponentProps<typeof RemakeAttachments>['renderFactorySlot']>>(() => <div>rail</div>)
  const attachments: ComposerAttachment[] = [
    { kind: 'file', id: fileId, file: source },
    { kind: 'file', id: productId, file: product },
    { kind: 'file', id: extraProductId, file: second },
    { kind: 'file', id: personId, file: person },
    { kind: 'file', id: looseId, file: file('note.txt') },
  ]
  const props: ComponentProps<typeof RemakeAttachments> = {
    ...standard, matched: true, t, useRemake: bindSnapshotSelector(draft), useInput: bindSnapshotSelector(input),
    replace, addImages, retryImage, assignImage, removePendingImage, moveImage, readFileDrag,
    attachments, canAcceptDrop: true, canSubmit: true, onAddFiles: vi.fn(), onRemoveAttachment: vi.fn(),
    uploads: {}, onRetryFile: vi.fn(), uploadFailureText: () => 'failed', renderFactorySlot,
  }
  const view = render(<div><RemakeAttachments {...props} /></div>)
  act(() => { draft.set({
    active: true, mode: 'product', materials: [
      { id: fileId, file: source, role: 'source' },
      { id: productId, file: product, role: 'product' },
      { id: extraProductId, file: second, role: 'product' },
    ], pendingImages: [
      { id: 'wait', file: product, status: 'classifying' },
      { id: 'early', file: second, status: 'failed' },
    ], problem: 'oneVideo',
  }) })
  expect(screen.getByRole('status').textContent).toContain(zh.classifying)
  expect(screen.getByText(zh.oneVideo)).toBeTruthy()
  expect(screen.queryByRole('button', { name: zh.personImage })).toBeNull()
  expect(screen.getByText('rail')).toBeTruthy()
  expect(renderFactorySlot.mock.calls[0]?.[1]).not.toHaveProperty('dropLimits')
  view.unmount()
  const mounted = render(<div>
    <div data-composer-card="">
      <RemakeAttachments {...props} dropLimits={{ count: 16, size: '20 MB' }} />
      <input type="file" aria-label="composer files" />
      <input type="text" aria-label="composer text" />
    </div>
    <button type="button">outside</button>
  </div>)
  expect(renderFactorySlot.mock.calls.at(-1)?.[1]).toMatchObject({ dropLimits: { count: 16, size: '20 MB' } })
  const sourceInput = document.querySelector<HTMLInputElement>('[data-remake-role="source"] input')
  const productInput = document.querySelector<HTMLInputElement>('[data-remake-role="product"] input')
  expect(sourceInput).toBeTruthy()
  const filesProperty = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'files')
  Object.defineProperty(sourceInput!, 'files', { configurable: true, get: () => null })
  fireEvent.change(sourceInput!)
  if (filesProperty !== undefined) Object.defineProperty(sourceInput!, 'files', filesProperty)
  fireEvent.change(sourceInput!, { target: { files: [] } })
  expect(replace).not.toHaveBeenCalled()
  fireEvent.change(sourceInput!, { target: { files: [source] } })
  expect(replace).toHaveBeenCalledWith('source', [source])
  fireEvent.click(screen.getByRole('button', { name: zh.source }))
  fireEvent.click(screen.getByRole('button', { name: zh.remove.replace('{label}', zh.source) }))
  expect(replace).toHaveBeenCalledWith('source', [])
  const materialProductTile = document.querySelector<HTMLElement>('[data-remake-role="product"]')
  expect(materialProductTile?.querySelector('button')?.getAttribute('title')).toBe(`${product.name}, ${second.name}`)
  expect(screen.getByLabelText(zh.fileCount.replace('{name}', product.name).replace('{n}', '1')).textContent).toBe('2')
  fireEvent.change(productInput!, { target: { files: [product, second] } })
  expect(replace).toHaveBeenCalledWith('product', [product, second])
  act(() => {
    draft.set({ active: true, mode: 'product', materials: [], pendingImages: [] })
  })
  expect(screen.queryByText(zh.add)).toBeNull()
  expect(screen.getByRole('button', { name: zh.source }).textContent).toBe(zh.source)
  expect(screen.getByRole('button', { name: zh.productImage }).textContent).toBe(zh.productImage)
  fireEvent.change(screen.getByRole('textbox', { name: 'composer text' }))
  document.querySelector('[data-composer-card]')?.dispatchEvent(new Event('change', { bubbles: true }))
  const composerFiles = screen.getByLabelText('composer files')
  fireEvent.change(composerFiles, { target: { files: [] } })
  fireEvent.change(composerFiles, { target: { files: null } })
  fireEvent.change(composerFiles, { target: { files: [source, product] } })
  expect(replace).toHaveBeenCalledWith('source', [source])
  expect(addImages).toHaveBeenCalledWith([product])
  act(() => { input.set({ ...plain, phase: 'submitting' }) })
  fireEvent.change(composerFiles, { target: { files: [source] } })
  expect(addImages).toHaveBeenCalledTimes(1)
  act(() => { input.set(plain) })
  drop(document, null)
  drop(document, transfer([]), true)
  drop(document, transfer([]))
  drop(screen.getByRole('button', { name: 'outside' }), transfer([product]))
  expect(addImages).toHaveBeenCalledWith([product])
  const text = document.createTextNode('drop')
  document.body.append(text)
  drop(text, transfer([second]))
  expect(addImages).toHaveBeenCalledWith([second])
  text.remove()
  readFileDrag.mockReturnValue(dragged)
  const tile = document.querySelector('[data-remake-role="source"]')
  if (tile !== null) drop(tile, transfer([]))
  expect(replace).toHaveBeenCalledWith('source', [dragged])
  readFileDrag.mockReturnValue(undefined)
  const productTile = document.querySelector('[data-remake-role="product"]')
  if (productTile !== null) drop(productTile, transfer([product]))
  expect(replace).toHaveBeenCalledWith('product', [product])
  const grid = document.querySelector('[data-remake-materials]')
  const imagesBeforeVideo = addImages.mock.calls.length
  if (grid !== null) drop(grid, transfer([source]))
  expect(addImages).toHaveBeenCalledTimes(imagesBeforeVideo)
  expect(replace).toHaveBeenCalledWith('source', [source])
  const ontoGrid = transfer([source, second])
  if (grid !== null) drop(grid, ontoGrid)
  expect(replace).toHaveBeenCalledWith('source', [source])
  expect(addImages).toHaveBeenCalledWith([second])
  act(() => { draft.set({ active: true, mode: 'person', materials: [], pendingImages: [] }) })
  expect(screen.getByRole('button', { name: zh.personImage })).toBeTruthy()
  expect(screen.queryByRole('button', { name: zh.productImage })).toBeNull()
  fireEvent.change(document.querySelector<HTMLInputElement>('[data-remake-role="person"] input')!, { target: { files: [person] } })
  expect(replace).toHaveBeenCalledWith('person', [person])
  const addCount = addImages.mock.calls.length
  act(() => { input.set({ ...plain, phase: 'claimed' }) })
  if (grid !== null) drop(grid, ontoGrid)
  expect(addImages).toHaveBeenCalledTimes(addCount)
  act(() => { input.set(plain) })
  act(() => { draft.set({
    active: true, mode: 'both', materials: [
      { id: fileId, file: source, role: 'source' },
      { id: productId, file: product, role: 'product' },
      { id: personId, file: person, role: 'person' },
    ],
    pendingImages: [{ id: 'bad', file: second, status: 'failed' }],
  }) })
  expect(document.querySelector('img')?.getAttribute('src')).toContain('blob:')
  fireEvent.click(screen.getByRole('button', { name: zh.moveToPerson }))
  fireEvent.click(screen.getByRole('button', { name: zh.moveToProduct }))
  expect(moveImage).toHaveBeenCalledWith(productId)
  expect(moveImage).toHaveBeenCalledWith(personId)
  fireEvent.click(screen.getByRole('button', { name: zh.retryClassification }))
  for (const button of screen.getAllByRole('button', { name: zh.productImage })) fireEvent.click(button)
  for (const button of screen.getAllByRole('button', { name: zh.personImage })) fireEvent.click(button)
  fireEvent.click(screen.getByRole('button', { name: zh.cancelDrop }))
  expect(retryImage).toHaveBeenCalledWith('bad')
  expect(assignImage).toHaveBeenCalledWith('bad', 'product')
  expect(assignImage).toHaveBeenCalledWith('bad', 'person')
  expect(removePendingImage).toHaveBeenCalledWith('bad')
  mounted.unmount()
  drop(document, ontoGrid)
  expect(addImages).toHaveBeenCalledTimes(addCount)
})
