// @vitest-environment jsdom
/** Replayed job outcomes expose failures and prepare only explicitly safe retries. */
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { SessionSeq, type SessionEvent } from '@deepseek-ai/dsh-session/types'
import {
  ConversationNodeAssembler, type ConversationViewDefinition, type ConversationViewNode,
} from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { DraftAttachmentId } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { TranslateNS } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { ProductPipelineJobId, ProductPipelineJobSettledEventData } from '@deepseek-ai/dsh-product-pipeline/types'
import { ProductResultCard } from '../src/client/ProductResultCard.tsx'
import { productResultDefinition } from '../src/client/result-definition.ts'
import { prefillProductRetry } from '../src/client/retry.ts'
import { zh } from '../src/client/locales.ts'

const templates: Readonly<Record<string, string>> = zh
const t: TranslateNS<'productPipeline'> = (key, params) => {
  const template = templates[key] ?? key
  if (params === undefined) return template
  return template.replace(/\{(\w+)\}/gu, (whole, name: string) => {
    const value = params[name]
    return typeof value === 'string' || typeof value === 'number' ? `${value}` : whole
  })
}

const result: ProductPipelineJobSettledEventData = {
  jobId: 'product-set-test' as ProductPipelineJobId, relativePath: 'brand/originals/hat', mainBackend: 'cloud',
  overall: 'partial-success', branches: [
    { branch: 'main', status: 'failed', failedSources: ['yellow-front.jpg', 'blue-side.jpg'] },
    { branch: 'sku', status: 'succeeded', failedSources: [] },
    { branch: 'images', status: 'not-selected', failedSources: [] },
  ], publishedFiles: ['主图/rear.png', 'SKU/SKU1.png'], error: null,
  main: { planned: 3, completed: 1, failed: [
    { stem: 'yellow-front', name: 'yellow-front.jpg', attempts: 3,
      reasonCode: 'generation-failed', reason: 'generate failed', retryable: true },
    { stem: 'blue-side', name: 'blue-side.jpg', attempts: 1,
      reasonCode: 'submission-outcome-unknown', reason: 'acceptance unknown', retryable: false },
  ] },
}

const directory = 'Z:\\详情页\\hat-AI'
const previewActions = {
  readPreview: async () => ({ directory, files: result.publishedFiles }),
  previewHref: (relativePath: string, file: string) => `api/product-pipeline/preview?${new URLSearchParams({ relativePath, file })}`,
}

function cardNode(data = result): Parameters<typeof ProductResultCard>[0]['node'] {
  return { key: 'product-card', id: data.jobId, kind: 'product-pipeline-result', target: 'chat', anchorSeq: 1,
    location: { kind: 'session' }, visibility: 'visible', data }
}

function conversation() {
  const view: ConversationViewDefinition<ConversationViewNode, readonly ConversationViewNode[]> = {
    target: 'chat', create: () => {
      let current: readonly ConversationViewNode[] = []
      return { empty: current, replace: ({ nodes }) => { current = nodes; return current },
        apply: ({ upserts }) => {
          const nodes = new Map(current.map(node => [node.key, node]))
          for (const node of upserts) nodes.set(node.key, node)
          current = [...nodes.values()]
          return current
        } }
    },
  }
  const assembler = new ConversationNodeAssembler(
    { entries: () => [productResultDefinition], fallbackEntry: () => undefined }, { entries: () => [view] },
  )
  assembler.activateTarget('chat')
  return assembler
}

afterEach(() => { cleanup(); vi.restoreAllMocks() })

