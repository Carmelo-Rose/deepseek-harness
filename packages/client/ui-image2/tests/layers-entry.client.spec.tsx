// @vitest-environment jsdom
/**
 * Layer split on the main page: the homepage shortcut encodes an upload,
 * a running or failed attempt stays above the composer, and a committed
 * stack is the conversation card rather than a separate dialog.
 */
import type { ComponentProps } from 'react'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { EncodedImageAttachment, ImageAttachmentRef } from '@deepseek-ai/dsh-attachment'
import { bindSnapshotSelector, makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { Image2JobSlot, Image2SplitId } from '@deepseek-ai/dsh-image2-mode/types'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { apply as applyComposer } from '../src/client/composer.ts'
import { Image2SlotGallery } from '../src/client/ImageGallery.tsx'
import { Image2LayerChip } from '../src/client/Image2LayerChip.tsx'
import { encodeLayerImage, Image2LayerActivity, Image2LayerResult } from '../src/client/Image2Layers.tsx'
import { createLayerSplitActivities } from '../src/client/layer-activity.ts'
import { zh } from '../src/client/locales.ts'

const downloadPng = vi.hoisted(() => vi.fn(async () => undefined))
vi.mock('../src/client/download-image.ts', () => ({ downloadPng }))

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  downloadPng.mockReset()
  downloadPng.mockResolvedValue(undefined)
})

const scrollIntoView = vi.fn()
Element.prototype.scrollIntoView = scrollIntoView

const t = makeTranslate(zh)
const SESSION = 's1' as SessionId

const image = (id: string, name?: string): ImageAttachmentRef => ({
  attachmentId: id as ImageAttachmentRef['attachmentId'],
  mediaType: 'image/png',
  bytes: 4,
  width: 8,
  height: 8,
  ...name === undefined ? {} : { name },
})

const file = (name: string, type: string): File => new File(['a'], name, { type })

function stubReader(mode: 'ok' | 'text' | 'nocomma' | 'error' | 'empty-error'): void {
  class Reader {
    result: string | number | null = null
    error: DOMException | null = mode === 'error' ? new DOMException('read') : null
    onload: (() => void) | null = null
    onerror: (() => void) | null = null
    readAsDataURL(): void {
      if (mode === 'error' || mode === 'empty-error') {
        this.onerror?.()
        return
      }
      this.result = mode === 'ok' ? 'data:image/png;base64,YQ==' : mode === 'nocomma' ? 'no-comma' : 1
      this.onload?.()
    }
  }
  vi.stubGlobal('FileReader', Reader)
}

async function rejectedMessage(task: Promise<unknown>): Promise<string> {
  try {
    await task
  } catch (error) {
    if (typeof error === 'object' && error !== null && 'message' in error && typeof error.message === 'string') {
      return error.message
    }
    return ''
  }
  throw new Error('expected a rejection')
}

describe('encodeLayerImage', () => {
  it('rejects a file that is not a PNG, JPEG, or WebP', async () => {
    expect(await rejectedMessage(encodeLayerImage(file('a.gif', 'image/gif')))).toBe('')
  })

  it('encodes PNG, JPEG, and WebP data URLs', async () => {
    stubReader('ok')
    await expect(encodeLayerImage(file('a.png', 'image/png'))).resolves.toEqual({
      mediaType: 'image/png', name: 'a.png', data: 'YQ==',
    })
    await expect(encodeLayerImage(file('a.jpg', 'image/jpeg'))).resolves.toMatchObject({ mediaType: 'image/jpeg' })
    await expect(encodeLayerImage(file('a.webp', 'image/webp'))).resolves.toMatchObject({ mediaType: 'image/webp' })
  })

  it('rejects a reader error, a missing reader error, a non-string result, and a result without a comma', async () => {
    stubReader('error')
    expect(await rejectedMessage(encodeLayerImage(file('a.png', 'image/png')))).toBe('read')
    stubReader('empty-error')
    expect(await rejectedMessage(encodeLayerImage(file('a.png', 'image/png')))).toBe('')
    stubReader('text')
    expect(await rejectedMessage(encodeLayerImage(file('a.png', 'image/png')))).toBe('')
    stubReader('nocomma')
    expect(await rejectedMessage(encodeLayerImage(file('a.png', 'image/png')))).toBe('')
  })
})

