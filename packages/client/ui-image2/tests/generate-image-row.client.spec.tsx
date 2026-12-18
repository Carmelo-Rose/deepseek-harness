// @vitest-environment jsdom
/**
 * generate_image toolview acceptance: the summary row states (running, ok with
 * counts, partial, all-failed, error, stopped), the settled gallery (tile
 * loading with retry, lightbox preview, per-tile download), the failed-slot
 * list, and the malformed-meta fallbacks.
 */
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ImageAttachmentRef } from '@deepseek-ai/dsh-attachment'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import type {
  InputActions, InputState, StartedToolCall, TokenSpan, ToolResultNode,
} from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { StandardPropsOf } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { responsiveHooks, themeHooks,
  bindSnapshotSelector, contextMenuHook, makeTranslate, sessionSnapshot,
} from '@deepseek-ai/dsh-client-test-runtime'
// Export discipline: packages/client/AGENTS.md.
import { GenerateImageRow, type GenerateImageRowProps } from '../src/client/GenerateImageRow.tsx'
import { clearGallerySelection } from '../src/client/gallery-selection.ts'
import { galleryFromSnapshot } from '../src/client/meta.ts'
import { zh } from '../src/client/locales.ts'
import { PartialArguments } from '@deepseek-ai/dsh-util-values'

afterEach(() => {
  cleanup()
  clearGallerySelection()
  document.getElementById('image2-selection-dock-host')?.remove()
  vi.unstubAllGlobals()
})

/** Stands in for a viewport that never reaches the observed tile. */
class OffscreenObserver {
  observe(): void {}
  disconnect(): void {}
}

const t = makeTranslate(zh)

const SID = 's1' as SessionId

const INPUT_STATE: InputState = {
  draft: '', attachmentIds: [], draftRev: 0, phase: 'plain', occurrences: [], queue: [],
}

type ImageLoader = (attachment: ImageAttachmentRef, variant: string) => Promise<string>

/** Framework seat this surface never reads; a spec that starts reading it fails loudly. */
const unused = (): never => {
  throw new Error('framework seat unused by the generate_image row')
}

