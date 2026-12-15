/**
 * Small durable marker preventing media-library fallback after SQLite cutover.
 * @module @deepseek-ai/dsh-media-library/src/cutover-spec
 */

import { z } from 'zod'
import { defineDomain } from '@deepseek-ai/dsh-storage-domain'

/** Durable pointer to the authoritative media library during a cutover. */
export interface MediaLibraryCutoverState {
  readonly mode: 'legacy' | 'switching' | 'sqlite'
}

const cutoverStateSchema = z.strictObject({
  mode: z.enum(['legacy', 'switching', 'sqlite']),
})

/** A one-record domain opened without loading the much larger media catalog. */
export const mediaLibraryCutoverDomainSpec = defineDomain({
  name: 'media_library_cutover',
  version: 1,
  global: {
    schema: cutoverStateSchema,
    initial: { mode: 'legacy' },
  },
  tables: {},
})
