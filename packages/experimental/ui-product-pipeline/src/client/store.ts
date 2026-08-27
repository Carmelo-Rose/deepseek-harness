import { defineStore, type EngineStoreHandle } from '@deepseek-ai/dsh-client-runtime/client'

/** Persisted product-pipeline picker open state. */
export interface ProductPipelineState {
  active: boolean
}

type ProductPipelineActions = {
  setActive: (draft: ProductPipelineState, active: boolean) => void
}

/**
 * Per-session state shared by the chip and folder picker dock.
 * @returns the store handle passed to product-pipeline slot registrations.
 */
export function createProductPipelineStore(): EngineStoreHandle<ProductPipelineState, ProductPipelineActions> {
  return defineStore({
    init: (): ProductPipelineState => ({
      active: false,
    }),
    persist: 'dsh.product-pipeline.mode',
    actions: {
      setActive: (draft, active: boolean) => { draft.active = active },
    },
  })
}
