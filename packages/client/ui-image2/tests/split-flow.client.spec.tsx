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
import { makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import type { Image2JobSlot, Image2PanelBox } from '@deepseek-ai/dsh-image2-mode/types'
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
  } as unknown as Parameters<typeof Image2SlotGallery>[0]} />)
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
      expect(summary()).toBe('没有识别到分镜之间的边缝，这张看起来是一整幅画面')
    })
    expect(confirmButton().disabled).toBe(true)
    fireEvent.click(confirmButton())
    expect(splitPanels).not.toHaveBeenCalled()
  })

  it('reports a detection that failed and keeps the cut unavailable', async () => {
    renderGallery({ detectPanels: vi.fn(async () => { throw new Error('session-not-found') }) })

    await openSplit()

    await waitFor(() => { expect(summary()).toBe('识别失败，可以稍后再试一次') })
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
    const cut = deferred<void>()
    renderGallery({ splitPanels: vi.fn(() => cut.promise) })
    await openSplit()
    await waitFor(() => { expect(confirmButton().disabled).toBe(false) })

    fireEvent.click(confirmButton())

    expect(summary()).toBe('正在裁切…')
    expect(confirmButton().textContent).toBe('正在裁切…')
    cut.reject(new Error('storage refused'))
    await waitFor(() => { expect(summary()).toBe('识别失败，可以稍后再试一次') })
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
    const cut = deferred<void>()
    renderGallery({ splitPanels: vi.fn(() => cut.promise) })
    await openSplit()
    await waitFor(() => { expect(confirmButton().disabled).toBe(false) })
    fireEvent.click(confirmButton())
    fireEvent.keyDown(window, { key: 'Escape' })
    await waitFor(() => { expect(screen.queryByRole('dialog')).toBeNull() })

    cut.resolve()
    await Promise.resolve()

    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('ignores a cut that fails after the reader closed the confirmation', async () => {
    const cut = deferred<void>()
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
  const renderNode = (
    panels: readonly ImageAttachmentRef[],
    over: Record<string, unknown> = {},
  ) => render(<Image2SplitNode {...{
    node: {
      key: 'k', kind: 'image2-split', id: 'split-1', target: 'chat',
      anchorSeq: 2, location: { kind: 'unresolved' }, visibility: 'visible',
      data: { splitId: 'split-1', source: image('sha256:src'), panels },
    },
    loadImage: vi.fn(async () => 'blob:panel'),
    useAsReference: vi.fn(async () => undefined),
    split: { detectPanels: vi.fn(async () => []), splitPanels: vi.fn(async () => undefined) },
    t,
    ...over,
  } as unknown as Image2SplitNodeProps} />)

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