describe('layer split activity', () => {
  it('keeps a pending row, records a failure, and dismisses only the failure', async () => {
    const activities = createLayerSplitActivities()
    scrollIntoView.mockClear()
    const view = render(
      <Image2LayerActivity
        useLayerSplits={bindSnapshotSelector(activities.storeFor(SESSION))}
        dismiss={(id) => { activities.dismiss(SESSION, id) }}
        t={t}
      />,
    )
    expect(view.container.childElementCount).toBe(0)
    expect(scrollIntoView).not.toHaveBeenCalled()

    let release: (() => void) | undefined
    act(() => {
      activities.track(SESSION, () => new Promise<void>((resolve) => { release = resolve }))
    })
    expect(screen.getByRole('status').textContent).toContain('正在拆分图层')
    expect(screen.queryByRole('button', { name: '关闭' })).toBeNull()
    expect(scrollIntoView).toHaveBeenCalledWith({ block: 'nearest' })

    await act(async () => {
      activities.track(SESSION, () => Promise.reject(new Error('供应商忙')))
      await Promise.resolve()
    })
    expect(screen.getByRole('alert').textContent).toContain('供应商忙')

    await act(async () => {
      // oxlint-disable-next-line typescript/prefer-promise-reject-errors -- a non-Error rejection is the empty failure text
      activities.track(SESSION, () => Promise.reject('nope'))
      await Promise.resolve()
    })
    expect(screen.getAllByRole('alert').some(node => node.textContent === '图层拆分失败')).toBe(true)

    const other = activities.storeFor('s2' as SessionId)
    expect(other).not.toBe(activities.storeFor(SESSION))
    expect(activities.storeFor(SESSION).getSnapshot()).toHaveLength(3)
    act(() => { activities.dismiss(SESSION, 1) })
    expect(activities.storeFor(SESSION).getSnapshot().some(item => item.id === 1)).toBe(true)
    fireEvent.click(screen.getAllByRole('button', { name: '关闭' })[0]!)
    expect(screen.queryByText('供应商忙')).toBeNull()
    await act(async () => { release?.() })
    await waitFor(() => { expect(screen.queryByRole('status')).toBeNull() })
    expect(view.container.childElementCount).toBeGreaterThan(0)
  })
})

