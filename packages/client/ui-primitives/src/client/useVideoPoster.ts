/** Shared, viewport-aware video poster requests for library and studio cards. */
import { useEffect, useState, type Dispatch, type SetStateAction } from 'react'

interface Poster {
  readonly blob: Blob
  readonly reusable: boolean
  readonly durationSeconds: number | undefined
}

interface Entry {
  readonly controller: AbortController
  readonly result: Promise<Poster>
  users: number
  bytes: number
}

// Only compressed, versioned posters are retained. Each visible card owns its object URL.
const cache = new Map<string, Entry>()
const maxBytes = 24 * 1024 * 1024
let bytes = 0

function trim(): void {
  for (const [key, entry] of cache) {
    if (bytes <= maxBytes && cache.size <= 128) break
    if (entry.users !== 0) continue
    cache.delete(key)
    bytes -= entry.bytes
  }
}

async function requestPoster(url: string, signal: AbortSignal): Promise<Poster> {
  const response = await fetch(url, { signal })
  if (!response.ok || !response.headers.get('content-type')?.startsWith('image/')) {
    throw /* plain-error: requestPoster throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('Video poster unavailable')
  }
  const duration = Number(response.headers.get('x-media-duration-seconds'))
  const blob = await response.blob()
  if (!blob.size) throw /* plain-error: requestPoster throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('Empty video poster')
  const policy = response.headers.get('cache-control')?.split(',').map(value => value.trim()) ?? []
  const scoped = new URL(url, window.location.href).searchParams.has('posterScope')
  const reusable = !policy.includes('no-store') && (policy.includes('immutable') || (scoped && !!response.headers.get('etag')))
  return { blob, reusable, durationSeconds: Number.isFinite(duration) && duration > 0 ? duration : undefined }
}

function acquire(url: string): Entry {
  const hit = cache.get(url)
  if (hit !== undefined) {
    cache.delete(url)
    cache.set(url, hit)
    hit.users++
    return hit
  }
  const controller = new AbortController()
  const entry: Entry = { controller, users: 1, bytes: 0, result: requestPoster(url, controller.signal) }
  cache.set(url, entry)
  void entry.result.then(({ blob, reusable }) => {
    if (cache.get(url) !== entry) return
    // Shared and unscoped rows must revalidate before another card can display the image.
    if (!reusable) {
      cache.delete(url)
      return
    }
    entry.bytes = blob.size
    bytes += entry.bytes
    trim()
  }, () => {
    if (cache.get(url) === entry) cache.delete(url)
  })
  return entry
}

interface Loaded {
  readonly url: string
  readonly src?: string
  readonly durationSeconds?: number | undefined
  readonly failed?: boolean
}

/**
 * Choose a poster for a cover-fitted tile, allowing for portrait video cropped to landscape.
 * @param url - versioned video thumbnail URL, or undefined for a non-video card.
 * @returns a container ref and the current poster's image URL, duration and failure state.
 */
export function useVideoPoster(url: string | undefined): {
  readonly ref: Dispatch<SetStateAction<HTMLElement | null>>
  readonly src: string | undefined
  readonly durationSeconds: number | undefined
  readonly failed: boolean
} {
  const [node, ref] = useState<HTMLElement | null>(null)
  const [target, setTarget] = useState<string>()
  const [loaded, setLoaded] = useState<Loaded>()
  useEffect(() => {
    if (!url || !node) return
    let near = typeof IntersectionObserver === 'undefined'
    const update = (): void => {
      if (!near) {
        setTarget(undefined)
        return
      }
      const longest = Math.max(node.clientWidth, node.clientHeight) * (window.devicePixelRatio || 1)
      const edge = longest * 16 / 9 > 720 ? 1080 : 720
      setTarget(`${url}&edge=${edge}&pv=2`)
    }
    // A picker scrolls inside an overlay. Viewport rootMargin alone would be clipped by it.
    let root = node.parentElement
    while (root && !/auto|scroll/u.test(getComputedStyle(root).overflowY)) root = root.parentElement
    const observer = near ? undefined : new IntersectionObserver(([entry]) => {
      near = entry?.isIntersecting === true
      update()
    }, { root, rootMargin: '220px 0px' })
    const resize = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(update)
    observer?.observe(node)
    resize?.observe(node)
    window.addEventListener('resize', update)
    update()
    return () => {
      observer?.disconnect()
      resize?.disconnect()
      window.removeEventListener('resize', update)
    }
  }, [node, url])

  const key = url && target?.startsWith(url + '&edge=') ? target : undefined
  useEffect(() => {
    if (!key || !url) {
      setLoaded(undefined)
      return
    }
    const entry = acquire(key)
    let active = true
    let src: string | undefined
    void entry.result.then((poster) => {
      if (!active) return
      src = URL.createObjectURL(poster.blob)
      setLoaded({ url, src, durationSeconds: poster.durationSeconds })
    }).catch(() => {
      if (active) setLoaded({ url, failed: true })
    })
    return () => {
      active = false
      if (src) URL.revokeObjectURL(src)
      entry.users--
      if (!entry.users && !entry.bytes && cache.get(key) === entry) {
        cache.delete(key)
        entry.controller.abort()
      }
      trim()
    }
  }, [key, url])
  const current = loaded?.url === url ? loaded : undefined
  return { ref, src: current?.src, durationSeconds: current?.durationSeconds, failed: current?.failed === true }
}
