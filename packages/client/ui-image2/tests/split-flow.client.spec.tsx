// @vitest-environment jsdom
/**
 * Panel split acceptance: the tile action, the confirmation that shows what
 * detection proposed before anything is committed, its empty/failed readings,
 * the ways it closes, the late answers it ignores, and the Node one committed
 * split renders as.
 */
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ImageAttachmentRef } from '@deepseek-ai/dsh-attachment'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { InputActions, InputState, TokenSpan } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { StandardPropsOf } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { responsiveHooks, themeHooks,
  bindSnapshotSelector, contextMenuHook, makeTranslate, sessionSnapshot,
} from '@deepseek-ai/dsh-client-test-runtime'
import type { Image2JobSlot, Image2PanelBox, Image2SplitId } from '@deepseek-ai/dsh-image2-mode/types'
// Export discipline: packages/client/AGENTS.md.
import { Image2SlotGallery } from '../src/client/ImageGallery.tsx'
import { Image2SplitNode, type Image2SplitNodeProps } from '../src/client/Image2SplitNode.tsx'
import { image2SplitDefinition } from '../src/client/image2-split-definition.ts'
import { zh } from '../src/client/locales.ts'

afterEach(() => { cleanup() })

const t = makeTranslate(zh)

const image = (id: string, over: Partial<ImageAttachmentRef> = {}): ImageAttachmentRef => ({
  attachmentId: id as ImageAttachmentRef['attachmentId'],
  mediaType: 'image/png',
  bytes: 3,
  width: 200,
  height: 100,
  ...over,
})

const BOXES: readonly Image2PanelBox[] = [
  { left: 0, top: 0, width: 96, height: 100 },
  { left: 104, top: 0, width: 96, height: 100 },
]

const SID = 's1' as SessionId

const INPUT_STATE: InputState = {
  draft: '', attachmentIds: [], draftRev: 0, phase: 'plain', occurrences: [], queue: [],
}

/** Framework seat this surface never reads; a spec that starts reading it fails loudly. */
const unused = (): never => {
  throw new Error('framework seat unused by the split Node')
}

/** Framework seats of a session-scope slot component; the split card reads none of them. */
const standard: StandardPropsOf<'conversation.chat.node'> = {
  ...responsiveHooks(), ...themeHooks(),
  sessionId: SID,
  useSession: bindSnapshotSelector(createSnapshotStore(sessionSnapshot(SID))),
  useContextMenu: contextMenuHook(),
  useProjection: () => undefined,
  useConversation: unused,
  useInput: bindSnapshotSelector(createSnapshotStore(INPUT_STATE)),
  inputActions: {
    captureInsertion: (): TokenSpan => ({ start: 0, end: 0, draftRev: 0 }),
    insertText: () => false,
    insertQuote: () => false,
    setDraft: () => undefined,
    persistDraft: () => undefined,
    addAttachments: () => true,
    removeAttachment: () => undefined,
    pruneAttachments: () => undefined,
    submit: () => undefined,
  } satisfies InputActions,
  useChat: unused,
  useSessions: unused,
  useSessionStatus: unused,
  useSessionRetainInfo: unused,
  usePanelInfo: unused,
  useTrajectory: unused,
  useWorkspaces: unused,
  useResource: unused,
  useRemoteAccess: () => true,
  useAccess: () => true,
  useSessionAccess: () => true,
  useWorkspaceAccess: () => true,
}

/** A promise the test settles by hand, to hold one step open. */
function deferred<T>(): {
  promise: Promise<T>
  resolve: (value: T) => void
  reject: (reason: unknown) => void
} {
  let resolve!: (value: T) => void
  let reject!: (reason: unknown) => void
  const promise = new Promise<T>((settle, fail) => {
    resolve = settle
    reject = fail
  })
  return { promise, resolve, reject }
}

/**
 * A loader whose first read — the tile's own — resolves at once, while every
 * later one (the confirmation's) is held by the test.
 */
function heldSecondRead(held: Promise<string>): (ref: ImageAttachmentRef, variant: string) => Promise<string> {
  let reads = 0
  return async (_ref: ImageAttachmentRef, _variant: string) => {
    reads += 1
    return reads === 1 ? 'blob:tile' : held
  }
}

const slotsOf = (ref: ImageAttachmentRef): readonly Image2JobSlot[] =>
  [{ index: 0, status: 'succeeded', attempt: 1, image: ref }]

