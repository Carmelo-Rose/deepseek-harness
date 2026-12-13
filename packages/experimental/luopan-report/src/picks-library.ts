/** Saves picks in the authenticated tenant's storage domain, across dates and sources. */
import type { Context } from '@deepseek-ai/cordis'
import { defineDomain, domainTable, type Domain } from '@deepseek-ai/dsh-storage-domain'
import { z } from 'zod'
import { DeliveryError } from './http-util.ts'
import { PICK_ORIGINS, PICK_CLIMB_SIGNALS, PICK_RESULTS, type PickItemView, type PickProductView } from './report-api.ts'

const text = z.string()
/** Validate the tenant-owned saved copy when opening the watchlist. */
const pickItemSchema = z.object({
  seq: z.number().int(), verdict: text, title: text, productId: text, compassUrl: text, image: text,
  productUrl: text, shop: text, priceText: text, payBand: text, ordersBand: text, rankChange: text,
  filmable: text, sourceGrade: text, sourcePrice: text, sourceText: text,
  sourceLinks: z.array(z.object({ url: text, label: text, price: z.number().exactOptional() })),
  multiple: text, peers: text, review: text, season: text, reason: text, dataDate: text, evidence: text,
  origin: z.enum(PICK_ORIGINS).exactOptional(),
  climb: z.object({ signal: z.enum(PICK_CLIMB_SIGNALS), rounds: z.number(), ranks: z.array(z.number()) }).exactOptional(),
}) satisfies z.ZodType<PickItemView>

/** Product evidence as it appeared when a tenant added the product. */
const pickProductSchema = z.object({
  key: text, firstPublishedAt: text, item: pickItemSchema, addedAt: text.exactOptional(), result: z.enum(PICK_RESULTS).exactOptional(),
  sources: z.array(z.object({ sessionId: text, pickId: text, category: text, origin: z.enum(PICK_ORIGINS), item: pickItemSchema })),
}) satisfies z.ZodType<PickProductView>

const librarySpec = defineDomain({
  name: 'luopan_pick_library',
  version: 1,
  tables: { products: domainTable<string, PickProductView>(pickProductSchema) },
})

interface PickLibrary {
  list(): Promise<PickProductView[]>
  put(product: PickProductView): Promise<PickProductView>
  remove(key: string): Promise<boolean>
  result(key: string, value: PickProductView['result']): Promise<PickProductView>
}

/** Open on demand, and serialize first-writer selections with later removals and results.
 * @param ctx - tenant storage scope; closed on plugin disposal.
 * @returns operations on the tenant's saved product snapshots.
 */
export function pickLibrary(ctx: Context): PickLibrary {
  let opened: Promise<Domain<typeof librarySpec>> | undefined
  const open = () => (opened ??= ctx.storageDomain.open(librarySpec).catch((error: unknown) => {
    opened = undefined
    throw error
  }))
  let writes: Promise<void> = Promise.resolve()
  function write<T>(action: () => Promise<T>): Promise<T> {
    const next = writes.then(action)
    writes = next.then(() => undefined, () => undefined)
    return next
  }
  ctx.effect(() => async () => {
    await writes
    await opened?.then(handle => handle.close(), () => undefined)
  }, 'luopan-report: picks library')
  return {
    async list(): Promise<PickProductView[]> {
      await writes
      return [...(await open()).table('products').entries()].map(([, product]) => product)
        .sort((a, b) => (b.addedAt ?? '').localeCompare(a.addedAt ?? ''))
    },
    put(product: PickProductView): Promise<PickProductView> {
      return write(async () => {
        const table = (await open()).table('products')
        const existing = table.get(product.key)
        if (existing) return existing
        const selected = { ...product, addedAt: new Date().toISOString() }
        await table.put(product.key, selected)
        return selected
      })
    },
    remove(key: string): Promise<boolean> {
      return write(async () => (await open()).table('products').delete(key))
    },
    result(key: string, value: PickProductView['result']): Promise<PickProductView> {
      return write(async () => {
        const table = (await open()).table('products')
        const stored = table.get(key)
        if (!stored) throw new DeliveryError(404, 'product is not in this watchlist')
        const updated = { ...stored }
        if (value === undefined) delete updated.result
        else updated.result = value
        await table.put(key, updated)
        return updated
      })
    },
  }
}
