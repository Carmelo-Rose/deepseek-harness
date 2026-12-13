/**
 * Restrained motion helpers: capability checks, FLIP target measurement, and
 * shared-element morph ghost creation for the Media Library gallery.
 * @module @deepseek-ai/dsh-client-ui-media-library/src/client/motion
 */

/** Viewport-relative rectangle used for FLIP layout and Lightbox morph calculations. */
export interface MorphRect {
  readonly left: number
  readonly top: number
  readonly width: number
  readonly height: number
}

const DEFAULT_FALLBACK_ASPECT = 4 / 3
const LIGHTBOX_MAX_STAGE_WIDTH = 880
const LIGHTBOX_MOBILE_BREAKPOINT = 767
const LIGHTBOX_CHROME_HEIGHT_DESKTOP = 180
const LIGHTBOX_CHROME_HEIGHT_MOBILE = 220
const LIGHTBOX_MIN_STAGE_HEIGHT = 120

/**
 * Determine whether the user prefers reduced motion.
 * @returns true when `(prefers-reduced-motion: reduce)` matches.
 */
export function prefersReducedMotion(): boolean {
  return typeof window !== 'undefined'
    && typeof window.matchMedia === 'function'
    && window.matchMedia('(prefers-reduced-motion: reduce)').matches
}

/**
 * Check whether the Web Animations API (`Element.prototype.animate`) is available.
 * @returns true in browsers supporting `element.animate()`, false in jsdom or legacy runtimes.
 */
export function supportsWebAnimations(): boolean {
  return typeof Element !== 'undefined' && typeof Element.prototype.animate === 'function'
}

/**
 * Check whether the primary input mechanism supports true hover states.
 * @returns true when `(hover: hover)` matches or when `matchMedia` is unavailable.
 */
export function supportsHoverPointer(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return true
  return window.matchMedia('(hover: hover)').matches
}

/**
 * Find the rendered card element matching a composite `sourceId:id` asset key.
 * @param root - container element holding rendered gallery cards.
 * @param assetKey - composite asset key matching `data-asset-key`.
 * @returns matching card element, or null when absent.
 */
export function findAssetCardElement(root: HTMLElement | null, assetKey: string): HTMLElement | null {
  if (root === null) return null
  const nodes = root.querySelectorAll<HTMLElement>('[data-asset-key]')
  for (const node of nodes) {
    if (node.dataset.assetKey === assetKey) return node
  }
  return null
}

/**
 * Compute the centered stage media rectangle inside a Lightbox stage wrapper.
 * @param stageWrapRect - bounding rectangle of `.lbStageWrap`.
 * @param mediaWidth - natural pixel width when known.
 * @param mediaHeight - natural pixel height when known.
 * @param fallbackAspect - aspect ratio fallback (width / height) when metadata is unavailable.
 * @returns viewport-relative target rectangle matching `.lbImg`/`.lbVideo` sizing rules.
 */
export function computeLightboxMediaRect(
  stageWrapRect: MorphRect,
  mediaWidth: number | undefined,
  mediaHeight: number | undefined,
  fallbackAspect: number,
): MorphRect {
  const viewportW = typeof window !== 'undefined' ? window.innerWidth : 1280
  const viewportH = typeof window !== 'undefined' ? window.innerHeight : 800
  const chromeHeight = viewportW <= LIGHTBOX_MOBILE_BREAKPOINT
    ? LIGHTBOX_CHROME_HEIGHT_MOBILE
    : LIGHTBOX_CHROME_HEIGHT_DESKTOP
  const maxW = Math.min(stageWrapRect.width, LIGHTBOX_MAX_STAGE_WIDTH)
  const maxH = Math.min(stageWrapRect.height, Math.max(LIGHTBOX_MIN_STAGE_HEIGHT, viewportH - chromeHeight))

  let width: number
  let height: number
  if (
    mediaWidth !== undefined
    && mediaHeight !== undefined
    && Number.isFinite(mediaWidth)
    && Number.isFinite(mediaHeight)
    && mediaWidth > 0
    && mediaHeight > 0
  ) {
    const scale = Math.min(1, maxW / mediaWidth, maxH / mediaHeight)
    width = mediaWidth * scale
    height = mediaHeight * scale
  } else {
    const ratio = Number.isFinite(fallbackAspect) && fallbackAspect > 0
      ? fallbackAspect
      : DEFAULT_FALLBACK_ASPECT
    width = Math.min(maxW, maxH * ratio)
    height = width / ratio
  }

  return {
    left: stageWrapRect.left + (stageWrapRect.width - width) / 2,
    top: stageWrapRect.top + (stageWrapRect.height - height) / 2,
    width,
    height,
  }
}

/**
 * Create a fixed-position shared-element morph ghost clones from an image or ready video frame.
 * @param sourceMedia - live image or video element to snapshot.
 * @param fallbackImageUrl - fallback image URL when `sourceMedia` is absent or unrendered.
 * @param rect - starting viewport rectangle.
 * @param borderRadius - starting border radius CSS string.
 * @param className - CSS class applied to the fixed ghost wrapper.
 * @returns constructed ghost element ready to append to `document.body`, or null when unavailable.
 */
export function createMorphGhost(
  sourceMedia: HTMLImageElement | HTMLVideoElement | null,
  fallbackImageUrl: string | undefined,
  rect: MorphRect,
  borderRadius: string,
  className: string | undefined,
): HTMLDivElement | null {
  const ghost = document.createElement('div')
  if (className !== undefined) ghost.className = className
  ghost.style.left = `${rect.left}px`
  ghost.style.top = `${rect.top}px`
  ghost.style.width = `${rect.width}px`
  ghost.style.height = `${rect.height}px`
  ghost.style.borderRadius = borderRadius

  if (sourceMedia instanceof HTMLVideoElement) {
    if (sourceMedia.readyState < 2 || sourceMedia.videoWidth <= 0 || sourceMedia.videoHeight <= 0) {
      return null
    }
    const canvas = document.createElement('canvas')
    canvas.width = sourceMedia.videoWidth
    canvas.height = sourceMedia.videoHeight
    canvas.style.width = '100%'
    canvas.style.height = '100%'
    canvas.style.objectFit = 'cover'
    canvas.style.display = 'block'
    try {
      const ctx = canvas.getContext('2d')
      if (ctx === null) return null
      ctx.drawImage(sourceMedia, 0, 0, canvas.width, canvas.height)
    } catch (error: unknown) {
      // Cross-origin or unloaded video surfaces fall back cleanly to fade transition.
      void error
      return null
    }
    ghost.appendChild(canvas)
    return ghost
  }

  const imgSrc = (sourceMedia instanceof HTMLImageElement ? (sourceMedia.currentSrc || sourceMedia.src) : '')
    || fallbackImageUrl
    || ''
  if (imgSrc === '') return null

  const img = document.createElement('img')
  img.src = imgSrc
  img.alt = ''
  img.style.width = '100%'
  img.style.height = '100%'
  img.style.objectFit = 'cover'
  img.style.display = 'block'
  ghost.appendChild(img)
  return ghost
}
