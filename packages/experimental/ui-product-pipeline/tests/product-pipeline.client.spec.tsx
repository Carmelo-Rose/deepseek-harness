// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ProductPipelineChip, type ProductPipelineChipProps } from '../src/client/ProductPipelineChip.tsx'
import { ProductPipelineDock, type ProductPipelineDockProps } from '../src/client/ProductPipelineDock.tsx'
import { ProductPipelineJobNode, type ProductPipelineJobNodeProps } from '../src/client/ProductPipelineJobNode.tsx'

type State = {
  active: boolean
  relativePath: string
  workflowId: string
  onlyMain: string
  onlySlots: string
  retryMain: boolean
}

function propsFor(state: State) {
  return {
    useStore: <T,>(selector: (value: State) => T): T => selector(state),
    actions: {
      setActive: vi.fn((_draft: State, active: boolean) => { state.active = active }),
      setRelativePath: vi.fn((_draft: State, relativePath: string) => { state.relativePath = relativePath }),
      setWorkflowId: vi.fn((_draft: State, workflowId: string) => { state.workflowId = workflowId }),
      setOnlyMain: vi.fn((_draft: State, onlyMain: string) => { state.onlyMain = onlyMain }),
      setOnlySlots: vi.fn((_draft: State, onlySlots: string) => { state.onlySlots = onlySlots }),
      setRetryMain: vi.fn((_draft: State, retryMain: boolean) => { state.retryMain = retryMain }),
    },
  }
}

afterEach(cleanup)

describe('ProductPipelineChip', () => {
  it('toggles the product-pipeline mode', () => {
    const state: State = {
      active: false, relativePath: '', workflowId: 'hat-62604171-v1',
      onlyMain: '', onlySlots: '', retryMain: false,
    }
    const props = propsFor(state)
    render(<ProductPipelineChip {...{
      ...props,
      registerSubmitInterceptor: vi.fn(() => () => undefined),
      start: vi.fn(),
    } as unknown as ProductPipelineChipProps} />)

    fireEvent.click(screen.getByRole('button', { name: '打开商品套图模式' }))
    expect(props.actions.setActive).toHaveBeenCalledWith(true)
  })

  it('intercepts an empty prompt with configured job inputs', async () => {
    const state: State = {
      active: true,
      relativePath: '2026-08/sku-001',
      workflowId: 'hat-62604171-v1',
      onlyMain: 'main-1, main-2',
      onlySlots: '04',
      retryMain: true,
    }
    const props = propsFor(state)
    const start = vi.fn(async () => undefined)
    let interceptor: ((request: { text: string; imageIds: readonly string[] }) => Promise<unknown>) | undefined
    render(<ProductPipelineChip {...{
      ...props,
      registerSubmitInterceptor: (next: typeof interceptor) => {
        interceptor = next
        return () => { interceptor = undefined }
      },
      start,
    } as unknown as ProductPipelineChipProps} />)

    await expect(interceptor?.({ text: '', imageIds: [] })).resolves.toEqual({ kind: 'success' })
    expect(start).toHaveBeenCalledWith({
      relativePath: '2026-08/sku-001',
      workflowId: 'hat-62604171-v1',
      onlyMain: ['main-1', 'main-2'],
      onlySlots: ['04'],
      retryMain: true,
    })
  })

  it('returns a Chinese validation error before the Remote is called', async () => {
    const state: State = {
      active: true, relativePath: '', workflowId: 'hat-62604171-v1',
      onlyMain: '', onlySlots: '', retryMain: false,
    }
    const props = propsFor(state)
    let interceptor: ((request: { text: string; imageIds: readonly string[] }) => Promise<unknown>) | undefined
    const start = vi.fn(async () => undefined)
    render(<ProductPipelineChip {...{
      ...props,
      registerSubmitInterceptor: (next: typeof interceptor) => {
        interceptor = next
        return () => undefined
      },
      start,
    } as unknown as ProductPipelineChipProps} />)

    await expect(interceptor?.({ text: '', imageIds: [] })).resolves.toEqual({
      kind: 'error', text: '请填写货号相对路径',
    })
    expect(start).not.toHaveBeenCalled()
  })
})

describe('ProductPipelineDock', () => {
  it('uses the default hat template when the manual template field is blank', async () => {
    const state: State = {
      active: true, relativePath: 'sku-002', workflowId: '',
      onlyMain: '', onlySlots: '', retryMain: false,
    }
    const props = propsFor(state)
    const start = vi.fn(async () => undefined)
    render(<ProductPipelineDock {...{
      sessionId: 'session-1',
      ...props,
      start,
    } as unknown as ProductPipelineDockProps} />)

    fireEvent.click(screen.getByRole('button', { name: '开始' }))
    await waitFor(() => expect(start).toHaveBeenCalledWith({
      relativePath: 'sku-002', workflowId: 'hat-62604171-v1',
    }))
  })
})

describe('ProductPipelineJobNode', () => {
  it('renders a terminal summary from the end event state', () => {
    render(<ProductPipelineJobNode {...{
      node: {
        key: 'job-node', kind: 'product-pipeline-job', id: 'job-1', target: 'chat',
        anchorSeq: 1, location: { kind: 'unresolved' }, visibility: 'visible',
        data: {
          jobId: 'job-1' as never,
          relativePath: 'sku-003',
          workflowId: 'hat-62604171-v1',
          status: 'succeeded',
          publishedRoot: '/detail/sku-003',
          failedSlotCount: 1,
        },
      },
    } as unknown as ProductPipelineJobNodeProps} />)

    expect(screen.getByText('商品套图：任务完成')).toBeTruthy()
    expect(screen.getByText('输出：/detail/sku-003')).toBeTruthy()
    expect(screen.getByText('失败槽：1')).toBeTruthy()
  })
})
