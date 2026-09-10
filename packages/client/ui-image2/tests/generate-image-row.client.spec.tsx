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
import type { ToolResultNode } from '@deepseek-ai/dsh-client-ui-conversation/client'
import { makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
// Export discipline: packages/client/AGENTS.md.
import { GenerateImageRow } from '../src/client/GenerateImageRow.tsx'
import { zh } from '../src/client/locales.ts'

afterEach(cleanup)

const t = makeTranslate(zh)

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
  call: { name: 'generate_image', argsRaw },
  content: [], isError: false, meta, subCalls: [], ...over,
})

const runningCall = (argsRaw: string) =>
  ({ callId: 'c1', name: 'generate_image', argsRaw, turn: 1, step: 1, time: 1_000, callView: null, subCalls: [] })

function rowProps(
  block: unknown,
  loadImage: (attachment: ImageAttachmentRef) => Promise<string> = vi.fn(async () => 'blob:image'),
): Parameters<typeof GenerateImageRow>[0] {
  return {
    callId: 'c1', toolName: 'generate_image', block, t, loadImage,
    openFile: vi.fn(),
    sessionId: 's1',
    useSessions: () => undefined,
  } as unknown as Parameters<typeof GenerateImageRow>[0]
}

const okMeta = (images: readonly ImageAttachmentRef[], failedSlots: readonly unknown[] = []) => ({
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
    // Actions stay in the DOM for hover / focus / ⋯; idle chrome is overlay, and
    // ⋯ sits outside the hover gate so idle taps reach it.
    expect(view.container.querySelectorAll('[data-image2-tile-chrome]')).toHaveLength(2)
    expect(view.container.querySelectorAll('[data-image2-tile-overflow]')).toHaveLength(2)
    expect(screen.getAllByText('下载', { selector: 'button' })).toHaveLength(2)
    expect(screen.getAllByRole('button', { name: '更多操作：生成图片' })).toHaveLength(2)
    expect(screen.queryByRole('button', { name: '查看原图', exact: true })).toBeNull()
    expect(screen.queryByText('作品 1')).toBeNull()
    expect(screen.queryByText('作品 2')).toBeNull()
    // Size stays in the DOM for hover / 「图片信息」, but is not a permanent label.
    expect(screen.getAllByText('64 × 64')).toHaveLength(2)
    expect(loadImage).toHaveBeenCalledTimes(2)
  })

  it('opens the lightbox from the overflow menu and Escape closes it', async () => {
    render(<GenerateImageRow {...rowProps(resultNode(ARGS, okMeta([image('sha256:a')])))} />)
    await waitFor(() => { expect(screen.getByRole('button', { name: '更多操作：生成图片' })).toBeTruthy() })
    fireEvent.click(screen.getByRole('button', { name: '更多操作：生成图片' }))
    fireEvent.click(screen.getByRole('menuitem', { name: '查看原图' }))
    expect(screen.getByRole('dialog')).toBeTruthy()
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('opens the lightbox from a direct click on the image', async () => {
    render(<GenerateImageRow {...rowProps(resultNode(ARGS, okMeta([image('sha256:a')])))} />)
    await waitFor(() => { expect(screen.getByRole('button', { name: '查看原图：生成图片' })).toBeTruthy() })
    const open = screen.getByRole('button', { name: '查看原图：生成图片' })
    expect(open.getAttribute('data-image2-open')).toBe('thumbnail')
    fireEvent.click(open)
    expect(screen.getByRole('dialog')).toBeTruthy()
  })

  it('reveals dimensions from the overflow image-info control', async () => {
    const view = render(<GenerateImageRow {...rowProps(resultNode(ARGS, okMeta([image('sha256:a')])))} />)
    await waitFor(() => { expect(screen.getByRole('button', { name: '更多操作：生成图片' })).toBeTruthy() })
    expect(view.container.querySelector('[data-info]')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '更多操作：生成图片' }))
    fireEvent.click(screen.getByRole('menuitem', { name: '图片信息' }))
    expect(view.container.querySelector('[data-info]')).not.toBeNull()
    expect(view.container.querySelector('[data-image2-meta="dimensions"]')).not.toBeNull()
    expect(screen.getByText('64 × 64')).toBeTruthy()
  })

  it('offers reload when the browser cannot display resolved image bytes', async () => {
    const loadImage = vi.fn(async () => 'blob:image')
    render(<GenerateImageRow {...rowProps(resultNode(ARGS, okMeta([image('sha256:a')])), loadImage)} />)
    fireEvent.error(await screen.findByAltText('生成图片'))
    fireEvent.click(screen.getByRole('button', { name: '加载失败，点击重试' }))
    await screen.findByAltText('生成图片')
    expect(loadImage).toHaveBeenCalledTimes(2)
  })

  it('the per-tile download triggers one anchor download of the loaded URL', async () => {
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
    try {
      render(<GenerateImageRow {...rowProps(resultNode(ARGS, okMeta([image('sha256:a', { name: 'cat.png' })])))} />)
      await waitFor(() => { expect(screen.getByRole('button', { name: '下载：cat.png' })).toBeTruthy() })
      fireEvent.click(screen.getByRole('button', { name: '下载：cat.png' }))
      expect(click).toHaveBeenCalledTimes(1)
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
    expect(screen.getByText('第一行\n第二行')).toBeTruthy()
    cleanup()
    render(<GenerateImageRow {...{
      ...rowProps(runningCall(JSON.stringify({ prompt: '' }))),
      inspect,
    }} />)
    expect(screen.getByText('{"prompt":""}')).toBeTruthy()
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
    expect(done.getAttribute('data-copied')).toBe('')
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

  it('downloads a jpeg with the jpg extension and ignores overflow open before the tile loads', async () => {
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
    const loadImage = vi.fn(async () => {
      await new Promise((resolve) => { setTimeout(resolve, 20) })
      return 'blob:jpeg'
    })
    try {
      render(<GenerateImageRow {...rowProps(resultNode(ARGS, okMeta([
        image('sha256:j', { mediaType: 'image/jpeg' }),
      ])), loadImage)} />)
      expect(screen.queryByRole('button', { name: '更多操作：生成图片' })).toBeNull()
      await waitFor(() => { expect(screen.getByRole('button', { name: '下载：生成图片' })).toBeTruthy() })
      fireEvent.click(screen.getByRole('button', { name: '下载：生成图片' }))
      const anchor = click.mock.instances.at(-1) as HTMLAnchorElement
      expect(anchor.download).toBe('生成图片-1.jpg')
    } finally {
      click.mockRestore()
    }
  })
})
