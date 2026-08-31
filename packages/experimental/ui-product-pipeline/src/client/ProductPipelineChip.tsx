import type { PropsLocale, PropsRuntime, PropsStore } from '@deepseek-ai/dsh-client-ui-slots'
import type { createProductPipelineStore } from './store.ts'

/** Product-pipeline chip props. */
export type ProductPipelineChipProps =
  PropsRuntime<'conversation.input.left'>
  & PropsStore<ReturnType<typeof createProductPipelineStore>>
  & PropsLocale<'productPipeline'>

/** Toggle the network-drive folder picker used to submit a product-set prompt. */
export function ProductPipelineChip({ useStore, actions, t }: ProductPipelineChipProps) {
  const active = useStore(state => state.active)

  return (
    <button
      type="button"
      aria-pressed={active}
      aria-label={active ? t('chip.close.aria') : t('chip.open.aria')}
      onClick={() => { actions.setActive(!active) }}
    >
      {t('chip.label')}
    </button>
  )
}