/** Framework seats of a session-scope slot component; this row reads none of them. */
const standard: StandardPropsOf<'tool.call.toolview'> = {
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

const ARGS = JSON.stringify({ prompt: '一只坐在窗台上的橘猫' })

const image = (id: string, over: Partial<ImageAttachmentRef> = {}): ImageAttachmentRef => ({
  attachmentId: id as ImageAttachmentRef['attachmentId'],
  mediaType: 'image/png',
  bytes: 3,
  width: 64,
  height: 64,
  ...over,
})

const resultNode = (argsRaw: string, meta: unknown, over?: Partial<ToolResultNode>): ToolResultNode => ({
  kind: 'tool-result', seq: 10, time: 2_000, callTime: 1_000, callId: 'c1',
  name: 'generate_image', args: PartialArguments.fromText(argsRaw),
  call: { name: 'generate_image', argsRaw },
  content: [], isError: false, meta, subCalls: [], ...over,
})

const runningCall = (argsRaw: string): StartedToolCall => (
  { callId: 'c1', name: 'generate_image', phase: 'start', args: PartialArguments.fromText(argsRaw), argsRaw, turn: 1, step: 1, time: 1_000, subCalls: [] }
)

function rowProps(
  block: StartedToolCall | ToolResultNode,
  loadImage: ImageLoader = vi.fn(async () => 'blob:image'),
  useAsReference: GenerateImageRowProps['useAsReference'] = vi.fn(async () => undefined),
): GenerateImageRowProps {
  return {
    ...standard,
    callId: 'c1', toolName: 'generate_image', t, loadImage, useAsReference,
    openFile: vi.fn(),
    useDisclosure: () => ({ expanded: false, setExpanded: () => undefined, toggle: () => undefined }),
    ...('kind' in block
      ? { phase: 'result' as const, block }
      : { phase: 'start' as const, block }),
  }
}

const okMeta = (
  images: readonly (ImageAttachmentRef & { readonly sourceIndex?: number })[],
  failedSlots: readonly unknown[] = [],
) => ({
  aspectRatio: '16:9',
  variants: images.length + failedSlots.length,
  images,
  failedSlots,
})

describe('GenerateImageRow', () => {
  it('running call shows the generating status without a gallery', () => {
    const view = render(<GenerateImageRow {...rowProps(runningCall(ARGS))} />)
    expect(screen.getByText('一只坐在窗台上的橘猫')).toBeTruthy()
    expect(screen.getByRole('status').textContent).toBe('生成中')
    expect(screen.getByText('图片正在生成，完成后会显示在这里。')).toBeTruthy()
    expect(view.container.querySelector('[data-state="running"]')).not.toBeNull()
    expect(view.container.querySelector('img')).toBeNull()
  })

  it('settled success shows the count status and one loaded tile per image', async () => {
    const loadImage = vi.fn(async (attachment: ImageAttachmentRef) => `blob:${attachment.attachmentId}`)
    const view = render(<GenerateImageRow {...rowProps(resultNode(ARGS, okMeta([image('sha256:a'), image('sha256:b')])), loadImage)} />)
    expect(screen.getByText('已生成 2/2 张 · 16:9')).toBeTruthy()
    expect(view.container.querySelector('[data-state="ok"]')).not.toBeNull()
    await waitFor(() => { expect(screen.getAllByAltText('生成图片')).toHaveLength(2) })
    // Direct actions stay in the DOM for hover, focus, and coarse pointers.
    expect(view.container.querySelectorAll('[data-image2-tile-chrome]')).toHaveLength(2)
    expect(view.container.querySelectorAll('[data-image2-tile-overflow]')).toHaveLength(0)
    expect(screen.getAllByRole('button', { name: '下载：生成图片' })).toHaveLength(2)
    expect(screen.getAllByRole('button', { name: '作为参考图继续生成：生成图片' })).toHaveLength(2)
    expect(screen.queryByRole('button', { name: '更多操作：生成图片' })).toBeNull()
    expect(screen.queryByRole('button', { name: '查看原图' })).toBeNull()
    expect(screen.queryByText('作品 1')).toBeNull()
    expect(screen.queryByText('作品 2')).toBeNull()
    // Size stays in the DOM for hover/focus, but is not a permanent label.
    expect(screen.getAllByText('64 × 64')).toHaveLength(2)
    expect(loadImage).toHaveBeenCalledTimes(2)
  })

  it('holds a tile read until the tile reaches the viewport', () => {
    vi.stubGlobal('IntersectionObserver', OffscreenObserver)
    const loadImage = vi.fn(async () => 'blob:never-asked')
    const view = render(<GenerateImageRow {...rowProps(resultNode(ARGS, okMeta([image('sha256:a')])), loadImage)} />)
    expect(loadImage).not.toHaveBeenCalled()
    expect(view.container.textContent).toContain('加载中')
  })

  it('leaves the tile alone when the stored image cannot be saved', async () => {
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
    try {
      const loadImage = vi.fn(async (_ref: ImageAttachmentRef, variant: string) => {
        if (variant === 'original') throw new Error('stored bytes gone')
        return 'blob:thumbnail'
      })
      render(<GenerateImageRow {...rowProps(resultNode(ARGS, okMeta([image('sha256:a')])), loadImage)} />)
      await waitFor(() => { expect(screen.getByRole('button', { name: '下载：生成图片' })).toBeTruthy() })
      fireEvent.click(screen.getByRole('button', { name: '下载：生成图片' }))
      await waitFor(() => { expect(loadImage).toHaveBeenCalledWith(expect.anything(), 'original') })
      expect(click).not.toHaveBeenCalled()
      expect(screen.getByAltText('生成图片')).toBeTruthy()
    } finally {
      click.mockRestore()
    }
  })

  it('shows the tile version in the lightbox when the stored image cannot be read', async () => {
    const loadImage = vi.fn(async (_ref: ImageAttachmentRef, variant: string) => {
      if (variant === 'original') throw new Error('stored bytes gone')
      return 'blob:thumbnail'
    })
    render(<GenerateImageRow {...rowProps(resultNode(ARGS, okMeta([image('sha256:a')])), loadImage)} />)
    await waitFor(() => { expect(screen.getByRole('button', { name: '查看原图：生成图片' })).toBeTruthy() })
    fireEvent.click(screen.getByRole('button', { name: '查看原图：生成图片' }))
    const dialog = screen.getByRole('dialog')
    await waitFor(() => { expect(loadImage).toHaveBeenCalledWith(expect.anything(), 'original') })
    expect(dialog.querySelector('img')?.getAttribute('src')).toBe('blob:thumbnail')
  })

  it('a long tile surfaces its own retry control when its bytes cannot be shown', async () => {
    const loadImage = vi.fn(async () => 'blob:long')
    const view = render(<GenerateImageRow {...rowProps(
      resultNode(ARGS, okMeta([image('sha256:long', { width: 100, height: 200 })])), loadImage,
    )} />)
    const tile = await screen.findByAltText('生成图片')
    expect(view.container.querySelector('[data-long]')).not.toBeNull()
    fireEvent.error(tile)
    expect(await screen.findByText('加载失败，点击重试')).toBeTruthy()
  })

  it('closes the lightbox from its close control', async () => {
    render(<GenerateImageRow {...rowProps(resultNode(ARGS, okMeta([image('sha256:a')]))) } />)
    await waitFor(() => { expect(screen.getByRole('button', { name: '查看原图：生成图片' })).toBeTruthy() })
    fireEvent.click(screen.getByRole('button', { name: '查看原图：生成图片' }))
    expect(screen.getByRole('dialog')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '关闭原图预览' }))
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('drops the lightbox when its frame leaves the gallery', async () => {
    const loadImage = vi.fn(async () => 'blob:image')
    const view = render(<GenerateImageRow {...rowProps(
      resultNode(ARGS, okMeta([image('sha256:a'), image('sha256:b')])), loadImage,
    )} />)
    await waitFor(() => { expect(screen.getAllByAltText('生成图片')).toHaveLength(2) })
    const opens = screen.getAllByRole('button', { name: '查看原图：生成图片' })
    expect(opens).toHaveLength(2)
    fireEvent.click(opens[1]!)
    expect(screen.getByRole('dialog')).toBeTruthy()
    // The open frame's index no longer exists: the cursor resets instead of
    // pointing past the shrunken gallery.
    view.rerender(<GenerateImageRow {...rowProps(resultNode(ARGS, okMeta([image('sha256:a')])), loadImage)} />)
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('keeps the open frame when a move-time tile read fails', async () => {
    let displays = 0
    const loadImage = vi.fn(async (_ref: ImageAttachmentRef, variant: string) => {
      if (variant === 'original') return 'blob:full'
      displays += 1
      if (displays > 3) throw new Error('move-time tile read gone')
      return 'blob:thumb'
    })
    render(<GenerateImageRow {...rowProps(
      resultNode(ARGS, okMeta([image('sha256:a'), image('sha256:b')])), loadImage,
    )} />)
    await waitFor(() => { expect(screen.getAllByRole('button', { name: '查看原图：生成图片' })).toHaveLength(2) })
    fireEvent.click(screen.getAllByRole('button', { name: '查看原图：生成图片' })[0]!)
    const dialog = screen.getByRole('dialog')
    await waitFor(() => { expect(dialog.querySelector('img')?.getAttribute('src')).toBe('blob:full') })
    fireEvent.click(screen.getByRole('button', { name: '下一张' }))
    // The failed tile re-read leaves no frame until the stored read lands;
    // the dialog returns once it does, so the frame is never stuck.
    await waitFor(() => {
      expect(screen.getByRole('dialog').querySelector('img')?.getAttribute('src')).toBe('blob:full')
    })
    expect(loadImage.mock.calls.filter(([_ref, variant]) => variant === 'display')).toHaveLength(4)
  })

  it('opens the lightbox from a direct click on the image', async () => {
    render(<GenerateImageRow {...rowProps(resultNode(ARGS, okMeta([image('sha256:a')])))} />)
    await waitFor(() => { expect(screen.getByRole('button', { name: '查看原图：生成图片' })).toBeTruthy() })
    const open = screen.getByRole('button', { name: '查看原图：生成图片' })
    expect(open.getAttribute('data-image2-open')).toBe('thumbnail')
    fireEvent.click(open)
    expect(screen.getByRole('dialog')).toBeTruthy()
  })

  it('offers reload when the browser cannot display resolved image bytes', async () => {
    const loadImage = vi.fn(async () => 'blob:image')
    render(<GenerateImageRow {...rowProps(resultNode(ARGS, okMeta([image('sha256:a')])), loadImage)} />)
    fireEvent.error(await screen.findByAltText('生成图片'))
    fireEvent.click(screen.getByRole('button', { name: '加载失败，点击重试' }))
    await screen.findByAltText('生成图片')
    expect(loadImage).toHaveBeenCalledTimes(2)
  })

  it('the per-tile download triggers one anchor download of the stored image', async () => {
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
    try {
      render(<GenerateImageRow {...rowProps(resultNode(ARGS, okMeta([image('sha256:a', { name: 'cat.png' })])))} />)
      await waitFor(() => { expect(screen.getByRole('button', { name: '下载：cat.png' })).toBeTruthy() })
      fireEvent.click(screen.getByRole('button', { name: '下载：cat.png' }))
      // Saving resolves the stored version first, so the anchor fires a tick later.
      await waitFor(() => { expect(click).toHaveBeenCalledTimes(1) })
      const anchor = click.mock.instances[0] as HTMLAnchorElement
      expect(anchor.href).toBe('blob:image')
      expect(anchor.download).toBe('cat.png')
    } finally {
      click.mockRestore()
    }
  })

  it('a failed load renders the retry tile and a retry re-invokes the loader', async () => {
    let failures = 0
    const loadImage = vi.fn(async () => {
      failures += 1
      if (failures === 1) throw new Error('gone')
      return 'blob:second'
    })
    render(<GenerateImageRow {...rowProps(resultNode(ARGS, okMeta([image('sha256:a')])), loadImage)} />)
    await waitFor(() => { expect(screen.getByText('加载失败，点击重试')).toBeTruthy() })
    fireEvent.click(screen.getByText('加载失败，点击重试'))
    await waitFor(() => { expect(screen.getByAltText('生成图片')).toBeTruthy() })
    expect(loadImage).toHaveBeenCalledTimes(2)
  })

  it('names a later success by its source image when an earlier one failed', async () => {
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
    try {
      render(<GenerateImageRow {...rowProps(resultNode(ARGS, {
        ...okMeta(
          [{ ...image('sha256:a'), sourceIndex: 0 }, { ...image('sha256:c'), sourceIndex: 2 }],
          [{ index: 1, error: '图片生成服务返回 HTTP 503' }],
        ),
        sources: [
          { sourceIndex: 0, state: 'succeeded' },
          { sourceIndex: 1, state: 'failed', error: '图片生成服务返回 HTTP 503' },
          { sourceIndex: 2, state: 'succeeded' },
        ],
      }))} />)
      await waitFor(() => { expect(screen.getByAltText('第 1 张')).toBeTruthy() })
      expect(screen.getByAltText('第 3 张')).toBeTruthy()
      expect(screen.queryByAltText('第 2 张')).toBeNull()
      expect(screen.getByText('第 2 张')).toBeTruthy()
      fireEvent.click(screen.getByRole('button', { name: '下载：第 3 张' }))
      await waitFor(() => { expect(click).toHaveBeenCalledTimes(1) })
      expect((click.mock.instances[0] as HTMLAnchorElement).download).toBe('生成图片-3.png')
    } finally {
      click.mockRestore()
    }
  })

  it('shows a source image that was not called on the existing failure row', async () => {
    render(<GenerateImageRow {...rowProps(resultNode(ARGS, {
      ...okMeta(
        [{ ...image('sha256:a'), sourceIndex: 0 }],
        [{ index: 1, error: '无法开始' }],
      ),
      sources: [
        { sourceIndex: 0, state: 'succeeded' },
        { sourceIndex: 1, state: 'failed', error: '无法开始' },
        { sourceIndex: 2, state: 'not-run' },
      ],
    }))} />)
    await waitFor(() => { expect(screen.getByAltText('第 1 张')).toBeTruthy() })
    expect(screen.getByText('第 2 张')).toBeTruthy()
    expect(screen.getByText('无法开始')).toBeTruthy()
    expect(screen.getByText('第 3 张')).toBeTruthy()
    expect(screen.getByText('未执行')).toBeTruthy()
    expect(screen.queryByRole('button', { name: '未执行' })).toBeNull()
  })

  it('partial failure keeps the ok gallery and lists each failed slot', async () => {
    const view = render(<GenerateImageRow {...rowProps(resultNode(ARGS, okMeta(
      [image('sha256:a')],
      [{ index: 1, error: '图片生成服务返回 HTTP 503' }, { index: 2, error: '图片生成任务超时' }],
    )))} />)
    expect(screen.getByText('部分失败')).toBeTruthy()
    expect(view.container.querySelector('[data-state="partial"]')).not.toBeNull()
    await waitFor(() => { expect(screen.getByAltText('生成图片')).toBeTruthy() })
    expect(screen.getByText('第 2 张')).toBeTruthy()
    expect(screen.getByText('图片生成服务返回 HTTP 503')).toBeTruthy()
    expect(screen.getByText('第 3 张')).toBeTruthy()
    expect(screen.getByText('图片生成任务超时')).toBeTruthy()
  })

  it('a failed slot shows its vendor/local source tag and an expandable raw detail', async () => {
    render(<GenerateImageRow {...rowProps(resultNode(ARGS, okMeta(
      [image('sha256:a')],
      [
        {
          index: 1,
          error: '内容被供应商安全策略拦截，请调整描述后重试',
          errorSource: 'vendor',
          errorDetail: 'Your request has been blocked for safety reasons.',
        },
        { index: 2, error: '图片下载失败：内容为空', errorSource: 'local' },
      ],
    )))} />)
    expect(screen.getByText('供应商问题')).toBeTruthy()
    expect(screen.getByText('项目问题')).toBeTruthy()
    // Raw vendor text stays collapsed until asked for.
    expect(screen.queryByText('Your request has been blocked for safety reasons.')).toBeNull()
    // Only the vendor failure carries a detail to expand.
    expect(screen.getAllByRole('button', { name: '查看原始报错' })).toHaveLength(1)
    fireEvent.click(screen.getByRole('button', { name: '查看原始报错' }))
    expect(screen.getByText('Your request has been blocked for safety reasons.')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '收起' }))
    expect(screen.queryByText('Your request has been blocked for safety reasons.')).toBeNull()
  })

  it('zero committed images reads as all-failed', () => {
    const view = render(<GenerateImageRow {...rowProps(resultNode(ARGS, okMeta([], [
      { index: 0, error: '已停止，未再重试' },
    ])))} />)
    expect(screen.getByText('全部失败')).toBeTruthy()
    expect(view.container.querySelector('[data-state="failed"]')).not.toBeNull()
  })

  it('an error result keeps the error row without a gallery', () => {
    const view = render(<GenerateImageRow {...rowProps(resultNode(ARGS, okMeta([image('sha256:a')]), {
      isError: true, error: { name: 'ToolError', code: 'FAILED' },
    }))} />)
    expect(view.container.querySelector('[data-state="error"]')).not.toBeNull()
    expect(screen.getByRole('status').textContent).toBe('生成失败')
    expect(view.container.querySelector('img')).toBeNull()
  })

  it('an interrupted result reads as stopped', () => {
    const view = render(<GenerateImageRow {...rowProps(resultNode(ARGS, null, {
      isError: true, error: { name: 'Interrupted', code: 'interrupted' },
    }))} />)
    expect(view.container.querySelector('[data-state="stopped"]')).not.toBeNull()
    expect(screen.getByRole('status').textContent).toBe('已停止')
    expect(screen.getByText('本次生成已停止。你可以调整描述后重新发送。')).toBeTruthy()
  })

  it.each([
    { label: 'no meta', meta: null },
    { label: 'non-object meta', meta: 'oops' },
    { label: 'meta without images or failures', meta: { aspectRatio: '1:1', variants: 1 } },
    { label: 'invalid image entries', meta: { images: [{ attachmentId: 5 }, 'x', { attachmentId: '', mediaType: 'image/png', bytes: 1, width: 1, height: 1 }, { attachmentId: 'a', mediaType: 'image/svg', bytes: 1, width: 1, height: 1 }], failedSlots: [] } },
    { label: 'invalid failure entries', meta: { images: [], failedSlots: [{ index: 'a' }, 'x'] } },
    { label: 'non-numeric dimensions', meta: { images: [{ attachmentId: 'a', mediaType: 'image/png', bytes: '3', width: 1, height: 1 }], failedSlots: [] } },
    { label: 'numeric ratio string variants', meta: { images: [{ attachmentId: 'sha256:a', mediaType: 'image/png', bytes: 3, width: 1, height: 1 }], aspectRatio: 1, variants: '2' } },
  ])('settled call with $label renders the bare ok row', ({ meta }) => {
    const view = render(<GenerateImageRow {...rowProps(resultNode(ARGS, meta))} />)
    expect(view.container.querySelector('[data-state="ok"]')).not.toBeNull()
    expect(view.container.querySelector('img')).toBeNull()
    expect(screen.getByText('一只坐在窗台上的橘猫')).toBeTruthy()
  })

  it('a non-JSON running summary falls back to the raw args head', () => {
    render(<GenerateImageRow {...rowProps(runningCall('partial json'))} />)
    expect(screen.getByText('partial json')).toBeTruthy()
  })

  it('uses the first line of a multiline prompt and the inspect control', () => {
    const inspect = vi.fn()
    render(<GenerateImageRow {...rowProps(
      resultNode(JSON.stringify({ prompt: '第一行\n第二行' }), okMeta([image('sha256:a')])),
    )} />)
    expect(screen.getByText('第一行')).toBeTruthy()
    expect(screen.queryByText('第一行\n第二行')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '展开提示词' }))
    expect(screen.getByText((_content, element) => (
      element?.tagName === 'P' && element.textContent === '第一行\n第二行'
    ))).toBeTruthy()
    cleanup()
    render(<GenerateImageRow {...{
      ...rowProps(runningCall(JSON.stringify({ prompt: '' }))),
      inspect,
    }} />)
    // Empty prompt in well-formed JSON falls back to the localized row title.
    expect(screen.getByText('生成图片')).toBeTruthy()
    expect(screen.queryByText('{"prompt":""}')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '检查' }))
    expect(inspect).toHaveBeenCalledOnce()
    cleanup()
    render(<GenerateImageRow {...rowProps(runningCall('line one\nline two'))} />)
    expect(screen.getByText('line one')).toBeTruthy()
  })

  it('copies the full prompt from the batch header and shows a checkmark', async () => {
    const writeText = vi.fn(async () => undefined)
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    })
    render(<GenerateImageRow {...rowProps(
      resultNode(JSON.stringify({ prompt: '可复制提示\n第二行' }), okMeta([image('sha256:a')])),
    )} />)
    const copy = screen.getByRole('button', { name: '复制提示词' })
    fireEvent.click(copy)
    await waitFor(() => { expect(writeText).toHaveBeenCalledWith('可复制提示\n第二行') })
    await waitFor(() => { expect(screen.getByRole('button', { name: '已复制' })).toBeTruthy() })
    const done = screen.getByRole('button', { name: '已复制' })
    expect(done.getAttribute('data-copied')).toBe('true')
    expect(done.getAttribute('data-image2-copy')).toBe('done')
  })

  it('a settled call without argsRaw still renders the row', () => {
    const view = render(<GenerateImageRow {...rowProps(resultNode(ARGS, null, {
      call: { name: 'generate_image', argsRaw: undefined as never },
    }))} />)
    expect(view.container.querySelector('[data-state="ok"]')).not.toBeNull()
  })

  it('unmounting during a failed load does not retry after dispose', async () => {
    let rejectLoad: ((error: Error) => void) | undefined
    const loadImage = vi.fn(() => new Promise<string>((_resolve, reject) => { rejectLoad = reject }))
    const view = render(<GenerateImageRow {...rowProps(resultNode(ARGS, okMeta([image('sha256:a')])), loadImage)} />)
    view.unmount()
    rejectLoad?.(new Error('gone'))
    await Promise.resolve()
  })

  it('downloads a jpeg with the jpg extension after the tile loads', async () => {
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
    const loadImage = vi.fn(async () => {
      await new Promise((resolve) => { setTimeout(resolve, 20) })
      return 'blob:jpeg'
    })
    try {
      render(<GenerateImageRow {...rowProps(resultNode(ARGS, okMeta([
        image('sha256:j', { mediaType: 'image/jpeg' }),
      ])), loadImage)} />)
      await waitFor(() => { expect(screen.getByRole('button', { name: '下载：生成图片' })).toBeTruthy() })
      fireEvent.click(screen.getByRole('button', { name: '下载：生成图片' }))
      await waitFor(() => { expect(click).toHaveBeenCalled() })
      const anchor = click.mock.instances.at(-1) as HTMLAnchorElement
      expect(anchor.download).toBe('生成图片-1.jpg')
    } finally {
      click.mockRestore()
    }
  })
})

