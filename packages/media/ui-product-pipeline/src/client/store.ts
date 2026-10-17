import { defineStore, type EngineStoreHandle } from '@deepseek-ai/dsh-client-store'
import type { ProductMainBackend, ProductPipelineRange } from '@deepseek-ai/dsh-product-pipeline/types'

/**
 * Persisted product-pipeline selection. Whether the mode is engaged lives in
 * the composer tool focus registry, not here; this store only remembers which
 * product code the chip currently names.
 */
export interface ProductPipelineState {
  selectedPath: string | null
  range?: ProductPipelineRange
  workflowId?: string | null
  /** Renderer override retained in persisted state; confirmation clears it. */
  mainBackend?: ProductMainBackend | null
}

type ProductPipelineActions = {
  select: (draft: ProductPipelineState, selectedPath: string | null) => void
  setRange: (draft: ProductPipelineState, range: ProductPipelineRange) => void
  /** `null` clears the template — a range change can leave the stored one unsupported. */
  setTemplate: (draft: ProductPipelineState, workflowId: string | null) => void
  setMainBackend: (draft: ProductPipelineState, backend: ProductMainBackend | null) => void
}

/**
 * Per-session state behind the product-pipeline chip.
 * @returns the store handle passed to the product-pipeline slot registration.
 */
export function createProductPipelineStore(): EngineStoreHandle<ProductPipelineState, ProductPipelineActions> {
  return defineStore({
    init: (): ProductPipelineState => ({
      selectedPath: null,
      range: 'main-sku',
      workflowId: null,
      mainBackend: null,
    }),
    persist: 'dsh.product-pipeline.mode',
    actions: {
      select: (draft, selectedPath: string | null) => { draft.selectedPath = selectedPath },
      setRange: (draft, range: ProductPipelineRange) => { draft.range = range },
      setTemplate: (draft, workflowId: string | null) => { draft.workflowId = workflowId },
      setMainBackend: (draft, backend: ProductMainBackend | null) => { draft.mainBackend = backend },
    },
  })
}
