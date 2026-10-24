/** Stable settlement identities reconstructed from the original Session log. @module @deepseek-ai/dsh-product-pipeline/job-projection */
import { z } from 'zod'
import type { ProjectionDefinition } from '@deepseek-ai/dsh-session-projection'

/**
 * Idempotent settlement replay across the Session/domain acknowledgement
 * window: product-job settlements already committed to this Session.
 */
export const productJobSettlementProjection = {
  key: 'productJobSettlements', stateSchema: z.array(z.string()).readonly(),
  init: (): readonly string[] => [], stateVersion: 1,
  apply(state, event) {
    if (event.type !== 'productPipeline/job-settled' || state.includes(event.data.jobId)) return state
    return [...state, event.data.jobId]
  },
} satisfies ProjectionDefinition<'productJobSettlements', readonly string[]>
