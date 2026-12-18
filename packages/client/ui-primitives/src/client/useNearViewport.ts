/**
 * Deferral hook for image tiles: a transcript holds every message it has
 * loaded, so a session full of pictures mounts every tile at once and each one
 * that fetches on mount pays for bytes nobody is looking at.
 */
import { useEffect, useState } from 'react'

/**
 * Report whether one element has reached within `rootMargin` of the viewport.
 *
 * The answer only rises: a tile that has paid for its bytes keeps them when it
 * scrolls away, so scrolling back is instant and nothing flickers. A runtime
 * without `IntersectionObserver` reports reached from the first render, which
 * restores eager loading rather than leaving tiles empty.
 * @param rootMargin - viewport margin that decides how far ahead loading starts.
 * @returns `attach` for the observed element's ref, and whether it was reached.
 */
export function useNearViewport(rootMargin: string): {
  attach: (node: Element | null) => void
  reached: boolean
} {
  const [node, setNode] = useState<Element | null>(null)
  const [reached, setReached] = useState(() => typeof IntersectionObserver === 'undefined')
  useEffect(() => {
    if (reached || node === null) return
    const observer = new IntersectionObserver((entries) => {
      if (entries.some(entry => entry.isIntersecting)) setReached(true)
    }, { rootMargin })
    observer.observe(node)
    return () => { observer.disconnect() }
  }, [node, reached, rootMargin])
  return { attach: setNode, reached }
}
