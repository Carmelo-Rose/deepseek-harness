/** BC preserves the reviewed page id when a studio take joins a dated release. */
import type { DemoPage, ReleaseDemo } from './demos.ts'

const bindings = new Map([
  ['feature-b04def80f0', 'invoice-tracking'],
  ['feature-9d8e37ac74', 'image2'],
])

const allAccounts = new Set([
  'feature-13a85d2178', // Split layers
  'feature-0591bd4ae8', // Drag a session to reference it or open it alongside another
  'feature-b98b50d84b', // Turn navigation and bookmarks
])

function requiredFeature(page: DemoPage): string | undefined {
  if (allAccounts.has(page.id)) return undefined
  return bindings.get(page.id) ?? page.requiredFeature ?? (page.action ? 'product-pipeline' : undefined)
}

/** Filter before creating any viewer, including history links and stacked previews. */
export function visibleDemos(
  releases: ReadonlyMap<string, ReleaseDemo>, features: ReadonlySet<string>,
): ReadonlyMap<string, ReleaseDemo> {
  const result = new Map<string, ReleaseDemo>()
  for (const [date, demo] of releases) {
    const [first, ...rest] = demo.pages.filter((page) => {
      const feature = requiredFeature(page)
      return feature === undefined ? allAccounts.has(page.id) || !page.id.startsWith('feature-') : features.has(feature)
    })
    if (first) result.set(date, { mode: demo.mode, pages: [first, ...rest] })
  }
  return result
}

/** A missing or older gateway must never make a restricted card public. */
export async function accountDemos(
  releases: ReadonlyMap<string, ReleaseDemo>, signal: AbortSignal,
): Promise<ReadonlyMap<string, ReleaseDemo>> {
  if (![...releases.values()].some(demo => demo.pages.some(page => requiredFeature(page) !== undefined))) {
    return visibleDemos(releases, new Set())
  }
  try {
    const response = await fetch('__gw/release-features', {
      credentials: 'same-origin', cache: 'no-store', signal: AbortSignal.any([signal, AbortSignal.timeout(5000)]),
    })
    if (response.ok) {
      const body: unknown = await response.json()
      if (body && typeof body === 'object' && 'features' in body && Array.isArray(body.features)
        && body.features.every((id: unknown) => typeof id === 'string')) {
        return visibleDemos(releases, new Set<string>(body.features))
      }
    }
  } catch (_error: unknown) {
    // Keep public notices available when feature resolution is offline.
  }
  return visibleDemos(releases, new Set())
}
