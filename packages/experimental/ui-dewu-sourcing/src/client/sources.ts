/** One URL recognized in a Dewu sourcing draft. */
export type DewuSourcingSource =
  | { readonly kind: 'catalog'; readonly url: string }
  | { readonly kind: 'product'; readonly url: string; readonly offerId: string }

/** URL summary rendered by the composer chip. */
export interface DewuSourcingSourceSummary {
  readonly catalogs: readonly DewuSourcingSource[]
  readonly products: readonly DewuSourcingSource[]
  readonly invalidUrls: readonly string[]
  readonly duplicateCount: number
}

const URL_TOKEN = /https?:\/\/[^\s<>{}\[\]"']+/giu

function is1688Host(hostname: string): boolean {
  const host = hostname.toLowerCase()
  return host === '1688.com' || host.endsWith('.1688.com')
}

/**
 * Extract and classify 1688 URLs from editable composer text.
 * @param text - composer clipboard projection.
 * @returns unique catalog and product sources plus invalid HTTP URLs.
 */
export function parseDewuSourcingSources(text: string): DewuSourcingSourceSummary {
  const catalogs: DewuSourcingSource[] = []
  const products: DewuSourcingSource[] = []
  const invalidUrls: string[] = []
  const seenCatalogs = new Set<string>()
  const seenProducts = new Set<string>()
  let duplicateCount = 0

  for (const token of text.match(URL_TOKEN) ?? []) {
    const raw = token.replace(/[),.;!?，。；！）]+$/u, '')
    let url: URL
    try {
      url = new URL(raw)
    } catch {
      invalidUrls.push(raw)
      continue
    }
    if (!is1688Host(url.hostname)) {
      invalidUrls.push(raw)
      continue
    }
    url.hash = ''
    const product = url.pathname.match(/\/offer\/(\d+)\.html\/?$/u)
    if (product !== null) {
      const offerId = product[1] as string
      if (seenProducts.has(offerId)) {
        duplicateCount += 1
        continue
      }
      seenProducts.add(offerId)
      products.push({ kind: 'product', offerId, url: `https://detail.1688.com/offer/${offerId}.html` })
      continue
    }
    const normalized = url.toString()
    if (seenCatalogs.has(normalized)) {
      duplicateCount += 1
      continue
    }
    seenCatalogs.add(normalized)
    catalogs.push({ kind: 'catalog', url: normalized })
  }

  return { catalogs, products, invalidUrls, duplicateCount }
}