describe('product result card', () => {
  it('shows partial success, exact counts, attempts, and unconfirmed acceptance without a model response', () => {
    const prefill = vi.fn(() => 'filled' as const)
    render(<ProductResultCard {...previewActions} node={cardNode()} prefillRetry={prefill} t={t} />)
    fireEvent.click(screen.getByText('部分成功'))
    expect(screen.getByText('部分成功')).toBeTruthy()
    expect(screen.queryByText('全部完成')).toBeNull()
    expect(screen.getByText('主图成功 1/3 张')).toBeTruthy()
    expect(screen.getByText('yellow-front.jpg')).toBeTruthy()
    expect(screen.getByText('已尝试 3 次')).toBeTruthy()
    expect(screen.getByText('接单结果尚未确认，请先核查原任务')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '重试失败主图' }))
    expect(prefill).toHaveBeenCalledWith('请制作商品套图：brand/originals/hat\n生成范围：仅主图（range=main）\n'
      + '仅重试以下失败主图（onlyMain=["yellow-front"]），保留已成功图片，不生成 SKU 或详情图。')
    expect(screen.getByRole('status').textContent).toBe('已填入输入框，请检查后发送')
  })

  it('shows only the published path and actions for a successful settlement', async () => {
    render(<ProductResultCard {...previewActions} node={cardNode({ ...result, overall: 'succeeded',
      branches: [{ branch: 'main', status: 'succeeded', failedSources: [] }],
      main: { planned: 3, completed: 3, failed: [] } })} prefillRetry={() => 'filled'} t={t} />)
    expect(await screen.findByText(directory)).toBeTruthy()
    expect(screen.queryByText('全部完成')).toBeNull()
    expect(screen.queryByText(/主图成功/u)).toBeNull()
    expect(screen.queryByRole('button', { name: '重试失败主图' })).toBeNull()
    expect(screen.getByRole('button', { name: '复制路径' })).toBeTruthy()
    expect(screen.getByRole('button', { name: '预览效果' })).toBeTruthy()
  })

  it('withholds a retry action when every failure needs verification', () => {
    const unknown = result.main?.failed[1]
    if (unknown === undefined) throw new Error('expected an unconfirmed source fixture')
    render(<ProductResultCard {...previewActions} node={cardNode({ ...result, overall: 'failed',
      main: { planned: 1, completed: 0, failed: [unknown] } })} prefillRetry={() => 'filled'} t={t} />)
    expect(screen.getByText('生成失败')).toBeTruthy()
    expect(screen.queryByRole('button', { name: '重试失败主图' })).toBeNull()
  })

  it('retains historical failure names without inventing counts or retry safety', () => {
    const { main: _main, ...legacy } = result
    render(<ProductResultCard {...previewActions} node={cardNode(legacy)} prefillRetry={() => 'filled'} t={t} />)
    fireEvent.click(screen.getByText('部分成功'))
    expect(screen.getByText('部分成功')).toBeTruthy()
    expect(screen.getByText('yellow-front.jpg')).toBeTruthy()
    expect(screen.queryByText(/已尝试/u)).toBeNull()
    expect(screen.queryByText(/主图成功/u)).toBeNull()
    expect(screen.queryByRole('button', { name: '重试失败主图' })).toBeNull()
  })

  it('reports an unrecorded attempt count and preserves an occupied draft', () => {
    const first = result.main?.failed[0]
    if (first === undefined) throw new Error('expected a failed source fixture')
    render(<ProductResultCard {...previewActions} node={cardNode({ ...result, main: {
      planned: 1, completed: 0, failed: [{ ...first, attempts: null }],
    } })} prefillRetry={() => 'occupied'} t={t} />)
    fireEvent.click(screen.getByText('部分成功'))
    expect(screen.getByText('尝试次数未记录')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '重试失败主图' }))
    expect(screen.getByRole('status').textContent).toBe('输入框已有草稿、附件或其他工具，请先处理后再重试')
  })
})

