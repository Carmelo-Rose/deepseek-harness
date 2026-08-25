// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('@deepseek-ai/dsh-experimental-product-pipeline/remote', () => ({ default: {} }))

import { ProductPipelineChip, type ProductPipelineChipProps } from '../src/client/ProductPipelineChip.tsx'
import { ProductPipelineDock, type ProductPipelineDockProps } from '../src/client/ProductPipelineDock.tsx'
import { ProductPipelineJobNode, type ProductPipelineJobNodeProps } from '../src/client/ProductPipelineJobNode.tsx'
import { apply, inject } from '../src/client/index.ts'
import type { ProductPipelineJobChatData } from '../src/client/product-pipeline-job-definition.ts'
import type {} from '../src/client/product-pipeline-job-definition.ts'
import { createProductPipelineStore } from '../src/client/store.ts'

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
      setActive: vi.fn((active: boolean) => { state.active = active }),
      setRelativePath: vi.fn((relativePath: string) => { state.relativePath = relativePath }),
      setWorkflowId: vi.fn((workflowId: string) => { state.workflowId = workflowId }),
      setOnlyMain: vi.fn((onlyMain: string) => { state.onlyMain = onlyMain }),
      setOnlySlots: vi.fn((onlySlots: string) => { state.onlySlots = onlySlots }),
      setRetryMain: vi.fn((retryMain: boolean) => { state.retryMain = retryMain }),
    },
  }
}

