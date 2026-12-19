/** Decode the anonymous catalog response used by Grsai's model page. */
import { z } from 'zod'
import type { GrsaiModelStatus } from './types.ts'

const closed = z.union([z.boolean(), z.literal(0), z.literal(1), z.literal('0'), z.literal('1'), z.literal('false'), z.literal('true')])
const catalog = z.object({
  code: z.literal(0),
  data: z.object({
    list: z.array(z.object({
      name: z.string().min(1).max(200),
      type: z.string(),
      closeModel: closed,
      maintenance: z.string().max(2000),
    })).min(1).max(1000),
  }),
})

/**
 * Validate a vendor response and select its image models. Missing status fields
 * and duplicate image names reject the observation rather than imply availability.
 * @param value - untrusted JSON returned by the public catalog endpoint.
 * @returns immutable image-model announcements.
 */
export function parseGrsaiCatalog(value: unknown): readonly GrsaiModelStatus[] {
  const rows = catalog.parse(value).data.list.filter(row => row.type === 'image')
  if (rows.length === 0) throw /* plain-error: parseGrsaiCatalog throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('grsai-model-status: catalog contains no image models')
  const seen = new Set<string>()
  return Object.freeze(rows.map((row) => {
    if (seen.has(row.name)) throw /* plain-error: parseGrsaiCatalog throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error(`grsai-model-status: duplicate model ${row.name}`)
    seen.add(row.name)
    const maintenance = row.closeModel === true || row.closeModel === 1
      || row.closeModel === '1' || row.closeModel === 'true'
    return Object.freeze({ model: row.name, status: maintenance ? 'maintenance' : 'available', message: row.maintenance })
  }))
}