describe('published image preview', () => {
  it('pages images with arrows and thumbnails, closes with Escape, and restores focus', async () => {
    render(<ProductResultCard {...previewActions} node={cardNode()} prefillRetry={() => 'filled'} t={t} />)
    await screen.findByText(directory)
    const opener = screen.getByRole('button', { name: '预览效果' })
    opener.focus()
    fireEvent.click(opener)
    const dialog = screen.getByRole('dialog', { name: '预览效果' })
    expect(within(dialog).getByRole('img', { name: '主图/rear.png' }).getAttribute('src'))
      .toBe(previewActions.previewHref(result.relativePath, '主图/rear.png') + '&display=1')
    fireEvent.keyDown(window, { key: 'ArrowRight' })
    expect(within(dialog).getByRole('img', { name: 'SKU/SKU1.png' })).toBeTruthy()
    expect(within(dialog).getByText('第 2 / 共 2 张')).toBeTruthy()
    fireEvent.click(within(dialog).getByRole('button', { name: '第 1 张' }))
    fireEvent.click(within(dialog).getByRole('button', { name: '上一张' }))
    expect(within(dialog).getByRole('img', { name: 'SKU/SKU1.png' })).toBeTruthy()
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(document.activeElement).toBe(opener)
  })

  it('copies the absolute output path and keeps a failed image inside the preview', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } })
    render(<ProductResultCard {...previewActions} node={cardNode()} prefillRetry={() => 'filled'} t={t} />)
    await screen.findByText(directory)
    fireEvent.click(screen.getByRole('button', { name: '复制路径' }))
    await waitFor(() => { expect(writeText).toHaveBeenCalledWith(directory) })
    expect(await screen.findByRole('button', { name: '已复制' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '预览效果' }))
    const dialog = screen.getByRole('dialog', { name: '预览效果' })
    fireEvent.error(within(dialog).getByRole('img', { name: '主图/rear.png' }))
    const thumb = within(dialog).getByRole('button', { name: '第 1 张' }).querySelector('img')
    if (thumb === null) throw new Error('expected a thumbnail image')
    fireEvent.error(thumb)
    expect(screen.getByRole('dialog', { name: '预览效果' })).toBeTruthy()
    expect(screen.queryByText('成品暂时无法读取')).toBeNull()
    expect(screen.getByText(directory)).toBeTruthy()
    fireEvent.click(within(dialog).getByRole('button', { name: '第 2 张' }))
    expect(within(dialog).getByRole('img', { name: 'SKU/SKU1.png' })).toBeTruthy()
    expect(screen.getByRole('button', { name: '预览效果' }).hasAttribute('disabled')).toBe(false)
  })

  it('keeps unrelated published files out of a single-image preview', async () => {
    render(<ProductResultCard {...previewActions} node={cardNode({ ...result, publishedFiles: ['主图/rear.png'] })}
      prefillRetry={() => 'filled'} t={t} />)
    await screen.findByText(directory)
    fireEvent.click(screen.getByRole('button', { name: '预览效果' }))
    expect(screen.getByRole('img', { name: '主图/rear.png' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: '下一张' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '关闭预览' }))
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('reports an unavailable preview and reloads it without resubmitting generation', async () => {
    const readPreview = vi.fn().mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValue({ directory, files: result.publishedFiles })
    const prefill = vi.fn(() => 'filled' as const)
    render(<ProductResultCard {...previewActions} readPreview={readPreview} node={cardNode()} prefillRetry={prefill} t={t} />)
    expect(await screen.findByText('成品暂时无法读取')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: /^重试$/u }))
    expect(await screen.findByText(directory)).toBeTruthy()
    expect(screen.queryByText('成品暂时无法读取')).toBeNull()
    expect(prefill).not.toHaveBeenCalled()
  })

  it('does not offer previews for missing files or read outputs for a failed unpublished job', async () => {
    const readPreview = vi.fn().mockResolvedValue({ directory, files: [] })
    const view = render(<ProductResultCard {...previewActions} readPreview={readPreview} node={cardNode()}
      prefillRetry={() => 'filled'} t={t} />)
    expect(await screen.findByText('暂无可预览图片')).toBeTruthy()
    expect(screen.getByRole('button', { name: '预览效果' }).hasAttribute('disabled')).toBe(true)
    view.unmount()
    readPreview.mockClear()
    render(<ProductResultCard {...previewActions} readPreview={readPreview}
      node={cardNode({ ...result, publishedFiles: [], overall: 'failed' })} prefillRetry={() => 'filled'} t={t} />)
    expect(readPreview).not.toHaveBeenCalled()
    expect(screen.queryByRole('button', { name: '预览效果' })).toBeNull()
  })

  it('cancels a pending read when the result leaves the page', async () => {
    let resolve: ((value: Awaited<ReturnType<typeof previewActions.readPreview>>) => void) | undefined
    let signal: AbortSignal | undefined
    const readPreview = (_path: string, abort: AbortSignal) => {
      signal = abort
      return new Promise<Awaited<ReturnType<typeof previewActions.readPreview>>>((done) => { resolve = done })
    }
    const view = render(<ProductResultCard {...previewActions} readPreview={readPreview} node={cardNode()}
      prefillRetry={() => 'filled'} t={t} />)
    view.unmount()
    expect(signal?.aborted).toBe(true)
    await act(async () => { resolve?.({ directory, files: result.publishedFiles }) })
    expect(screen.queryByRole('dialog')).toBeNull()
  })
})