describe('galleryFromSnapshot', () => {
  it('carries a failed slot error source and detail into the gallery row', () => {
    const gallery = galleryFromSnapshot({
      slots: [
        { index: 0, status: 'succeeded', attempt: 1, image: image('a') },
        { index: 1, status: 'failed', attempt: 1, error: '拦截', errorSource: 'vendor', errorDetail: 'raw' },
      ],
      succeeded: 1, failed: 1, stopped: false, model: 'gpt-image-2.5',
    }, '16:9')
    expect(gallery).toEqual({
      aspectRatio: '16:9',
      variants: 2,
      images: [image('a')],
      failedSlots: [{ index: 1, error: '拦截', errorSource: 'vendor', errorDetail: 'raw' }],
    })
  })

  it('omits the optional error fields a slot did not carry', () => {
    const gallery = galleryFromSnapshot({
      slots: [{ index: 0, status: 'failed', attempt: 1, error: '503' }],
      succeeded: 0, failed: 1, stopped: false, model: 'gpt-image-2.5',
    }, '1:1')
    expect(gallery?.failedSlots).toEqual([{ index: 0, error: '503' }])
  })

  it('keeps a local source and drops a quota marker from the gallery row', () => {
    const gallery = galleryFromSnapshot({
      slots: [
        { index: 0, status: 'failed', attempt: 1, error: '下载失败', errorSource: 'local' },
        { index: 1, status: 'failed', attempt: 0, error: '生成失败：服务商报错，请稍后再试', errorSource: 'quota' },
      ],
      succeeded: 0, failed: 2, stopped: false, model: 'gpt-image-2.5',
    }, '1:1')
    expect(gallery?.failedSlots).toEqual([
      { index: 0, error: '下载失败', errorSource: 'local' },
      { index: 1, error: '生成失败：服务商报错，请稍后再试' },
    ])
    expect(gallery?.failedSlots[1]?.error).not.toMatch(/\d/)
    expect(gallery?.failedSlots[1]?.error).not.toContain('额度')
  })
})
