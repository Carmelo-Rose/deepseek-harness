/** Web-only media references. Files live outside the client build. */
import type { ReleaseExperience } from '@deepseek-ai/dsh-ui-product-pipeline/client'
import type { ReleaseNoteItem } from '../types.ts'
import { isReleaseDate } from './notes.ts'

/** A publisher supplies filenames, never external URLs or executable actions. */
export interface DemoPage {
  readonly id: string
  readonly title: ReleaseNoteItem
  readonly summary: ReleaseNoteItem
  readonly video: string
  readonly poster: string
  /** Gateway catalog id required for this demonstration. */
  readonly requiredFeature?: string
  readonly action?: ReleaseExperience
}

/** Only a confirmed note with a matching date can surface these pages. */
export interface ReleaseDemo {
  readonly mode: 'card' | 'dialog'
  readonly pages: readonly [DemoPage, ...DemoPage[]]
}

/** Optional product support is resolved at use time, including in history. */
export interface DemoAccess {
  readonly releases: ReadonlyMap<string, ReleaseDemo>
  readonly available: (action: ReleaseExperience) => Promise<boolean>
  readonly launch: (action: ReleaseExperience, signal: AbortSignal) => Promise<void>
}

/**
 * Reject path segments, schemes and query strings before composing local URLs.
 * @param releases - reviewed, typed entries in release order.
 * @returns presentations keyed by the existing release date.
 */
export function releaseDemos(releases: readonly (ReleaseDemo & { readonly date: string })[]): ReadonlyMap<string, ReleaseDemo> {
  const result = new Map<string, ReleaseDemo>()
  for (const { date, mode, pages } of releases) {
    if (!isReleaseDate(date) || result.has(date)) throw /* plain-error: releaseDemos throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error(`Invalid or duplicate demo date: ${date}`)
    const seen = new Set<string>()
    const resolved = pages.map((page): DemoPage => {
      const { id, video, poster, action } = page
      if (seen.has(id) || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(id) || reservedName(id)
        || reservedName(video)
        || !/^[a-zA-Z0-9][a-zA-Z0-9_-]*\.(mp4|webm|gif)$/.test(video) || !imageFile(poster)
        || (action?.kind === 'example' && !imageFile(action.imageUrl))) {
        throw /* plain-error: releaseDemos throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error(`Invalid release media: ${date}/${id}`)
      }
      seen.add(id)
      const base = `./release-media/${date}/${id}/`
      return {
        ...page, video: base + video, poster: base + poster,
        ...action?.kind === 'example' ? { action: { ...action, imageUrl: base + action.imageUrl } } : {},
      }
    })
    const [first, ...rest] = resolved
    if (first !== undefined) result.set(date, { mode, pages: [first, ...rest] })
  }
  return result
}

function imageFile(file: string): boolean {
  return !reservedName(file) && /^[a-zA-Z0-9][a-zA-Z0-9_-]*\.(png|jpe?g|webp)$/.test(file)
}

function reservedName(file: string): boolean {
  return /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(file)
}
