/** Keep card geometry and keyboard navigation while offscreen decoders are unmounted. */
import React, { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { AssetCard, type AssetCardProps } from './AssetCard.tsx'

/** One viewport observer per gallery. The last detached cell releases it. */
export class GalleryViewport {
  private observer: IntersectionObserver | undefined
  private readonly cells = new Map<Element, (near: boolean) => void>()

  constructor(private readonly root: React.RefObject<HTMLDivElement | null>) {}

  /**
   * @param cell - Stable layout element.
   * @param update - Called when the card enters or leaves the prefetch region.
   * @returns Cleanup for this cell.
   */
  observe(cell: Element, update: (near: boolean) => void): () => void {
    if (typeof IntersectionObserver === 'undefined') return () => {}
    this.observer ??= new IntersectionObserver((entries) => {
      for (const entry of entries) this.cells.get(entry.target)?.(entry.isIntersecting)
    }, { root: this.root.current, rootMargin: '480px 0px' })
    this.cells.set(cell, update)
    this.observer.observe(cell)
    return () => {
      this.observer?.unobserve(cell)
      this.cells.delete(cell)
      if (!this.cells.size) {
        this.observer?.disconnect()
        this.observer = undefined
      }
    }
  }
}

/**
 * @param props - Card actions and the gallery's viewport observer.
 * @returns A focusable placeholder outside the viewport, or the interactive card.
 */
export function GalleryCard({ viewport, ...props }: AssetCardProps & { viewport: GalleryViewport }): React.ReactElement {
  const cell = useRef<HTMLDivElement>(null)
  const [near, setNear] = useState(() => typeof IntersectionObserver === 'undefined')
  const [focused, setFocused] = useState(false)
  const transfer = useRef(false)
  const activate = props.onSelect ?? props.onOpenDetail
  useEffect(() => {
    const node = cell.current
    if (!node) return
    return viewport.observe(node, setNear)
  }, [viewport])
  useLayoutEffect(() => {
    if (!transfer.current) return
    transfer.current = false
    cell.current?.querySelector<HTMLElement>('[role="button"]')?.focus({ preventScroll: true })
  }, [focused])
  return (
    <div
      ref={cell}
      style={{ minWidth: 0, width: '100%', aspectRatio: String(props.aspectRatio ?? 4 / 3) }}
      onFocus={() =>{  setFocused(true) }}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setFocused(false)
      }}
    >
      {near || focused ? <AssetCard {...props} nearViewport /> : (
        <div
          tabIndex={0}
          role="button"
          aria-label={props.asset.name}
          style={{ width: '100%', height: '100%' }}
          onFocus={() => { transfer.current = true }}
          onClick={() => activate?.(props.asset)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' || event.key === ' ') {
              event.preventDefault()
              activate?.(props.asset)
            }
          }}
        />
      )}
    </div>
  )
}