describe('manual retry composer protection', () => {
  it('fills the empty composer while the product-set mode remains active', () => {
    const input = { setDraft: vi.fn(), focus: vi.fn() }
    expect(prefillProductRetry({ draft: '', attachmentIds: [], phase: 'plain' }, 'product-pipeline', 'retry', input)).toBe('filled')
    expect(input.setDraft).toHaveBeenCalledWith('retry')
  })

  it('fills an empty composer without submitting a job', () => {
    const input = { setDraft: vi.fn(), focus: vi.fn() }
    expect(prefillProductRetry({ draft: '', attachmentIds: [], phase: 'plain' }, null, 'retry', input)).toBe('filled')
    expect(input.setDraft).toHaveBeenCalledWith('retry')
    expect(input.focus).toHaveBeenCalledOnce()
  })

  it('retains drafts, attachments, pending selections, and another focused tool', () => {
    const input = { setDraft: vi.fn(), focus: vi.fn() }
    const blank = { draft: '', attachmentIds: [], phase: 'plain' as const }
    expect(prefillProductRetry({ ...blank, draft: 'my draft' }, null, 'retry', input)).toBe('occupied')
    expect(prefillProductRetry({ ...blank, attachmentIds: ['file' as DraftAttachmentId] }, null, 'retry', input)).toBe('occupied')
    expect(prefillProductRetry({ ...blank, phase: 'adjudicating' }, null, 'retry', input)).toBe('occupied')
    expect(prefillProductRetry(blank, 'product-compliance', 'retry', input)).toBe('occupied')
    expect(input.setDraft).not.toHaveBeenCalled()
  })
})

describe('durable product result replay', () => {
  it('renders the persisted settlement without a start event or closing assistant prose', () => {
    const assembler = conversation()
    const event: SessionEvent<'productPipeline/job-settled'> = {
      type: 'productPipeline/job-settled', seq: SessionSeq(4), time: 4, data: result,
    }
    assembler.replaceWindow([{ type: 'event', event }], false)
    assembler.flush()
    expect(assembler.snapshot('chat')).toMatchObject([{
      kind: 'product-pipeline-result', id: result.jobId, anchorSeq: 4, data: result,
    }])
  })
})

it('opens the colour picker on demand and submits only the displayed file', async () => {
  const readColors = vi.fn(async () => ({ version: 'v', colors: [{ id: 'c', name: 'cream', thumbnail: 'photo' }], pages: [], frames: [] }))
  const redo = vi.fn(async () => {})
  render(<ProductResultCard {...previewActions} node={cardNode()} prefillRetry={() => 'filled'} t={t} readColors={readColors} redo={redo} />)
  fireEvent.click(await screen.findByRole('button', { name: '预览效果' }))
  expect(readColors).not.toHaveBeenCalled()
  fireEvent.click(await screen.findByRole('button', { name: '更多操作' }))
  fireEvent.click(screen.getByText('指定颜色重做'))
  fireEvent.click(await screen.findByRole('button', { name: 'cream' }))
  fireEvent.click(screen.getByText('只重做当前图片'))
  await screen.findByText('已提交单张重做')
  expect(redo).toHaveBeenCalledWith(result.relativePath, result.jobId, '主图/rear.png',
    { version: 'v', overrides: [{ target: 'main:rear', color: 'c' }] })
})
