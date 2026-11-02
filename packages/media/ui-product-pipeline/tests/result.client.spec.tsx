// @vitest-environment jsdom
/** Replayed job outcomes expose failures and prepare only explicitly safe retries. */
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { SessionSeq, type SessionEvent } from '@deepseek-ai/dsh-session/types'
import {
  ConversationNodeAssembler, type ConversationViewDefinition, type ConversationViewNode,
} from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { DraftAttachmentId } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { TranslateNS } from '@deepseek-ai/dsh-client-ui-slots'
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
    render(<ProductResultCard node={cardNode()} prefillRetry={prefill} t={t} />)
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

  it('shows all completed only for an entirely successful settlement', () => {
    render(<ProductResultCard node={cardNode({ ...result, overall: 'succeeded',
      branches: [{ branch: 'main', status: 'succeeded', failedSources: [] }],
      main: { planned: 3, completed: 3, failed: [] } })} prefillRetry={() => 'filled'} t={t} />)
    expect(screen.getByText('全部完成')).toBeTruthy()
    expect(screen.queryByRole('button', { name: '重试失败主图' })).toBeNull()
  })

  it('withholds a retry action when every failure needs verification', () => {
    const unknown = result.main?.failed[1]
    if (unknown === undefined) throw new Error('expected an unconfirmed source fixture')
    render(<ProductResultCard node={cardNode({ ...result, overall: 'failed',
      main: { planned: 1, completed: 0, failed: [unknown] } })} prefillRetry={() => 'filled'} t={t} />)
    expect(screen.getByText('生成失败')).toBeTruthy()
    expect(screen.queryByRole('button', { name: '重试失败主图' })).toBeNull()
  })

  it('retains historical failure names without inventing counts or retry safety', () => {
    const { main: _main, ...legacy } = result
    render(<ProductResultCard node={cardNode(legacy)} prefillRetry={() => 'filled'} t={t} />)
    expect(screen.getByText('部分成功')).toBeTruthy()
    expect(screen.getByText('yellow-front.jpg')).toBeTruthy()
    expect(screen.queryByText(/已尝试/u)).toBeNull()
    expect(screen.queryByText(/主图成功/u)).toBeNull()
    expect(screen.queryByRole('button', { name: '重试失败主图' })).toBeNull()
  })

  it('reports an unrecorded attempt count and preserves an occupied draft', () => {
    const first = result.main?.failed[0]
    if (first === undefined) throw new Error('expected a failed source fixture')
    render(<ProductResultCard node={cardNode({ ...result, main: {
      planned: 1, completed: 0, failed: [{ ...first, attempts: null }],
    } })} prefillRetry={() => 'occupied'} t={t} />)
    expect(screen.getByText('尝试次数未记录')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '重试失败主图' }))
    expect(screen.getByRole('status').textContent).toBe('输入框已有草稿、附件或其他工具，请先处理后再重试')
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
