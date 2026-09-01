import { defineStore, type EngineStoreHandle } from '@deepseek-ai/dsh-client-store'

/**
 * Persisted product-pipeline selection. Whether the mode is engaged lives in
 * the composer tool focus registry, not here; this store only remembers which
 * product code the chip currently names.
 */
export interface ProductPipelineState {
  selectedPath: string | null
}

type ProductPipelineActions = {
  select: (draft: ProductPipelineState, selectedPath: string | null) => void
}

/**
 * Per-session state behind the product-pipeline chip.
 * @returns the store handle passed to the product-pipeline slot registration.
 */
export function createProductPipelineStore(): EngineStoreHandle<ProductPipelineState, ProductPipelineActions> {
  return defineStore({
    init: (): ProductPipelineState => ({
      selectedPath: null,
    }),
    persist: 'dsh.product-pipeline.mode',
    actions: {
      select: (draft, selectedPath: string | null) => { draft.selectedPath = selectedPath },
    },
  })
}
