import { defineStore, type EngineStoreHandle } from '@deepseek-ai/dsh-client-runtime/client'

/** Persisted product-pipeline composer state. */
export interface ProductPipelineState {
  active: boolean
  relativePath: string
  workflowId: string
  onlyMain: string
  onlySlots: string
  retryMain: boolean
}

type ProductPipelineActions = {
  setActive: (draft: ProductPipelineState, active: boolean) => void
  setRelativePath: (draft: ProductPipelineState, relativePath: string) => void
  setWorkflowId: (draft: ProductPipelineState, workflowId: string) => void
  setOnlyMain: (draft: ProductPipelineState, onlyMain: string) => void
  setOnlySlots: (draft: ProductPipelineState, onlySlots: string) => void
  setRetryMain: (draft: ProductPipelineState, retryMain: boolean) => void
}

/**
 * Per-session state shared by the chip and dock.
 * @returns the store handle passed to product-pipeline slot registrations.
 */
export function createProductPipelineStore(): EngineStoreHandle<ProductPipelineState, ProductPipelineActions> {
  return defineStore({
    init: (): ProductPipelineState => ({
      active: false,
      relativePath: '',
      workflowId: 'hat-62604171-v1',
      onlyMain: '',
      onlySlots: '',
      retryMain: false,
    }),
    persist: 'dsh.product-pipeline.mode',
    actions: {
      setActive: (draft, active: boolean) => { draft.active = active },
      setRelativePath: (draft, relativePath: string) => { draft.relativePath = relativePath },
      setWorkflowId: (draft, workflowId: string) => { draft.workflowId = workflowId },
      setOnlyMain: (draft, onlyMain: string) => { draft.onlyMain = onlyMain },
      setOnlySlots: (draft, onlySlots: string) => { draft.onlySlots = onlySlots },
      setRetryMain: (draft, retryMain: boolean) => { draft.retryMain = retryMain },
    },
  })
}