function jobNodeProps(options: {
  readonly data?: Partial<ProductPipelineJobChatData>
  readonly omitPublishedRoot?: boolean
  readonly omitFailedSlotCount?: boolean
  readonly isLoopback?: boolean
  readonly canOpenPath?: boolean
  readonly openOutputFolder?: (path: string) => Promise<void>
  readonly copyPath?: (path: string) => Promise<void>
} = {}): ProductPipelineJobNodeProps {
  const data = {
    jobId: 'job-1' as never,
    relativePath: 'sku-003',
    workflowId: 'hat-62604171-v1',
    status: 'succeeded' as const,
    ...(options.omitPublishedRoot ? {} : { publishedRoot: '/detail/sku-003' }),
    ...(options.omitFailedSlotCount ? {} : { failedSlotCount: 1 }),
    ...options.data,
  }
  return {
    node: {
      key: 'job-node', kind: 'product-pipeline-job', id: 'job-1', target: 'chat',
      anchorSeq: 1, location: { kind: 'unresolved' }, visibility: 'visible',
      data,
    },
    isLoopback: options.isLoopback ?? true,
    useHostDescription: (selector => selector({
      version: 'test', cwd: '/workspace', attachedSessions: 1, home: '/home/test',
      canOpenPath: options.canOpenPath ?? true,
    })) as ProductPipelineJobNodeProps['useHostDescription'],
    openOutputFolder: options.openOutputFolder ?? vi.fn(async () => undefined),
    copyPath: options.copyPath ?? vi.fn(async () => undefined),
  } as unknown as ProductPipelineJobNodeProps
}

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('ProductPipelineChip', () => {
  it('toggles the product-pipeline mode', () => {
    const state: State = {
      active: false, relativePath: '', workflowId: '',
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
      active: true, relativePath: '', workflowId: '',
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
  it('uses the default hat template when the visible template field is blank', async () => {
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

    expect(screen.getByText('生成商品套图')).toBeTruthy()
    expect(screen.getByText('高级重跑选项')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '开始生成商品套图' }))
    await waitFor(() => expect(start).toHaveBeenCalledWith({
      relativePath: 'sku-002', workflowId: 'hat-62604171-v1',
    }))
  })

  it('stays hidden while the mode is inactive', () => {
    const state: State = {
      active: false, relativePath: '', workflowId: '',
      onlyMain: '', onlySlots: '', retryMain: false,
    }
    const props = propsFor(state)
    const view = render(<ProductPipelineDock {...{
      sessionId: 'session-1', ...props, start: vi.fn(async () => undefined),
    } as unknown as ProductPipelineDockProps} />)

    expect(view.container.childElementCount).toBe(0)
  })

  it('validates the path, wires advanced controls, and restores the form after a failed start', async () => {
    const blank: State = {
      active: true, relativePath: '   ', workflowId: '',
      onlyMain: '', onlySlots: '', retryMain: false,
    }
    const blankProps = propsFor(blank)
    const blankView = render(<ProductPipelineDock {...{
      sessionId: 'session-1', ...blankProps, start: vi.fn(async () => undefined),
    } as unknown as ProductPipelineDockProps} />)
    fireEvent.click(screen.getByRole('button', { name: '开始生成商品套图' }))
    expect(screen.getByRole('alert').textContent).toBe('请填写货号相对路径，例如：2026-08/sku-001')
    blankView.unmount()

    const state: State = {
      active: true, relativePath: ' sku-003 ', workflowId: ' custom-workflow ',
      onlyMain: 'main-1, , main-2', onlySlots: '01, 04', retryMain: true,
    }
    const props = propsFor(state)
    let rejectStart!: (reason: unknown) => void
    const start = vi.fn(() => new Promise<void>((_resolve, reject) => { rejectStart = reject }))
    render(<ProductPipelineDock {...{
      sessionId: 'session-1', ...props, start,
    } as unknown as ProductPipelineDockProps} />)

    fireEvent.change(screen.getByRole('textbox', { name: '货号相对路径' }), { target: { value: 'next-sku' } })
    fireEvent.change(screen.getByRole('textbox', { name: '商品模板' }), { target: { value: 'next-workflow' } })
    fireEvent.change(screen.getByRole('textbox', { name: '仅重跑主图' }), { target: { value: 'main-3' } })
    fireEvent.change(screen.getByRole('textbox', { name: '仅重跑详情槽' }), { target: { value: '05' } })
    fireEvent.click(screen.getByRole('checkbox', { name: '重跑全部主图' }))
    expect(props.actions.setRelativePath).toHaveBeenCalledWith('next-sku')
    expect(props.actions.setWorkflowId).toHaveBeenCalledWith('next-workflow')
    expect(props.actions.setOnlyMain).toHaveBeenCalledWith('main-3')
    expect(props.actions.setOnlySlots).toHaveBeenCalledWith('05')
    expect(props.actions.setRetryMain).toHaveBeenCalledWith(false)

    fireEvent.click(screen.getByRole('button', { name: '开始生成商品套图' }))
    expect((screen.getByRole('button', { name: '正在启动…' }) as HTMLButtonElement).disabled).toBe(true)
    expect(start).toHaveBeenCalledWith({
      relativePath: 'sku-003', workflowId: 'custom-workflow',
      onlyMain: ['main-1', 'main-2'], onlySlots: ['01', '04'], retryMain: true,
    })
    rejectStart('无法启动商品套图')
    await waitFor(() => expect(screen.getByRole('alert').textContent).toBe('无法启动商品套图'))
    expect((screen.getByRole('button', { name: '开始生成商品套图' }) as HTMLButtonElement).disabled).toBe(false)
  })

  it('shows an Error message when the Remote rejects startup', async () => {
    const state: State = {
      active: true, relativePath: 'sku-004', workflowId: '',
      onlyMain: '', onlySlots: '', retryMain: false,
    }
    const props = propsFor(state)
    render(<ProductPipelineDock {...{
      sessionId: 'session-1', ...props,
      start: vi.fn(async () => { throw new Error('服务暂不可用') }),
    } as unknown as ProductPipelineDockProps} />)

    fireEvent.click(screen.getByRole('button', { name: '开始生成商品套图' }))
    await waitFor(() => expect(screen.getByRole('alert').textContent).toBe('服务暂不可用'))
  })
})

describe('product-pipeline store', () => {
  it('creates isolated persisted state and exposes every draft action', () => {
    const store = createProductPipelineStore()
    expect(store.spec.persist).toBe('dsh.product-pipeline.mode')
    const first = store.create('first')
    expect(first.getSnapshot()).toEqual({
      active: false, relativePath: '', workflowId: '', onlyMain: '', onlySlots: '', retryMain: false,
    })

    first.actions.setActive(true)
    first.actions.setRelativePath('sku-004')
    first.actions.setWorkflowId('custom')
    first.actions.setOnlyMain('main-1')
    first.actions.setOnlySlots('01')
    first.actions.setRetryMain(true)
    expect(first.getSnapshot()).toEqual({
      active: true, relativePath: 'sku-004', workflowId: 'custom',
      onlyMain: 'main-1', onlySlots: '01', retryMain: true,
    })
    const second = store.create('second')
    expect(second.getSnapshot().active).toBe(false)
    first.clearPersisted()
  })
})

describe('product-pipeline client entry', () => {
  it('mounts every surface and routes starts, output folders, and clipboard actions through their owners', async () => {
    type Registration = {
      readonly name: string
      readonly inject?: (sessionId?: string) => unknown
    }
    const entries = new Map<string, Registration>()
    const engage = vi.fn()
    const start = vi.fn()
    const openPath = vi.fn(async () => undefined)
    const writeText = vi.fn(async () => undefined)
    const slots = {
      inject: vi.fn((_name: string, callback: () => void) => { callback() }),
      register: vi.fn((registration: Registration) => {
        entries.set(registration.name, registration)
        return () => { entries.delete(registration.name) }
      }),
    }
    const connection = {
      isLoopback: true,
      hostDescription: { getSnapshot: () => undefined, subscribe: () => () => {} },
    }
    const ctx = {
      get: vi.fn(() => connection),
      remote: { $mount: vi.fn(), productPipeline: { start } },
      conversationEvents: { register: vi.fn(() => () => undefined) },
      effect: vi.fn((effect: () => unknown) => effect()),
      slots,
      conversation: { registerSubmitInterceptor: vi.fn(() => () => undefined) },
      sessions: { binding: vi.fn(() => ({ session: { engage } })) },
      workspaces: { openPath },
    }

    apply(ctx as never)
    expect(inject).toEqual(['slots', 'remote', 'conversation', 'conversationEvents', 'sessions', 'workspaces', 'connection'])
    expect(ctx.remote.$mount).toHaveBeenCalledTimes(1)
    expect(ctx.conversationEvents.register).toHaveBeenCalledTimes(1)
    expect([...entries.keys()]).toEqual([
      'conversation.input.left', 'conversation.input.dock', 'conversation.chat.node',
    ])

    const left = entries.get('conversation.input.left')?.inject?.('session-1') as {
      start: (request: { relativePath: string; workflowId: string }) => Promise<void>
      registerSubmitInterceptor: (interceptor: () => unknown) => unknown
    }
    const dock = entries.get('conversation.input.dock')?.inject?.('session-1') as {
      start: (request: { relativePath: string; workflowId: string }) => Promise<void>
    }
    const interceptor = () => ({ kind: 'success' })
    left.registerSubmitInterceptor(interceptor)
    expect(ctx.conversation.registerSubmitInterceptor).toHaveBeenCalledWith('session-1', interceptor)
    start.mockResolvedValueOnce({ ok: true })
    await left.start({ relativePath: 'sku-1', workflowId: 'hat-62604171-v1' })
    expect(engage).toHaveBeenCalledTimes(1)
    expect(start).toHaveBeenLastCalledWith({
      sessionId: 'session-1', relativePath: 'sku-1', workflowId: 'hat-62604171-v1',
    })
    start.mockResolvedValueOnce({ ok: false, error: { code: 'invalid-request', message: '缺少原图根目录' } })
    await expect(dock.start({ relativePath: 'sku-2', workflowId: 'hat-62604171-v1' }))
      .rejects.toThrow('缺少原图根目录')
    start.mockResolvedValueOnce({ ok: false, error: { code: 'session-not-found' } })
    await expect(left.start({ relativePath: 'sku-3', workflowId: 'hat-62604171-v1' }))
      .rejects.toThrow('会话不存在')

    const node = entries.get('conversation.chat.node')?.inject?.() as {
      readonly isLoopback: boolean
      openOutputFolder: (path: string) => Promise<void>
      copyPath: (path: string) => Promise<void>
    }
    expect(node.isLoopback).toBe(true)
    await node.openOutputFolder('/detail/sku-1')
    expect(openPath).toHaveBeenCalledWith('/detail/sku-1')
    await expect(node.copyPath('/detail/sku-1')).rejects.toThrow('当前浏览器不支持复制路径')
    vi.stubGlobal('navigator', { clipboard: { writeText } })
    await node.copyPath('/detail/sku-1')
    expect(writeText).toHaveBeenCalledWith('/detail/sku-1')
  })
})

describe('ProductPipelineJobNode', () => {
  it('renders a readable partial-completion summary and an output-path fallback action', () => {
    render(<ProductPipelineJobNode {...jobNodeProps({ isLoopback: false })} />)

    expect(screen.getByText('部分完成')).toBeTruthy()
    expect(screen.getByText('主要产物已输出，但有详情槽生成失败。')).toBeTruthy()
    expect(screen.getByText('detail/sku-003')).toBeTruthy()
    expect(screen.getByText('1 个')).toBeTruthy()
    expect(screen.getByRole('button', { name: '复制输出路径' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: '打开输出文件夹' })).toBeNull()
  })

  it('opens the published output directory through the local Host path opener', async () => {
    const openOutputFolder = vi.fn(async () => undefined)
    render(<ProductPipelineJobNode {...jobNodeProps({ openOutputFolder })} />)

    fireEvent.click(screen.getByRole('button', { name: '打开输出文件夹' }))
    await waitFor(() => expect(openOutputFolder).toHaveBeenCalledWith('/detail/sku-003'))
  })

  it('copies the full published output path when direct folder opening is unavailable', async () => {
    const copyPath = vi.fn(async () => undefined)
    render(<ProductPipelineJobNode {...jobNodeProps({ isLoopback: false, copyPath })} />)

    fireEvent.click(screen.getByRole('button', { name: '复制输出路径' }))
    await waitFor(() => expect(copyPath).toHaveBeenCalledWith('/detail/sku-003'))
    expect(screen.getByRole('button', { name: '路径已复制' })).toBeTruthy()
  })

  it('renders every terminal reading, omits absent outputs, and respects a Host without path opening', () => {
    const readings: ReadonlyArray<{
      readonly data: Partial<ProductPipelineJobChatData>
      readonly label: string
      readonly summary: string
    }> = [
      { data: { status: 'running' }, label: '正在生成', summary: '任务正在后台执行，完成后会显示输出目录。' },
      { data: { status: 'cancelled' }, label: '已取消', summary: '任务已停止，未完成的内容不会显示为可用产物。' },
      { data: { status: 'failed', error: '供应商不可用' }, label: '生成失败', summary: '未能完成商品套图生成，请查看错误信息后重试。' },
      { data: { status: 'succeeded', failedSlotCount: 0, publishedRoot: 'C:\\out\\sku-003' }, label: '已完成', summary: '商品套图已生成，可直接打开输出文件夹。' },
    ]
    for (const { data, label, summary } of readings) {
      const view = render(<ProductPipelineJobNode {...jobNodeProps({
        data, canOpenPath: false,
        omitPublishedRoot: data.publishedRoot === undefined,
        omitFailedSlotCount: data.failedSlotCount === undefined,
      })} />)
      expect(screen.getByText(label)).toBeTruthy()
      expect(screen.getByText(summary)).toBeTruthy()
      if (data.publishedRoot === undefined) {
        expect(screen.queryByRole('button', { name: '复制输出路径' })).toBeNull()
      } else {
        expect(screen.getByText('C:/out/sku-003')).toBeTruthy()
        expect(screen.queryByRole('button', { name: '打开输出文件夹' })).toBeNull()
        expect(screen.getByText('当前会话无法直接打开本机文件夹')).toBeTruthy()
      }
      if (data.error !== undefined) expect(screen.getByRole('alert').textContent).toBe(data.error)
      view.unmount()
    }
  })

  it('shows pending and failure states for output-folder and clipboard actions', async () => {
    let resolveOpen!: () => void
    const openOutputFolder = vi.fn(() => new Promise<void>((resolve) => { resolveOpen = resolve }))
    const view = render(<ProductPipelineJobNode {...jobNodeProps({ openOutputFolder })} />)
    fireEvent.click(screen.getByRole('button', { name: '打开输出文件夹' }))
    expect((screen.getByRole('button', { name: '正在打开…' }) as HTMLButtonElement).disabled).toBe(true)
    resolveOpen()
    await waitFor(() => expect((screen.getByRole('button', { name: '打开输出文件夹' }) as HTMLButtonElement).disabled).toBe(false))
    view.unmount()

    const copyPath = vi.fn(async () => { throw '复制失败' })
    render(<ProductPipelineJobNode {...jobNodeProps({ copyPath })} />)
    fireEvent.click(screen.getByRole('button', { name: '复制输出路径' }))
    await waitFor(() => expect(screen.getByRole('alert').textContent).toBe('复制失败'))
  })

  it('reports Error and non-Error output-action failures and renders an empty present output root', async () => {
    const openOutputFolder = vi.fn(async () => { throw '目录打开失败' })
    const openView = render(<ProductPipelineJobNode {...jobNodeProps({ openOutputFolder })} />)
    fireEvent.click(screen.getByRole('button', { name: '打开输出文件夹' }))
    await waitFor(() => expect(screen.getByRole('alert').textContent).toBe('目录打开失败'))
    openView.unmount()

    const errorOpenView = render(<ProductPipelineJobNode {...jobNodeProps({
      openOutputFolder: vi.fn(async () => { throw new Error('目录权限不足') }),
    })} />)
    fireEvent.click(screen.getByRole('button', { name: '打开输出文件夹' }))
    await waitFor(() => expect(screen.getByRole('alert').textContent).toBe('目录权限不足'))
    errorOpenView.unmount()

    const copyPath = vi.fn(async () => { throw new Error('路径复制失败') })
    const copyView = render(<ProductPipelineJobNode {...jobNodeProps({ copyPath })} />)
    fireEvent.click(screen.getByRole('button', { name: '复制输出路径' }))
    await waitFor(() => expect(screen.getByRole('alert').textContent).toBe('路径复制失败'))
    copyView.unmount()

    const emptyRoot = render(<ProductPipelineJobNode {...jobNodeProps({
      omitFailedSlotCount: true,
      data: { publishedRoot: '' },
    })} />)
    expect(emptyRoot.container.querySelector('dd[title=""]')).not.toBeNull()
  })
})
