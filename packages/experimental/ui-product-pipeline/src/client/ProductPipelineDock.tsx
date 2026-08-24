import { useState } from 'react'
import type { InjectFace, PropsRuntime, PropsStore } from '@deepseek-ai/dsh-client-ui-slots'
import type { createProductPipelineStore } from './store.ts'
import { buildProductPipelineStartFields } from './request.ts'

/** Injected browser operation used by the product-pipeline dock. */
export interface ProductPipelineDockInjected {
  start: (request: {
    relativePath: string
    workflowId: string
    onlyMain?: readonly string[]
    onlySlots?: readonly string[]
    retryMain?: boolean
  }) => Promise<void>
}

/** Product-pipeline dock props. */
export type ProductPipelineDockProps =
  PropsRuntime<'conversation.input.dock'>
  & PropsStore<ReturnType<typeof createProductPipelineStore>>
  & InjectFace<ProductPipelineDockInjected>

/** Render the manual product folder/template controls while the mode is active. */
export function ProductPipelineDock({ useStore, actions, start }: ProductPipelineDockProps) {
  const active = useStore(state => state.active)
  const relativePath = useStore(state => state.relativePath)
  const workflowId = useStore(state => state.workflowId)
  const onlyMain = useStore(state => state.onlyMain)
  const onlySlots = useStore(state => state.onlySlots)
  const retryMain = useStore(state => state.retryMain)
  const [error, setError] = useState<string | null>(null)
  const [starting, setStarting] = useState(false)

  if (!active) return null

  const begin = async (): Promise<void> => {
    const resolvedPath = relativePath.trim()
    if (resolvedPath === '') {
      setError('请填写货号相对路径')
      return
    }
    setStarting(true)
    try {
      await start(buildProductPipelineStartFields({
        relativePath: resolvedPath,
        workflowId,
        onlyMain,
        onlySlots,
        retryMain,
      }))
      setError(null)
    } catch (reason: unknown) {
      setError(reason instanceof Error ? reason.message : String(reason))
    } finally {
      setStarting(false)
    }
  }

  return (
    <div aria-label="商品套图设置">
      <label>
        货号相对路径
        <input
          aria-label="货号相对路径"
          value={relativePath}
          placeholder="例如：2026-08/sku-001"
          onChange={(event) => { actions.setRelativePath(event.target.value) }}
        />
      </label>
      <label>
        模板 ID（可选，默认帽子模板）
        <input
          aria-label="模板 ID"
          value={workflowId}
          placeholder="留空默认 hat-62604171-v1"
          onChange={(event) => { actions.setWorkflowId(event.target.value) }}
        />
      </label>
      <label>
        仅重跑主图（可选，逗号分隔）
        <input
          aria-label="仅重跑主图"
          value={onlyMain}
          placeholder="例如：main-1,main-2"
          onChange={(event) => { actions.setOnlyMain(event.target.value) }}
        />
      </label>
      <label>
        仅重跑详情槽（可选，逗号分隔）
        <input
          aria-label="仅重跑详情槽"
          value={onlySlots}
          placeholder="例如：01,04"
          onChange={(event) => { actions.setOnlySlots(event.target.value) }}
        />
      </label>
      <label>
        <input
          type="checkbox"
          aria-label="重跑全部主图"
          checked={retryMain}
          onChange={(event) => { actions.setRetryMain(event.target.checked) }}
        />
        重跑全部主图
      </label>
      <button type="button" disabled={starting} onClick={() => { void begin() }}>
        {starting ? '启动中…' : '开始'}
      </button>
      {error !== null && <p role="alert">{error}</p>}
    </div>
  )
}
