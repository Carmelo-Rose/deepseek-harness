import { useEffect, useRef } from 'react'
import type { ComposerSubmitInterceptor } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { InjectFace, PropsRuntime, PropsStore } from '@deepseek-ai/dsh-client-ui-slots'
import type { createProductPipelineStore, ProductPipelineState } from './store.ts'
import { buildProductPipelineStartFields } from './request.ts'

/** Injected browser operations used by the product-pipeline chip. */
export interface ProductPipelineChipInjected {
  registerSubmitInterceptor: (interceptor: ComposerSubmitInterceptor) => () => void
  start: (request: {
    relativePath: string
    workflowId: string
    onlyMain?: readonly string[]
    onlySlots?: readonly string[]
    retryMain?: boolean
  }) => Promise<void>
}

/** Product-pipeline chip props. */
export type ProductPipelineChipProps =
  PropsRuntime<'conversation.input.left'>
  & PropsStore<ReturnType<typeof createProductPipelineStore>>
  & InjectFace<ProductPipelineChipInjected>

/** Toggle product-pipeline mode and divert Send to the background Remote. */
export function ProductPipelineChip({ useStore, actions, registerSubmitInterceptor, start }: ProductPipelineChipProps) {
  const active = useStore(state => state.active)
  const relativePath = useStore(state => state.relativePath)
  const workflowId = useStore(state => state.workflowId)
  const onlyMain = useStore(state => state.onlyMain)
  const onlySlots = useStore(state => state.onlySlots)
  const retryMain = useStore(state => state.retryMain)
  const stateRef = useRef<ProductPipelineState>({
    active, relativePath, workflowId, onlyMain, onlySlots, retryMain,
  })
  stateRef.current = { active, relativePath, workflowId, onlyMain, onlySlots, retryMain }

  useEffect(() => registerSubmitInterceptor(async () => {
    const state = stateRef.current
    if (!state.active) return null
    const resolvedPath = state.relativePath.trim()
    if (resolvedPath === '') {
      return { kind: 'error', text: '请填写货号相对路径' }
    }
    try {
      await start(buildProductPipelineStartFields({
        relativePath: resolvedPath,
        workflowId: state.workflowId,
        onlyMain: state.onlyMain,
        onlySlots: state.onlySlots,
        retryMain: state.retryMain,
      }))
      return { kind: 'success' }
    } catch (error: unknown) {
      return { kind: 'error', text: error instanceof Error ? error.message : String(error) }
    }
  }), [registerSubmitInterceptor, start])

  return (
    <button
      type="button"
      aria-pressed={active}
      aria-label={active ? '关闭商品套图模式' : '打开商品套图模式'}
      onClick={() => { actions.setActive(!active) }}
    >
      商品套图
    </button>
  )
}
