/** Daily product list derived from the frozen batches delivered to one tenant. */
import type { PickEvidenceView, PickItemView, PickProductView } from './report-api.ts'
import type { LuopanPicksPublished } from './types.ts'
import { originOfSource } from './picks-sources.ts'

/** A published batch and its rows in tenant delivery order. */
export interface PublishedSheet {
  card: LuopanPicksPublished
  publishedAt: string
  publicationOrder: number
  items: PickItemView[]
}

/** Resolve stable product identity; an unidentified row only matches its own original.
 * @param batchId - immutable source batch.
 * @param item - stored original row.
 * @returns the key used for aggregation and selection.
 */
export function pickKey(batchId: string, item: PickItemView): string {
  return item.productId ? `product:${item.productId}` : `row:${batchId}:${item.seq}`
}

/** Combine the current revision of each source and category, retaining prior first-publication times.
 * @param sessionId - owning tenant's daily Session.
 * @param sheets - authorized sheets, in publication order.
 * @returns explicitly recommended products with their original evidence.
 */
export function dailyPickProducts(sessionId: string, sheets: readonly PublishedSheet[]): PickProductView[] {
  const latest = new Map<string, PublishedSheet>()
  const firstPublication = new Map<string, string>()
  for (const sheet of sheets) {
    const series = JSON.stringify([sheet.card.source, sheet.card.category])
    const current = latest.get(series)
    if (current && current.publicationOrder > sheet.publicationOrder) continue
    latest.set(series, sheet)
    for (const item of sheet.items) {
      if (item.verdict !== '推荐') continue
      const key = pickKey(sheet.card.batchId, item)
      if (!firstPublication.has(key)) firstPublication.set(key, sheet.publishedAt)
    }
  }
  const sourcesByProduct = new Map<string, PickEvidenceView[]>()
  for (const { card, items } of latest.values()) {
    for (const item of items) {
      const key = pickKey(card.batchId, item)
      const evidence = { sessionId, pickId: card.pickId, category: card.category, origin: originOfSource(card.source), item }
      const sources = sourcesByProduct.get(key)
      if (sources) sources.push(evidence)
      else sourcesByProduct.set(key, [evidence])
    }
  }
  const products: PickProductView[] = []
  for (const [key, sources] of sourcesByProduct) {
    const recommendation = sources.find(source => source.item.verdict === '推荐')
    const firstPublishedAt = firstPublication.get(key)
    if (recommendation && firstPublishedAt) products.push({ key, item: recommendation.item, sources, firstPublishedAt })
  }
  return products.sort((a, b) => b.firstPublishedAt.localeCompare(a.firstPublishedAt))
}