describe('committed layer card', () => {
  const stack = {
    splitId: 'split-1' as Image2SplitId,
    source: image('sha256:source', 'source.png'),
    layers: [image('sha256:bg', 'bg.png'), image('sha256:fg')],
    provider: 'grsai' as const,
  }

  it('scrolls the stack into view and switches original, composite, and one layer', async () => {
    scrollIntoView.mockClear()
    const loadImage = vi.fn(async (ref: ImageAttachmentRef, variant: string) => `${variant}:${ref.attachmentId}`)
    render(<Image2LayerResult stack={stack} loadImage={loadImage} t={t} />)
    expect(scrollIntoView).toHaveBeenCalledWith({ block: 'nearest' })
    expect(screen.getByText('已拆出 2 个图层')).toBeTruthy()
    expect(screen.getByText('正在加载预览…')).toBeTruthy()
    const canvas = await screen.findByRole('img', { name: '叠放预览' })
    expect(canvas.querySelectorAll('img')).toHaveLength(2)

    fireEvent.click(screen.getByRole('button', { name: '原图' }))
    expect(screen.getByRole('img', { name: '原图' }).querySelector('img')?.getAttribute('src')).toBe('display:sha256:source')
    fireEvent.click(screen.getByRole('button', { name: '前景层 1' }))
    expect(screen.getByRole('img', { name: '前景层 1' }).querySelector('img')?.getAttribute('src')).toBe('display:sha256:fg')

    const download = screen.getByRole('button', { name: '下载当前层 PNG' })
    fireEvent.click(screen.getByRole('button', { name: '叠放预览' }))
    expect(screen.getByRole('button', { name: '下载当前层 PNG' })).toHaveProperty('disabled', true)
    fireEvent.click(screen.getByRole('button', { name: '下载当前层 PNG' }))
    expect(downloadPng).not.toHaveBeenCalled()

    fireEvent.click(screen.getByRole('button', { name: '背景层' }))
    fireEvent.click(screen.getByRole('button', { name: '下载当前层 PNG' }))
    await waitFor(() => {
      expect(downloadPng).toHaveBeenCalledWith('original:sha256:bg', 'bg.png', 'image/png')
    })
    fireEvent.click(screen.getByRole('button', { name: '前景层 1' }))
    fireEvent.click(screen.getByRole('button', { name: '下载当前层 PNG' }))
    await waitFor(() => {
      expect(downloadPng).toHaveBeenCalledWith('original:sha256:fg', 'layer.png', 'image/png')
    })

    downloadPng.mockRejectedValueOnce(new Error('save failed'))
    fireEvent.click(screen.getByRole('button', { name: '下载当前层 PNG' }))
    expect((await screen.findByRole('alert')).textContent).toContain('无法下载当前图层')
    fireEvent.click(screen.getByRole('button', { name: '原图' }))
    expect(screen.queryByRole('alert')).toBeNull()
    expect(download).toHaveProperty('disabled', true)
  })

  it('shows a preview failure and ignores a load that settles after the card is gone', async () => {
    const failing = vi.fn(async () => { throw new Error('missing') })
    render(<Image2LayerResult stack={stack} loadImage={failing} t={t} />)
    expect((await screen.findByRole('alert')).textContent).toContain('无法加载图层预览')

    let release: ((value: string) => void) | undefined
    const lateGate = new Promise<string>((resolve) => { release = resolve })
    const late = render(<Image2LayerResult stack={stack} loadImage={() => lateGate} t={t} />)
    late.unmount()
    await act(async () => { release?.('blob:late') })
    let fail: ((error: Error) => void) | undefined
    const failGate = new Promise<string>((_resolve, reject) => { fail = reject })
    const rejected = render(<Image2LayerResult stack={stack} loadImage={() => failGate} t={t} />)
    rejected.unmount()
    await act(async () => { fail?.(new Error('late')) })
  })
})

describe('homepage layer chip', () => {
  it('opens the file picker without taking focus, and publishes the chosen file', async () => {
    const focus = createSnapshotStore<string | null>('image2')
    const tasks: Array<Promise<void>> = []
    const commitLayers = vi.fn(async (_image: EncodedImageAttachment) => ({
      splitId: 'split-1' as Image2SplitId,
      source: image('sha256:up', 'up.png'),
      layers: [image('sha256:bg', 'bg.png')],
      provider: 'grsai' as const,
    }))
    const activations: Array<() => void> = []
    const click = vi.spyOn(HTMLInputElement.prototype, 'click').mockImplementation(() => undefined)
    const chipProps = {
      useToolFocus: bindSnapshotSelector(focus),
      registerActivation: (activate: () => void) => {
        activations.push(activate)
        return () => undefined
      },
      pickAttachments: () => undefined,
      startLayerSplit: (task: () => Promise<void>) => { tasks.push(task()) },
      commitLayers,
      t,
    } satisfies Pick<
      ComponentProps<typeof Image2LayerChip>,
      'useToolFocus' | 'registerActivation' | 'pickAttachments' | 'startLayerSplit' | 'commitLayers' | 't'
    >
    const view = render(<Image2LayerChip {...chipProps as ComponentProps<typeof Image2LayerChip>} />)
    expect(screen.queryByRole('button', { name: '上传图片拆分' })).toBeNull()
    activations.at(-1)?.()
    expect(click).not.toHaveBeenCalled()

    act(() => { focus.set(null) })
    const button = screen.getByRole('button', { name: '上传图片拆分' })
    expect(button.textContent).toContain('拆分图层')
    activations.at(-1)?.()
    expect(click).toHaveBeenCalledTimes(1)
    fireEvent.click(button)
    expect(click).toHaveBeenCalledTimes(2)

    const input = view.container.querySelector('input[type="file"]') as HTMLInputElement
    fireEvent.change(input, { target: { files: [] } })
    expect(tasks).toHaveLength(0)

    fireEvent.change(input, { target: { files: [file('note.txt', 'text/plain')] } })
    await expect(tasks[0]).rejects.toThrow('无法读取图片，请选择 PNG、JPG 或 WebP 文件。')

    fireEvent.change(input, { target: { files: [file('photo.png', 'image/png')] } })
    await tasks[1]
    const upload = commitLayers.mock.calls[0]?.[0]
    expect(upload?.mediaType).toBe('image/png')
    expect(upload?.name).toBe('photo.png')
    expect(typeof upload?.data === 'string' && upload.data.length > 0).toBe(true)
    click.mockRestore()
  })
})