function renderGallery(over: {
  detectPanels?: (image: ImageAttachmentRef) => Promise<readonly Image2PanelBox[]>
  splitPanels?: (image: ImageAttachmentRef, boxes: readonly Image2PanelBox[]) => Promise<void>
  loadImage?: (ref: ImageAttachmentRef, variant: string) => Promise<string>
  ref?: ImageAttachmentRef
} = {}) {
  const ref = over.ref ?? image('sha256:a')
  const detectPanels = over.detectPanels ?? vi.fn(async () => BOXES)
  const splitPanels = over.splitPanels ?? vi.fn(async () => undefined)
  const loadImage = over.loadImage ?? vi.fn(async () => 'blob:tile')
  const view = render(<Image2SlotGallery {...{
    slots: slotsOf(ref),
    aspectRatio: '1:1',
    loadImage,
    onRetry: undefined,
    onUseAsReference: vi.fn(),
    split: { detectPanels, splitPanels },
    selectionScope: 'job-1',
    t,
  }} />)
  return { view, ref, detectPanels, splitPanels, loadImage }
}

/** Open the confirmation from the first tile and wait for the dialog. */
async function openSplit(name = '生成图片'): Promise<void> {
  const action = await screen.findByRole('button', { name: `拆分分镜：${name}` })
  fireEvent.click(action)
  await screen.findByRole('dialog', { name: '拆分分镜' })
}

const summary = (): string | null =>
  document.querySelector('[data-image2-split-summary]')?.textContent ?? null

const confirmButton = (): HTMLButtonElement => {
  const button = document.querySelector('[data-image2-split-confirm]')
  if (!(button instanceof HTMLButtonElement)) throw new Error('no confirm button')
  return button
}

/**
 * The frame the boxes are drawn over, given the size jsdom will not measure
 * for it: a drag reads in source pixels per rendered pixel, so without a real
 * rect there is nothing to scale by and the drag never starts.
 */
function measuredFrame(width = 200, height = 100): HTMLElement {
  const frame = document.querySelector('[data-image2-split-frame]')
  if (!(frame instanceof HTMLElement)) throw new Error('no split frame')
  frame.getBoundingClientRect = (): DOMRect => ({
    width, height, left: 0, top: 0, right: width, bottom: height, x: 0, y: 0, toJSON: () => ({}),
  })
  return frame
}

