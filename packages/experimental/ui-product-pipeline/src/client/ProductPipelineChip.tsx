import type { PropsRuntime, PropsStore } from '@deepseek-ai/dsh-client-ui-slots'
import type { createProductPipelineStore } from './store.ts'

/** Product-pipeline chip props. */
export type ProductPipelineChipProps =
  PropsRuntime<'conversation.input.left'>
  & PropsStore<ReturnType<typeof createProductPipelineStore>>

/** Toggle the network-drive folder picker used to submit a product-set prompt. */
export function ProductPipelineChip({ useStore, actions }: ProductPipelineChipProps) {
  const active = useStore(state => state.active)

  return (
    <button
      type="button"
      aria-pressed={active}
      aria-label={active ? '关闭商品套图货号选择' : '打开商品套图货号选择'}
      onClick={() => { actions.setActive(!active) }}
    >
      商品套图
    </button>
  )
}