describe('existing image tile', () => {
  it('starts a split from the tile without opening a dialog', async () => {
    const ref = image('sha256:tile', 'tile.png')
    const splitLayers = vi.fn()
    const slots: readonly Image2JobSlot[] = [{
      index: 0, status: 'succeeded', attempt: 1, image: ref,
    }]
    render(<Image2SlotGallery {...{
      slots,
      aspectRatio: '1:1',
      loadImage: vi.fn(async () => 'blob:tile'),
      onRetry: undefined,
      onUseAsReference: vi.fn(),
      split: { detectPanels: vi.fn(async () => []), splitPanels: vi.fn(async () => undefined) },
      splitLayers,
      selectionScope: 'job-1',
      t,
    }} />)
    fireEvent.click(await screen.findByRole('button', { name: '拆分图层：tile.png' }))
    expect(splitLayers).toHaveBeenCalledWith(ref)
    expect(screen.queryByRole('dialog')).toBeNull()
  })
})

describe('composer layer split', () => {
  it('tracks the homepage and tile attempts until the Host answers', async () => {
    const splitLayers = vi.fn()
    const register = vi.fn((_options: {
      name: string
      id?: string
      key?: string
      order?: number
      label?: () => string
      inject?: (sessionId: SessionId) => {
        splitLayers?: (image: ImageAttachmentRef) => void
        startLayerSplit?: (task: () => Promise<void>) => void
        commitLayers?: (image: ImageAttachmentRef) => Promise<unknown>
        hooks?: {
          layerSplits?: { getSnapshot: () => readonly { id: number; phase: string; message: string }[] }
        }
        dismiss?: (id: number) => void
        loadImage?: (image: ImageAttachmentRef, variant: string) => Promise<unknown>
      }
    }, _component: unknown) => () => undefined)
    applyComposer({
      slots: { inject: vi.fn((_name: string, callback: () => unknown) => callback()), register },
      uiConversation: { events: { register: vi.fn() } },
      conversation: {
        attachmentPresentation: { set: vi.fn() },
        toolFocus: { set: vi.fn(), storeFor: () => createSnapshotStore<string | null>(null) },
        toolPlaceholder: { set: vi.fn(), storeFor: () => createSnapshotStore<string | null>(null) },
        composerToolRoster: () => ({ getSnapshot: () => [], subscribe: () => () => undefined }),
        registerSubmitInterceptor: vi.fn(),
        serializeDraftAttachments: vi.fn(),
        releaseDraftAttachment: vi.fn(),
        releaseDraftAttachments: vi.fn(),
        resolveImage: vi.fn(),
        createDrafts: vi.fn(),
        resolveDraftAttachments: () => [],
        input: { for: vi.fn() },
      },
      effect: (start: () => unknown) => { start() },
      get: (name: string) => name === 'inputTriggers' ? { registerSource: () => () => undefined } : undefined,
      locale: { bind: () => t },
      remote: {
        $on: () => () => undefined,
        image2: { generate: vi.fn(), list: vi.fn(), setFavorite: vi.fn(), delete: vi.fn(), cancel: vi.fn(), splitLayers },
      },
      sessions: { scope: vi.fn() },
    } as never)

    const entry = (name: string, id?: string) => register.mock.calls
      .map(call => call[0])
      .find(options => options.name === name && (id === undefined || options.id === id))
    const chip = entry('conversation.input.left', 'image2-layer-split')
    const activity = entry('conversation.localActivity', 'image2-layer-split')
    const job = register.mock.calls.map(call => call[0]).find(options => options.key === 'image2-job')
    const layersNode = register.mock.calls.map(call => call[0]).find(options => options.key === 'image2-layers')
    expect(chip?.label?.()).toBe('拆分图层')
    expect(chip?.order).toBe(20)

    const rows = activity?.inject?.(SESSION)
    const elsewhere = activity?.inject?.('s2' as SessionId)
    expect(rows?.hooks?.layerSplits).not.toBe(elsewhere?.hooks?.layerSplits)
    expect(activity?.inject?.(SESSION)?.hooks?.layerSplits).toBe(rows?.hooks?.layerSplits)
    const snapshot = () => rows?.hooks?.layerSplits?.getSnapshot() ?? []
    const source = image('sha256:src', 'src.png')

    const held = deferred<{ ok: true; value: { ok: true; value: unknown } }>()
    splitLayers.mockImplementationOnce(() => held.promise)
    job?.inject?.(SESSION)?.splitLayers?.(source)
    expect(snapshot()).toEqual([{ id: 1, phase: 'pending', message: '' }])

    splitLayers.mockResolvedValueOnce({ ok: false, error: { code: 'remote-unavailable', message: ' down ' } })
    job?.inject?.(SESSION)?.splitLayers?.(source)
    await waitFor(() => {
      expect(snapshot()).toContainEqual({ id: 2, phase: 'failed', message: '操作失败：down' })
    })
    act(() => { rows?.dismiss?.(1) })
    expect(snapshot().some(item => item.id === 1 && item.phase === 'pending')).toBe(true)
    act(() => { rows?.dismiss?.(2) })
    expect(snapshot()).toEqual([{ id: 1, phase: 'pending', message: '' }])

    const committed = { splitId: 'split-1', source, layers: [source], provider: 'grsai' }
    held.resolve({ ok: true, value: { ok: true, value: committed } })
    await waitFor(() => { expect(snapshot()).toEqual([]) })

    splitLayers.mockResolvedValueOnce({ ok: true, value: { ok: true, value: committed } })
    await expect(chip?.inject?.(SESSION)?.commitLayers?.(source)).resolves.toMatchObject({ splitId: 'split-1' })

    splitLayers.mockResolvedValueOnce({
      ok: true, value: { ok: false, error: { code: 'layer-split-failed', message: '供应商忙' } },
    })
    job?.inject?.(SESSION)?.splitLayers?.(source)
    await waitFor(() => {
      expect(snapshot()).toContainEqual({ id: 3, phase: 'failed', message: '供应商忙' })
    })

    splitLayers.mockResolvedValueOnce({
      ok: true, value: { ok: false, error: { code: 'session-not-found' } },
    })
    chip?.inject?.(SESSION)?.startLayerSplit?.(async () => {
      await chip.inject?.(SESSION)?.commitLayers?.(source)
    })
    await waitFor(() => {
      expect(snapshot().some(item => item.message === '会话已失效，请刷新页面后重试')).toBe(true)
    })

    // oxlint-disable-next-line typescript/prefer-promise-reject-errors -- a non-Error rejection leaves the failure text empty
    chip?.inject?.(SESSION)?.startLayerSplit?.(() => Promise.reject('nope'))
    await waitFor(() => {
      expect(snapshot().some(item => item.phase === 'failed' && item.message === '')).toBe(true)
    })

    await layersNode?.inject?.(SESSION)?.loadImage?.(source, 'display')
  })
})

function deferred<T>(): { promise: Promise<T>; resolve: (value: T) => void } {
  let resolve: (value: T) => void = () => undefined
  const promise = new Promise<T>((settle) => { resolve = settle })
  return { promise, resolve }
}
