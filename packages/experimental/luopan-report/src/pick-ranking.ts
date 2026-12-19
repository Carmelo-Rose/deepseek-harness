import type { PickProductView } from './report-api.ts'

function priceBand(text: string): number | undefined {
  const first = text.replaceAll(',', '').match(/\d+(?:\.\d+)?/)
  if (!first || Number(first[0]) <= 0) return undefined
  return [20, 50, 100, 200].filter(bound => Number(first[0]) >= bound).length
}

function categories(product: PickProductView): Set<string> {
  return new Set(product.sources.filter(source => source.item.verdict === '推荐' && source.category).map(source => source.category))
}

/**
 * Personalize only this reader's view of the daily shortlist. Never mutate the shared publication.
 * @param products - merged daily picks, in publication order.
 * @param saved - tenant's latest result per saved product.
 * @param now - read time in milliseconds.
 * @returns scored products, then legacy rows without a frozen score.
 */
export function rankPicks(products: PickProductView[], saved: PickProductView[], now = Date.now()): PickProductView[] {
  const trials = saved.flatMap(entry => entry.result ? [{
    key: entry.key, result: entry.result, band: priceBand(entry.item.priceText), categories: categories(entry),
    at: Date.parse(entry.resultAt ?? entry.addedAt ?? ''),
  }] : [])
  const recent = new Set(trials.filter(t => t.at > now - 7 * 86_400_000).map(t => t.key))
  return products.map((product): PickProductView => {
    const row = recent.has(product.key) ? { ...product, recentlyTested: true } : product
    const best = product.sources.filter(s => s.item.verdict === '推荐' && s.item.climb?.baseScore !== undefined)
      .sort((a, b) => (b.item.climb?.baseScore ?? 0) - (a.item.climb?.baseScore ?? 0))[0]?.item
    const climb = best?.climb
    if (!best || climb?.baseScore === undefined) return row
    const market = climb.baseScore
    const band = priceBand(best.priceText)
    const groups = categories(product)
    let weight = 0
    let total = 0
    let samples = 0
    for (const trial of trials) {
      if (trial.key === product.key || ![...groups].some(group => trial.categories.has(group))) continue
      // Same category with a different or unknown price band contributes half a sample.
      const similarity = band !== undefined && band === trial.band ? 1 : 0.5
      let points = 0
      if (trial.result === 'orders') points = 100
      else if (trial.result === 'clicks') points = Math.max(0, market - 15)
      total += similarity * points
      weight += similarity
      samples++
    }
    // Ramp from pure market score to 80/20 at five full samples.
    const share = Math.min(1, weight / 5) * 0.2
    const score = weight ? Math.round((market * (1 - share) + total / weight * share) * 10) / 10 : market
    return { ...row, ranking: {
      market, score, samples,
      ...climb.rankDelta === undefined ? {} : { delta: climb.rankDelta },
      ...climb.observedAt ? { observedAt: climb.observedAt } : {},
    } }
  }).sort((a, b) => (b.ranking?.score ?? -1) - (a.ranking?.score ?? -1))
}
