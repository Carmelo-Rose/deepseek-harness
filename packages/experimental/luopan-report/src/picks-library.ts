/** Tenant storage and access for the active and removed products of one recommendation card. */
import type { Context } from '@deepseek-ai/cordis'
import { defineDomain, domainTable, type Domain } from '@deepseek-ai/dsh-storage-domain'
import { z } from 'zod'
import { DeliveryError } from './http-util.ts'
import { applyPicksLibraryChange } from './picks-library-state.ts'
import { serve } from './report-data.ts'
import { PICKS_LIBRARY_PATH, type PicksLibraryReply } from './report-api.ts'
import type { LuopanPicksPublished } from './types.ts'

const productKey = z.string().min(1).max(4096)
const addedOn = { month: z.number().int().min(1).max(12), day: z.number().int().min(1).max(31) }
const result = z.enum(['orders', 'clicks', 'none']).nullable()
const actionSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('read') }),
  z.object({ kind: z.literal('add'), productKey, ...addedOn }),
  z.object({ kind: z.literal('remove'), productKey }),
  z.object({ kind: z.literal('result'), productKey, result }),
])
const entrySchema = z.object({ productKey, ...addedOn, active: z.boolean(), result })
const MAX_CARD_ENTRIES = 1000
const libraryDomainSpec = defineDomain({
  name: 'luopan_picks_library',
  version: 1,
  tables: { cards: domainTable<string, PicksLibraryReply>(z.object({ entries: z.array(entrySchema).max(MAX_CARD_ENTRIES) })) },
})

/**
 * Register the test-library route for a composition that provides tenant storage.
 * @param ctx - context carrying the web server, connection, and storage domain.
 * @param authorize - resolves the card from the tenant's Session before any state is read or written.
 * @param requireGrant - optional role check before using the tenant's library.
 */
export function registerPicksLibrary(
  ctx: Context,
  authorize: (body: Record<string, unknown>) => Promise<{ sessionId: string; card: LuopanPicksPublished }>,
  requireGrant?: () => void,
): void {
  let opened: Promise<Domain<typeof libraryDomainSpec>> | undefined
  let writes = Promise.resolve()
  const state: { live: boolean } = { live: true }
  const isLive = (): boolean => state.live
  const domain = () => (opened ??= ctx.storageDomain.open(libraryDomainSpec).catch((error: unknown) => {
    opened = undefined
    throw error
  }))
  ctx.effect(() => async () => {
    state.live = false
    await writes
    const handle = await opened?.catch(() => undefined)
    await handle?.close()
  }, 'luopan-report: test library domain')
  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    path: PICKS_LIBRARY_PATH,
    handler: (req, res) => serve(ctx, req, res, async (body) => {
      const { sessionId, card } = await authorize(body)
      if (!isLive()) throw new DeliveryError(503, 'test library is closing')
      const parsed = actionSchema.safeParse(body.action)
      if (!parsed.success) throw new DeliveryError(400, 'invalid test library action')
      const key = `${sessionId}/${card.pickId}`
      const action = parsed.data
      if (action.kind === 'read') {
        requireGrant?.()
        const table = (await domain()).table('cards')
        if (!isLive()) throw new DeliveryError(503, 'test library is closing')
        requireGrant?.()
        return table.get(key) ?? { entries: [] }
      }
      // A new card and its later edits use the same write queue so concurrent
      // adds and result changes always begin with the latest saved state.
      const write = writes.then(async () => {
        requireGrant?.()
        const table = (await domain()).table('cards')
        requireGrant?.()
        const current = table.get(key)?.entries ?? []
        if (action.kind === 'result' && !current.some(entry => entry.active && entry.productKey === action.productKey)) {
          throw new DeliveryError(409, 'product is not active in the test library')
        }
        const entries = applyPicksLibraryChange(current, action)
        if (entries.length > MAX_CARD_ENTRIES) throw new DeliveryError(409, 'test library limit reached')
        if (entries !== current) await table.put(key, { entries })
        return { entries }
      })
      writes = write.then(() => undefined, () => undefined)
      return write
    }),
  }), `luopan-report: POST ${PICKS_LIBRARY_PATH}`)
}