describe('panel split confirmation', () => {
  it('proposes the panels on the picture and commits only once confirmed', async () => {
    const { ref, detectPanels, splitPanels } = renderGallery()

    await openSplit()

    expect(detectPanels).toHaveBeenCalledWith(ref)
    await waitFor(() => { expect(summary()).toBe('识别到 2 个分镜，确认后裁切为单张图片') })
    expect(document.querySelectorAll('[data-image2-split-box]')).toHaveLength(2)
    expect(splitPanels).not.toHaveBeenCalled()

    fireEvent.click(confirmButton())

    expect(splitPanels).toHaveBeenCalledWith(ref, BOXES)
    await waitFor(() => { expect(screen.queryByRole('dialog')).toBeNull() })
  })

  it('names the picture in the confirmation when the image carries a name', async () => {
    renderGallery({ ref: image('sha256:named', { name: '拼图.png' }) })

    await openSplit('拼图.png')

    const dialog = screen.getByRole('dialog', { name: '拆分分镜' })
    await waitFor(() => { expect(within(dialog).getByAltText('拼图.png')).toBeTruthy() })
  })

  it('refuses to cut when detection found no separator', async () => {
    const { splitPanels } = renderGallery({ detectPanels: vi.fn(async () => []) })

    await openSplit()

    await waitFor(() => {
      expect(summary()).toBe('没有识别到分镜之间的边缝，可以用「按网格拆分」或「添加分镜」自己划')
    })
    expect(confirmButton().disabled).toBe(true)
    fireEvent.click(confirmButton())
    expect(splitPanels).not.toHaveBeenCalled()
  })

  it('reports a detection that failed and keeps the cut unavailable', async () => {
    renderGallery({ detectPanels: vi.fn(async () => { throw new Error('session-not-found') }) })

    await openSplit()

    await waitFor(() => { expect(summary()).toBe('识别失败，可以稍后再试，也可以自己划分镜') })
    expect(confirmButton().disabled).toBe(true)
  })

  it('holds the confirmation on its loading line while the picture resolves', async () => {
    const picture = deferred<string>()
    renderGallery({ loadImage: heldSecondRead(picture.promise) })
    const action = await screen.findByRole('button', { name: '拆分分镜：生成图片' })
    fireEvent.click(action)
    const dialog = await screen.findByRole('dialog', { name: '拆分分镜' })

    expect(dialog.textContent).toContain('加载中')
    picture.resolve('blob:display')
    await waitFor(() => { expect(within(dialog).getByAltText('生成图片')).toBeTruthy() })
  })

  it('stays on the loading line when the confirmation cannot read the picture', async () => {
    let reads = 0
    renderGallery({
      loadImage: vi.fn(async () => {
        reads += 1
        if (reads === 1) return 'blob:tile'
        throw new Error('stored bytes gone')
      }),
    })

    await openSplit()

    const dialog = screen.getByRole('dialog', { name: '拆分分镜' })
    await waitFor(() => { expect(summary()).toBe('识别到 2 个分镜，确认后裁切为单张图片') })
    expect(dialog.textContent).toContain('加载中')
    expect(within(dialog).queryByRole('img')).toBeNull()
  })

  it('says the cut is running, and reports one that failed', async () => {
    const cut = deferred<undefined>()
    renderGallery({ splitPanels: vi.fn(() => cut.promise) })
    await openSplit()
    await waitFor(() => { expect(confirmButton().disabled).toBe(false) })

    fireEvent.click(confirmButton())

    expect(summary()).toBe('正在裁切…')
    expect(confirmButton().textContent).toBe('正在裁切…')
    cut.reject(new Error('storage refused'))
    await waitFor(() => { expect(summary()).toBe('裁切失败，可以再试一次') })
  })

  it('retargets a single panel to a chosen ratio and cuts only that one to the new shape', async () => {
    const { ref, splitPanels } = renderGallery()
    await openSplit()
    await waitFor(() => { expect(summary()).toBe('识别到 2 个分镜，确认后裁切为单张图片') })

    fireEvent.click(screen.getByRole('button', { name: '第 1 张比例' }))
    fireEvent.click(screen.getByRole('menuitem', { name: '1:1' }))
    expect(document.querySelectorAll('[data-image2-split-box-original]')).toHaveLength(1)

    fireEvent.click(confirmButton())

    expect(splitPanels).toHaveBeenCalledWith(ref, [
      { left: 0, top: 2, width: 96, height: 96 },
      BOXES[1],
    ])
  })

  it('applies one ratio to every panel at once from the header control', async () => {
    const { ref, splitPanels } = renderGallery()
    await openSplit()
    await waitFor(() => { expect(summary()).toBe('识别到 2 个分镜，确认后裁切为单张图片') })

    fireEvent.click(screen.getByRole('button', { name: '统一比例' }))
    fireEvent.click(screen.getByRole('menuitem', { name: '1:1' }))
    expect(document.querySelectorAll('[data-image2-split-box-original]')).toHaveLength(2)

    fireEvent.click(confirmButton())

    expect(splitPanels).toHaveBeenCalledWith(ref, [
      { left: 0, top: 2, width: 96, height: 96 },
      { left: 104, top: 2, width: 96, height: 96 },
    ])
  })

  it('lets a panel fall back to its detected shape after a ratio was chosen for it', async () => {
    const { ref, splitPanels } = renderGallery()
    await openSplit()
    await waitFor(() => { expect(summary()).toBe('识别到 2 个分镜，确认后裁切为单张图片') })

    fireEvent.click(screen.getByRole('button', { name: '第 1 张比例' }))
    fireEvent.click(screen.getByRole('menuitem', { name: '1:1' }))
    fireEvent.click(screen.getByRole('button', { name: '第 1 张比例' }))
    fireEvent.click(screen.getByRole('menuitem', { name: '原始形状' }))
    expect(document.querySelectorAll('[data-image2-split-box-original]')).toHaveLength(0)

    fireEvent.click(confirmButton())

    expect(splitPanels).toHaveBeenCalledWith(ref, BOXES)
  })

  it('disables the ratio pickers while a confirmed cut is running', async () => {
    const cut = deferred<undefined>()
    renderGallery({ splitPanels: vi.fn(() => cut.promise) })
    await openSplit()
    await waitFor(() => { expect(confirmButton().disabled).toBe(false) })

    fireEvent.click(confirmButton())

    expect(screen.getByRole('button', { name: '第 1 张比例' })).toHaveProperty('disabled', true)
    expect(screen.getByRole('button', { name: '统一比例' })).toHaveProperty('disabled', true)
    cut.resolve(undefined)
  })

  it('offers every panel its own ratio picker as soon as detection answers', async () => {
    renderGallery()
    await openSplit()
    await waitFor(() => { expect(summary()).toBe('识别到 2 个分镜，确认后裁切为单张图片') })

    // The picker is on the box from the first render — not something a reader
    // has to reach the header control for before it appears.
    expect(screen.getAllByRole('button', { name: /张比例$/ })).toHaveLength(2)
    for (const box of document.querySelectorAll('[data-image2-split-box]')) {
      expect(box.querySelector('[data-image2-split-ratio]')).not.toBeNull()
    }
  })

  it('answers a ratio chosen from a panel\'s own menu instead of dragging the panel', async () => {
    const { ref, splitPanels } = renderGallery()
    await openSplit()
    await waitFor(() => { expect(summary()).toBe('识别到 2 个分镜，确认后裁切为单张图片') })
    const frame = measuredFrame()

    fireEvent.click(screen.getByRole('button', { name: '第 1 张比例' }))
    // The menu is portaled to the document, but React propagates its events
    // over its own tree — so this press reaches the box behind it. Taking it as
    // a drag would capture the pointer and leave no click for the menu.
    const choice = screen.getByRole('menuitem', { name: '1:1' })
    fireEvent.pointerDown(choice, { clientX: 40, clientY: 40, pointerId: 1 })
    fireEvent.pointerMove(frame, { clientX: 60, clientY: 55, pointerId: 1 })
    fireEvent.pointerUp(frame, { pointerId: 1 })
    fireEvent.click(choice)

    fireEvent.click(confirmButton())

    // The panel took the ratio, and never moved by the 20×15 the press dragged.
    expect(splitPanels).toHaveBeenCalledWith(ref, [
      { left: 0, top: 2, width: 96, height: 96 },
      BOXES[1],
    ])
  })

  it('closes a toolbar menu on a press outside it, not only on a choice', async () => {
    renderGallery()
    await openSplit()
    await waitFor(() => { expect(summary()).toBe('识别到 2 个分镜，确认后裁切为单张图片') })
    const grid = screen.getByRole('button', { name: '按网格拆分' })

    fireEvent.click(grid)
    expect(grid.getAttribute('aria-expanded')).toBe('true')

    // A press anywhere the list is not: the menu answers it by closing, and
    // the picture is left exactly as detection proposed it.
    fireEvent.pointerDown(document.body)
    await waitFor(() => { expect(grid.getAttribute('aria-expanded')).toBe('false') })
    expect(document.querySelectorAll('[data-image2-split-box]')).toHaveLength(2)
  })

  it('closes a panel\'s own ratio menu on a press outside it', async () => {
    renderGallery()
    await openSplit()
    await waitFor(() => { expect(summary()).toBe('识别到 2 个分镜，确认后裁切为单张图片') })
    const picker = screen.getByRole('button', { name: '第 1 张比例' })

    fireEvent.click(picker)
    expect(picker.getAttribute('aria-expanded')).toBe('true')

    fireEvent.pointerDown(document.body)
    await waitFor(() => { expect(picker.getAttribute('aria-expanded')).toBe('false') })
    expect(document.querySelectorAll('[data-image2-split-box-original]')).toHaveLength(0)
  })

  it('lays an even grid over a picture detection read as one, and cuts on it', async () => {
    const { ref, splitPanels } = renderGallery({ detectPanels: vi.fn(async () => []) })
    await openSplit()
    await waitFor(() => {
      expect(summary()).toBe('没有识别到分镜之间的边缝，可以用「按网格拆分」或「添加分镜」自己划')
    })
    expect(confirmButton().disabled).toBe(true)

    fireEvent.click(screen.getByRole('button', { name: '按网格拆分' }))
    fireEvent.click(screen.getByRole('menuitem', { name: '2 行 × 1 列' }))

    expect(document.querySelectorAll('[data-image2-split-box]')).toHaveLength(2)
    expect(summary()).toBe('共 2 个分镜 · 可拖动边框调整，右下角可改比例')
    expect(confirmButton().disabled).toBe(false)
    fireEvent.click(confirmButton())

    expect(splitPanels).toHaveBeenCalledWith(ref, [
      { left: 0, top: 0, width: 200, height: 50 },
      { left: 0, top: 50, width: 200, height: 50 },
    ])
  })

  it('adds a panel by hand and removes one that was found', async () => {
    const { ref, splitPanels } = renderGallery()
    await openSplit()
    await waitFor(() => { expect(summary()).toBe('识别到 2 个分镜，确认后裁切为单张图片') })

    fireEvent.click(screen.getByRole('button', { name: '删除第 1 张' }))
    expect(document.querySelectorAll('[data-image2-split-box]')).toHaveLength(1)
    fireEvent.click(screen.getByRole('button', { name: '添加分镜' }))
    expect(document.querySelectorAll('[data-image2-split-box]')).toHaveLength(2)

    fireEvent.click(confirmButton())

    // What was the second panel, then one drawn near the middle of the picture.
    expect(splitPanels).toHaveBeenCalledWith(ref, [
      BOXES[1],
      { left: 72, top: 39, width: 67, height: 33 },
    ])
  })

  it('puts the panels detection found back after the reader changed them', async () => {
    const { ref, splitPanels } = renderGallery()
    await openSplit()
    await waitFor(() => { expect(summary()).toBe('识别到 2 个分镜，确认后裁切为单张图片') })

    fireEvent.click(screen.getByRole('button', { name: '按网格拆分' }))
    fireEvent.click(screen.getByRole('menuitem', { name: '2 行 × 2 列' }))
    expect(document.querySelectorAll('[data-image2-split-box]')).toHaveLength(4)

    fireEvent.click(screen.getByRole('button', { name: '恢复识别结果' }))

    expect(summary()).toBe('识别到 2 个分镜，确认后裁切为单张图片')
    expect(screen.queryByRole('button', { name: '恢复识别结果' })).toBeNull()
    fireEvent.click(confirmButton())
    expect(splitPanels).toHaveBeenCalledWith(ref, BOXES)
  })

  it('starts no drag from a press that lands while the cut is running', async () => {
    const cut = deferred<undefined>()
    renderGallery({ splitPanels: vi.fn(() => cut.promise) })
    await openSplit()
    await waitFor(() => { expect(confirmButton().disabled).toBe(false) })
    const frame = measuredFrame()

    fireEvent.click(confirmButton())

    const box = document.querySelectorAll('[data-image2-split-box]')[0]
    if (box === undefined) throw new Error('no box')
    fireEvent.pointerDown(box, { clientX: 0, clientY: 0, pointerId: 1 })
    fireEvent.pointerMove(frame, { clientX: 20, clientY: 0, pointerId: 1 })
    fireEvent.pointerUp(frame, { pointerId: 1 })

    // The confirmation is locked, so the press is not a drag and the box the
    // reader is watching stays where the cut is taking it from.
    expect((box as HTMLElement).style.left).toBe('0%')
    cut.resolve(undefined)
  })

  it('drops a drag that was in flight when the cut started', async () => {
    const cut = deferred<undefined>()
    renderGallery({ splitPanels: vi.fn(() => cut.promise) })
    await openSplit()
    await waitFor(() => { expect(confirmButton().disabled).toBe(false) })
    const frame = measuredFrame()

    const box = document.querySelectorAll('[data-image2-split-box]')[0]
    if (box === undefined) throw new Error('no box')
    fireEvent.pointerDown(box, { clientX: 0, clientY: 0, pointerId: 1 })
    fireEvent.click(confirmButton())
    fireEvent.pointerMove(frame, { clientX: 30, clientY: 0, pointerId: 1 })

    // The boxes were committed the moment the cut began: a drag that carried
    // over from before it is an edit to a layout nobody is editing any more.
    expect((box as HTMLElement).style.left).toBe('0%')
    cut.resolve(undefined)
  })

  it('starts no drag on a frame the browser reports as having no size at all', async () => {
    const { ref, splitPanels } = renderGallery()
    await openSplit()
    await waitFor(() => { expect(summary()).toBe('识别到 2 个分镜，确认后裁切为单张图片') })

    // jsdom measures nothing: with no rendered size there are no source pixels
    // per rendered pixel to scale the drag by, so the press is not a drag.
    const frame = document.querySelector('[data-image2-split-frame]')
    if (!(frame instanceof HTMLElement)) throw new Error('no split frame')
    const box = document.querySelectorAll('[data-image2-split-box]')[0]
    if (box === undefined) throw new Error('no box')
    fireEvent.pointerDown(box, { clientX: 0, clientY: 0, pointerId: 1 })
    fireEvent.pointerMove(frame, { clientX: 20, clientY: 0, pointerId: 1 })
    fireEvent.pointerUp(frame, { pointerId: 1 })

    expect((box as HTMLElement).style.left).toBe('0%')
    fireEvent.click(confirmButton())
    expect(splitPanels).toHaveBeenCalledWith(ref, BOXES)
  })

  it('drags one panel to a new place and cuts it there', async () => {
    const { ref, splitPanels } = renderGallery()
    await openSplit()
    await waitFor(() => { expect(summary()).toBe('识别到 2 个分镜，确认后裁切为单张图片') })
    const frame = measuredFrame()

    const box = document.querySelectorAll('[data-image2-split-box]')[0]
    if (box === undefined) throw new Error('no box')
    fireEvent.pointerDown(box, { clientX: 0, clientY: 0, pointerId: 1 })
    fireEvent.pointerMove(frame, { clientX: 10, clientY: 0, pointerId: 1 })
    fireEvent.pointerUp(frame, { pointerId: 1 })

    fireEvent.click(confirmButton())

    expect(splitPanels).toHaveBeenCalledWith(ref, [
      { left: 10, top: 0, width: 96, height: 100 },
      BOXES[1],
    ])
  })

  it('resizes one panel from a corner and cuts the shape the reader left', async () => {
    const { ref, splitPanels } = renderGallery()
    await openSplit()
    await waitFor(() => { expect(summary()).toBe('识别到 2 个分镜，确认后裁切为单张图片') })
    const frame = measuredFrame()

    const handle = document.querySelectorAll('[data-image2-split-box]')[0]
      ?.querySelector('[data-image2-split-handle="se"]')
    if (handle === null || handle === undefined) throw new Error('no handle')
    fireEvent.pointerDown(handle, { clientX: 96, clientY: 100, pointerId: 1 })
    fireEvent.pointerMove(frame, { clientX: 80, clientY: 100, pointerId: 1 })
    fireEvent.pointerUp(frame, { pointerId: 1 })

    fireEvent.click(confirmButton())

    expect(splitPanels).toHaveBeenCalledWith(ref, [
      { left: 0, top: 0, width: 80, height: 100 },
      BOXES[1],
    ])
  })

  it('keeps a hand-drawn panel out of reach of a detection that lands late', async () => {
    const detection = deferred<readonly Image2PanelBox[]>()
    const { ref, splitPanels } = renderGallery({ detectPanels: vi.fn(() => detection.promise) })
    await openSplit()

    fireEvent.click(await screen.findByRole('button', { name: '按网格拆分' }))
    fireEvent.click(screen.getByRole('menuitem', { name: '2 行 × 1 列' }))
    detection.resolve(BOXES)
    await waitFor(() => { expect(screen.getByRole('button', { name: '恢复识别结果' })).toBeTruthy() })

    expect(document.querySelectorAll('[data-image2-split-box]')).toHaveLength(2)
    fireEvent.click(confirmButton())

    expect(splitPanels).toHaveBeenCalledWith(ref, [
      { left: 0, top: 0, width: 200, height: 50 },
      { left: 0, top: 50, width: 200, height: 50 },
    ])
  })

  it('keeps a hand-drawn layout when the detection it outran answers with a failure', async () => {
    const detection = deferred<readonly Image2PanelBox[]>()
    const { ref, splitPanels } = renderGallery({ detectPanels: vi.fn(() => detection.promise) })
    await openSplit()

    fireEvent.click(await screen.findByRole('button', { name: '按网格拆分' }))
    fireEvent.click(screen.getByRole('menuitem', { name: '2 行 × 1 列' }))
    detection.reject(new Error('session-not-found'))
    await waitFor(() => {
      expect(summary()).toBe('共 2 个分镜 · 可拖动边框调整，右下角可改比例')
    })

    // Had the late failure taken the confirmation over, the cut would have
    // been refused here and this call would never land.
    fireEvent.click(confirmButton())
    expect(splitPanels).toHaveBeenCalledWith(ref, [
      { left: 0, top: 0, width: 200, height: 50 },
      { left: 0, top: 50, width: 200, height: 50 },
    ])
  })

  it('stops offering more panels than one split may commit', async () => {
    renderGallery()
    await openSplit()
    await waitFor(() => { expect(summary()).toBe('识别到 2 个分镜，确认后裁切为单张图片') })

    fireEvent.click(screen.getByRole('button', { name: '按网格拆分' }))
    fireEvent.click(screen.getByRole('menuitem', { name: '4 行 × 4 列' }))

    expect(document.querySelectorAll('[data-image2-split-box]')).toHaveLength(16)
    expect(screen.getByRole('button', { name: '添加分镜' })).toHaveProperty('disabled', true)
  })

  it('closes on the cancel button, on the backdrop, and on Escape', async () => {
    renderGallery()

    await openSplit()
    fireEvent.click(screen.getByRole('button', { name: '取消' }))
    await waitFor(() => { expect(screen.queryByRole('dialog')).toBeNull() })

    await openSplit()
    const backdrop = document.querySelector('[data-image2-split-dialog]')
    if (backdrop === null) throw new Error('no backdrop')
    fireEvent.click(backdrop)
    await waitFor(() => { expect(screen.queryByRole('dialog')).toBeNull() })

    await openSplit()
    // The dialog itself swallows the click, so only the backdrop closes it.
    fireEvent.click(screen.getByRole('dialog', { name: '拆分分镜' }))
    expect(screen.getByRole('dialog', { name: '拆分分镜' })).toBeTruthy()
    // Any other key is not the dialog's business.
    fireEvent.keyDown(window, { key: 'Enter' })
    expect(screen.getByRole('dialog', { name: '拆分分镜' })).toBeTruthy()
    fireEvent.keyDown(window, { key: 'Escape' })
    await waitFor(() => { expect(screen.queryByRole('dialog')).toBeNull() })
  })

  it('ignores every answer that belongs to a confirmation the reader closed', async () => {
    const picture = deferred<string>()
    const detection = deferred<readonly Image2PanelBox[]>()
    renderGallery({
      detectPanels: vi.fn(() => detection.promise),
      loadImage: heldSecondRead(picture.promise),
    })
    const action = await screen.findByRole('button', { name: '拆分分镜：生成图片' })
    fireEvent.click(action)
    await screen.findByRole('dialog', { name: '拆分分镜' })

    fireEvent.keyDown(window, { key: 'Escape' })
    await waitFor(() => { expect(screen.queryByRole('dialog')).toBeNull() })
    picture.resolve('blob:late')
    detection.resolve(BOXES)
    await Promise.resolve()

    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('ignores a detection that fails after the reader closed the confirmation', async () => {
    const detection = deferred<readonly Image2PanelBox[]>()
    renderGallery({ detectPanels: vi.fn(() => detection.promise) })
    await openSplit()

    fireEvent.keyDown(window, { key: 'Escape' })
    await waitFor(() => { expect(screen.queryByRole('dialog')).toBeNull() })
    detection.reject(new Error('gone'))
    await Promise.resolve()

    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('ignores a cut that lands after the reader closed the confirmation', async () => {
    const cut = deferred<undefined>()
    renderGallery({ splitPanels: vi.fn(() => cut.promise) })
    await openSplit()
    await waitFor(() => { expect(confirmButton().disabled).toBe(false) })
    fireEvent.click(confirmButton())
    fireEvent.keyDown(window, { key: 'Escape' })
    await waitFor(() => { expect(screen.queryByRole('dialog')).toBeNull() })

    cut.resolve(undefined)
    await Promise.resolve()

    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('ignores a cut that fails after the reader closed the confirmation', async () => {
    const cut = deferred<undefined>()
    renderGallery({ splitPanels: vi.fn(() => cut.promise) })
    await openSplit()
    await waitFor(() => { expect(confirmButton().disabled).toBe(false) })
    fireEvent.click(confirmButton())
    fireEvent.keyDown(window, { key: 'Escape' })
    await waitFor(() => { expect(screen.queryByRole('dialog')).toBeNull() })

    cut.reject(new Error('storage refused'))
    await Promise.resolve()

    expect(screen.queryByRole('dialog')).toBeNull()
  })
})

describe('Image2SplitNode', () => {
  const nodeProps = (
    panels: readonly ImageAttachmentRef[],
    over: Partial<Image2SplitNodeProps> = {},
  ): Image2SplitNodeProps => ({
    ...standard,
    node: {
      key: 'k', kind: 'image2-split', id: 'split-1', target: 'chat',
      anchorSeq: 2, location: { kind: 'unresolved' }, visibility: 'visible',
      data: { splitId: 'split-1' as Image2SplitId, source: image('sha256:src'), panels },
    },
    openFile: () => undefined,
    inspectCall: undefined,
    inspectRequest: undefined,
    forkAt: () => undefined,
    useTurnData: () => undefined,
    useDisclosure: () => ({ expanded: false, setExpanded: () => undefined, toggle: () => undefined }),
    useGroupAction: () => { throw new Error('unused group action') },
    usePresentation: unused,
    loadImage: vi.fn(async () => 'blob:panel'),
    useAsReference: vi.fn(async () => undefined),
    split: { detectPanels: vi.fn(async () => []), splitPanels: vi.fn(async () => undefined) },
    t,
    ...over,
  })

  const renderNode = (
    panels: readonly ImageAttachmentRef[],
    over: Partial<Image2SplitNodeProps> = {},
  ) => render(<Image2SplitNode {...nodeProps(panels, over)} />)

  it('shows the committed panels as ordinary gallery tiles', async () => {
    const view = renderNode([image('sha256:p1'), image('sha256:p2')])

    expect(screen.getByText('拆分分镜')).toBeTruthy()
    expect(screen.getByText('已拆出 2 张')).toBeTruthy()
    await waitFor(() => { expect(screen.getAllByAltText('生成图片')).toHaveLength(2) })
    expect(view.container.querySelectorAll('[data-image2-tile="committed"]')).toHaveLength(2)
  })

  it('sends one panel back to the composer as a reference', async () => {
    const useAsReference = vi.fn(async () => undefined)
    renderNode([image('sha256:p1')], { useAsReference })

    const reuse = await screen.findByRole('button', { name: '作为参考图继续生成：生成图片' })
    fireEvent.click(reuse)

    expect(useAsReference).toHaveBeenCalledWith([image('sha256:p1')])
  })
})

describe('image2SplitDefinition', () => {
  const data = {
    splitId: 'split-1',
    source: image('sha256:src'),
    boxes: BOXES,
    panels: [image('sha256:p1')],
  }

  it('matches only its own event and starts from that payload', () => {
    expect(image2SplitDefinition.match({ type: 'image2/split', seq: 5, data } as never))
      .toEqual({ id: 'split-1', role: 'start' })
    expect(image2SplitDefinition.match({ type: 'image2/job-end', seq: 6, data: {} } as never))
      .toBeNull()
    expect(() => image2SplitDefinition.start({} as never, {
      event: { type: 'tool/call', seq: 1, data: {} },
      view: undefined, role: 'start', location: { kind: 'unresolved' },
    } as never, {} as never)).toThrow(/start match is not an image2\/split event/u)
    const started = image2SplitDefinition.start({} as never, {
      event: { type: 'image2/split', seq: 5, data },
      view: undefined, role: 'start', location: { kind: 'turn', turn: 1 },
    } as never, {} as never)
    expect(started).toBe(data)
    expect(image2SplitDefinition.update({ state: started } as never, {
      event: { type: 'image2/split', seq: 5, data },
      view: undefined, role: 'update', location: { kind: 'unresolved' },
    } as never)).toBe(started)
  })

  it('builds the Node from its state, from the raw event, or not at all', () => {
    const match = {
      event: { type: 'image2/split', seq: 5, data },
      view: undefined, role: 'start', location: { kind: 'turn', turn: 1 },
    }
    const node = image2SplitDefinition.buildViewNode?.({
      key: 'k', id: 'split-1', state: data, start: match, matches: [match],
    } as never)
    expect(node).toMatchObject({
      kind: 'image2-split', anchorSeq: 5, location: { kind: 'turn', turn: 1 },
      data: { splitId: 'split-1', panels: data.panels },
    })
    // A window that kept the event but lost the State still builds the card.
    const rebuilt = image2SplitDefinition.buildViewNode?.({
      key: 'k', id: 'split-1', state: undefined, start: undefined, matches: [match],
    } as never)
    expect(rebuilt).toMatchObject({ kind: 'image2-split', location: { kind: 'turn', turn: 1 } })
    // Neither a State nor an event: nothing to draw.
    expect(image2SplitDefinition.buildViewNode?.({
      key: 'k', id: 'split-1', state: undefined, start: undefined, matches: [],
    } as never)).toBeNull()
    expect(image2SplitDefinition.buildViewNode?.({
      key: 'k',
      id: 'split-1',
      state: undefined,
      start: undefined,
      matches: [{ ...match, event: { type: 'tool/call', seq: 7, data: {} } }],
    } as never)).toBeNull()
  })

  it('falls back to an unresolved location when no match carries one', () => {
    const node = image2SplitDefinition.buildViewNode?.({
      key: 'k',
      id: 'split-1',
      state: data,
      start: undefined,
      matches: [{ event: { type: 'image2/split', seq: 5, data }, view: undefined, role: 'start' }],
    } as never)
    expect(node).toMatchObject({ location: { kind: 'unresolved' } })
  })
})
