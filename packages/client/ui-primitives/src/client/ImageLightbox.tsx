import type { HTMLAttributes } from 'react'
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import {
  IconChevronLeftOutlineRegular, IconChevronRightOutlineRegular, IconCloseOutlineRegular,
  IconDownloadOutlineRegular, IconLoadingOutlineRegular,
} from './contract/icons.ts'
import { menuPopupSelector } from './useModalLayer.ts'
import css from './ImageLightbox.module.css'

/** Lightbox strings the owner resolves from its own locale namespace. */
export interface ImageLightboxLabels {
  /** Accessible name of the preview dialog. */
  dialog: string
  /** Optional visible title identifying the media in this preview. */
  title?: string
  /** Accessible label of the close control. */
  close: string
  /** Accessible label of the download control when download is enabled. */
  download?: string
  /** Optional message to show when the main frame fails to load. */
  failed?: string
  /** Accessible label of the previous-image control when navigation is enabled. */
  prev?: string
  /** Accessible label of the next-image control when navigation is enabled. */
  next?: string
  /** Visible position, such as "第 2 / 共 9 张", shown with a multi-image strip. */
  position?: string
}

/** One selectable frame in a multi-image lightbox. */
export interface ImageLightboxThumbnail {
  /** Image URL for this frame. */
  src: string
  /** Accessible name of the thumbnail control. */
  label: string
}

type ImageLightboxGestures = Pick<HTMLAttributes<HTMLElement>, 'onContextMenu' | 'onKeyDown' | 'tabIndex'>

function StripFrame({ src, label, current, deferred, index, onSelect }: {
  deferred: boolean
  src: string
  label: string
  current: boolean
  index: number
  onSelect: (index: number) => void
}) {
  const ref = useRef<HTMLButtonElement | null>(null)
  const stripImage = useRef<HTMLImageElement | null>(null)
  const [near, setNear] = useState(() => typeof IntersectionObserver === 'undefined')
  const select = useCallback(() => { onSelect(index) }, [onSelect, index])
  useEffect(() => {
    const button = ref.current
    const root = button?.parentElement ?? null
    if (near || button === null || root === null || typeof IntersectionObserver === 'undefined') return
    const observer = new IntersectionObserver((entries) => {
      if (entries.some(entry => entry.isIntersecting)) setNear(true)
    }, { root, rootMargin: '64px' })
    observer.observe(button)
    return () => { observer.disconnect() }
  }, [near])
  useLayoutEffect(() => {
    const image = stripImage.current
    if (!image) return
    if (!image.hasAttribute('src')) image.src = src
    return () => { if (!image.complete) image.removeAttribute('src') }
  }, [near, src, deferred])
  return (
    <button
      ref={ref}
      type="button"
      className={css.thumb}
      aria-label={label}
      aria-current={current ? 'true' : undefined}
      onClick={select}
    >
      {near && !deferred && <img ref={stripImage} src={src} alt="" fetchPriority="low" />}
    </button>
  )
}

function LightboxImage({ src, alt, failedLabel, contextMenuProps, imageRef, onFailure, onLoad, previewSrc }: {
  src: string
  alt: string
  failedLabel: string
  contextMenuProps: ImageLightboxGestures | undefined
  imageRef: (node: HTMLImageElement | null) => void
  onFailure: () => void
  onLoad: () => void
  previewSrc: string | undefined
}) {
  const [failed, setFailed] = useState(false)
  const [loaded, setLoaded] = useState(false)
  if (failed) return <p className={css.failure} role="alert">{failedLabel}</p>
  return <>
    <img ref={imageRef} className={css.image} src={src} alt={alt} draggable={false}
      fetchPriority={previewSrc === undefined ? undefined : 'high'} {...contextMenuProps}
      onLoad={() => { setLoaded(true); onLoad() }} onError={() => { onFailure(); setFailed(true) }} />
    {!loaded && previewSrc !== undefined && <img className={css.preview} src={previewSrc} alt="" aria-hidden="true" />}
    {!loaded && <span className={css.loading} data-preview={previewSrc !== undefined || undefined} aria-hidden="true"><IconLoadingOutlineRegular size={24} /></span>}
  </>
}

/** Drop a measured frame so the strip cannot stay wider than a missing image. */
function releaseFrame(frame: HTMLDivElement | null): void {
  if (frame === null) return
  frame.style.width = ''
  frame.style.minHeight = ''
  frame.removeAttribute('data-frame')
}

/** A press on the image, a control, or an open image menu stays in the preview. */
function keepsPreviewOpen(target: EventTarget): boolean {
  /* v8 ignore next -- pointer hit testing reports an Element, not a text node or window. */
  if (!(target instanceof Element)) return false
  return target.closest('img, button, [role="menu"]') !== null
}

/**
 * Document-level original-image preview opened by clicking a thumbnail.
 * Closes on Escape, the close control, a press outside the image, or a click on
 * the image that did not pan. Restores focus to the opener on unmount. A control
 * or an open image menu keeps the preview open. The frame matches the rendered
 * image. The thumbnail strip centers frames that fit and scrolls the rest
 * inside that width, so the strip does not extend the area that stays open.
 * Rendered through a body portal: an opener inside a transformed or filtered
 * ancestor would otherwise trap the fixed backdrop in that ancestor's box
 * instead of covering the viewport.
 *
 * Optional `onPrev` / `onNext` add arrow-key and on-screen gallery navigation.
 * More than one thumbnail also shows `labels.position` and a selectable strip.
 * Strip images load as each frame nears the strip; the buttons stay mounted.
 * With a failure label, an image loading indicator replaces the main image;
 * a gallery retains its previous dimensions until the next image loads.
 * Wheel over the image zooms between 1× and 4× toward the cursor; while zoomed,
 * drag pans the frame. Zoom and pan reset when the frame changes or scale returns to 1×.
 * The preview image is not natively draggable so pan does not start a file drop.
 * Optional `onDownload` with `labels.download` adds a save control beside close.
 *
 * @param props.src - the original image URL.
 * @param props.alt - the image's alt text.
 * @param props.labels - dialog and close-control strings, with optional title, failure and gallery strings.
 * @param props.contextMenuProps - optional original-image gesture bindings.
 * @param props.previewSrc - optional low-resolution image shown while the original loads.
 * @param props.onImageLoad - called when the current original finishes loading.
 * @param props.onClose - dismiss callback owned by the opener.
 * @param props.onDownload - save the visible frame; omitted when the opener has no save path.
 * @param props.onPrev - go to the previous image in the owning gallery.
 * @param props.onNext - go to the next image in the owning gallery.
 * @param props.thumbnails - page-ordered frames; a strip appears only when there are two or more.
 * @param props.thumbnailIndex - index of the frame currently shown.
 * @param props.onSelectThumbnail - show the frame at this index.
 * @returns the modal preview dialog.
 */
export function ImageLightbox({
  src, alt, labels, onClose, onDownload, onPrev, onNext, thumbnails, thumbnailIndex,
  onSelectThumbnail, contextMenuProps, previewSrc, onImageLoad,
}: {
  src: string
  alt: string
  labels: ImageLightboxLabels
  onClose: () => void
  onDownload?: () => void
  onPrev?: () => void
  onNext?: () => void
  thumbnails?: readonly ImageLightboxThumbnail[]
  thumbnailIndex?: number
  onSelectThumbnail?: (index: number) => void
  contextMenuProps?: ImageLightboxGestures | undefined
  previewSrc?: string | undefined
  onImageLoad?: (() => void) | undefined
}) {
  const dialogRef = useRef<HTMLDivElement | null>(null)
  const closeRef = useRef<HTMLButtonElement | null>(null)
  const restoreRef = useRef<HTMLElement | null>(null)
  const onPrevRef = useRef(onPrev)
  const onNextRef = useRef(onNext)
  const onCloseRef = useRef(onClose)
  const stageRef = useRef<HTMLDivElement | null>(null)
  const galleryRef = useRef<HTMLDivElement | null>(null)
  const imageRef = useRef<HTMLImageElement | null>(null)
  const [imageNode, setImageNode] = useState<HTMLImageElement | null>(null)
  const [scale, setScale] = useState(1)
  const [offset, setOffset] = useState({ x: 0, y: 0 })
  const scaleRef = useRef(1)
  const offsetRef = useRef({ x: 0, y: 0 })
  scaleRef.current = scale
  offsetRef.current = offset
  // Do not let the temporary gallery width start a strip of network reads before the
  // first full picture. Once released, the strip remains available while paging.
  const [stripReady, setStripReady] = useState(false)
  const [imageState, setImageState] = useState({ src, settled: false })
  if (imageState.src !== src) setImageState({ src, settled: false })
  const imageSettled = imageState.src === src && imageState.settled
  const bindImage = useCallback((node: HTMLImageElement | null) => {
    const previous = imageRef.current
    const frame = galleryRef.current
    if (node === null && previous !== null && frame?.hasAttribute('data-frame')) {
      frame.style.minHeight = `${frame.getBoundingClientRect().height}px`
    }
    imageRef.current = node
    setImageNode(node)
  }, [])
  useLayoutEffect(() => {
    const current = imageRef.current
    if (!current || previewSrc === undefined) return
    if (!current.hasAttribute('src')) current.src = src
    return () => { if (!current.complete) current.removeAttribute('src') }
  }, [src, previewSrc])
  const onFailure = useCallback(() => {
    releaseFrame(galleryRef.current)
    setStripReady(true)
    setImageState({ src, settled: true })
  }, [src])
  onPrevRef.current = onPrev
  onNextRef.current = onNext
  onCloseRef.current = onClose
  const gallery = thumbnails !== undefined && thumbnails.length > 1
    && onSelectThumbnail !== undefined && labels.position !== undefined
    ? { frames: thumbnails, select: onSelectThumbnail, position: labels.position }
    : undefined
  const showStrip = gallery !== undefined
  const canDownload = onDownload !== undefined && labels.download !== undefined
  const handleImageLoaded = useCallback(() => {
    setStripReady(true)
    setImageState({ src, settled: true })
    onImageLoad?.()
  }, [src, onImageLoad])
  const image = labels.failed === undefined
    ? <img key={src} ref={bindImage} className={css.image} src={src} alt={alt} draggable={false} {...contextMenuProps}
      onError={onFailure} onLoad={onImageLoad} />
    : <LightboxImage key={src} src={src} alt={alt} failedLabel={labels.failed} contextMenuProps={contextMenuProps}
      imageRef={bindImage} onFailure={onFailure} previewSrc={previewSrc}
      onLoad={handleImageLoaded} />

  useEffect(() => {
    setScale(1)
    setOffset({ x: 0, y: 0 })
  }, [src])

  useLayoutEffect(() => {
    const node = imageNode
    if (node === null) return
    const idle = scale === 1 && offset.x === 0 && offset.y === 0
    let transform: string
    if (idle) transform = ''
    else if (offset.x === 0 && offset.y === 0) transform = `scale(${String(scale)})`
    else transform = `translate(${String(offset.x)}px, ${String(offset.y)}px) scale(${String(scale)})`
    node.style.transform = transform
    node.style.transformOrigin = 'center center'
    node.style.cursor = scale > 1 ? 'grab' : ''
  }, [imageNode, scale, offset])

  useEffect(() => {
    const node = imageNode
    if (node === null) return
    const onWheel = (event: WheelEvent): void => {
      event.preventDefault()
      event.stopPropagation()
      const current = scaleRef.current
      const step = event.deltaY < 0 ? 0.15 : -0.15
      const next = Math.min(4, Math.max(1, Math.round((current + step) * 100) / 100))
      if (next === current) return
      if (next === 1) {
        setScale(1)
        setOffset({ x: 0, y: 0 })
        return
      }
      const rect = node.getBoundingClientRect()
      const dx = event.clientX - (rect.left + rect.width / 2)
      const dy = event.clientY - (rect.top + rect.height / 2)
      const factor = next / current
      const origin = offsetRef.current
      setScale(next)
      setOffset({
        x: Math.round((origin.x + dx * (1 - factor)) * 100) / 100,
        y: Math.round((origin.y + dy * (1 - factor)) * 100) / 100,
      })
    }
    const clickSlop = 4
    let press: {
      pointerId: number
      startX: number
      startY: number
      originX: number
      originY: number
      moved: boolean
    } | null = null
    const onPointerDown = (event: PointerEvent): void => {
      if (event.button !== 0) return
      press = {
        pointerId: event.pointerId,
        startX: event.clientX,
        startY: event.clientY,
        originX: offsetRef.current.x,
        originY: offsetRef.current.y,
        moved: false,
      }
      if (scaleRef.current > 1) {
        if (typeof node.setPointerCapture === 'function') node.setPointerCapture(event.pointerId)
        node.style.cursor = 'grabbing'
      }
    }
    const onPointerMove = (event: PointerEvent): void => {
      if (press === null || event.pointerId !== press.pointerId) return
      const dx = event.clientX - press.startX
      const dy = event.clientY - press.startY
      if (!press.moved && (dx * dx + dy * dy) > clickSlop * clickSlop) press.moved = true
      if (scaleRef.current <= 1) return
      setOffset({
        x: press.originX + dx,
        y: press.originY + dy,
      })
    }
    const endPress = (event: PointerEvent): void => {
      if (press === null || event.pointerId !== press.pointerId) return
      const { moved } = press
      press = null
      node.style.cursor = scaleRef.current > 1 ? 'grab' : ''
      if (event.type === 'pointerup' && !moved) onCloseRef.current()
    }
    node.addEventListener('wheel', onWheel, { passive: false })
    node.addEventListener('pointerdown', onPointerDown)
    node.addEventListener('pointermove', onPointerMove)
    node.addEventListener('pointerup', endPress)
    node.addEventListener('pointercancel', endPress)
    return () => {
      node.removeEventListener('wheel', onWheel)
      node.removeEventListener('pointerdown', onPointerDown)
      node.removeEventListener('pointermove', onPointerMove)
      node.removeEventListener('pointerup', endPress)
      node.removeEventListener('pointercancel', endPress)
    }
  }, [imageNode])

  useLayoutEffect(() => {
    const frame = galleryRef.current
    if (frame === null) return
    const stage = stageRef.current
    /* v8 ignore next -- gallery layout runs only after the stage ref is set. */
    if (stage === null) return
    // max-content follows the intrinsic width, not the height-limited rendered width.
    let probing = false
    const probe = (): void => {
      if (probing) return
      const current = imageRef.current
      if (current === null) {
        return
      }
      if (labels.failed !== undefined && (!current.complete || current.naturalWidth === 0 || frame.hasAttribute('data-loading'))) return
      frame.style.minHeight = ''
      probing = true
      try {
        const previous = frame.style.width
        const framed = frame.hasAttribute('data-frame')
        frame.style.width = ''
        frame.removeAttribute('data-frame')
        const natural = current.getBoundingClientRect().width
        if (!(natural > 0)) {
          if (framed) frame.setAttribute('data-frame', '')
          frame.style.width = previous
          return
        }
        frame.setAttribute('data-frame', '')
        frame.style.width = `${natural}px`
        const locked = current.getBoundingClientRect().width
        if (locked > 0 && Math.abs(locked - natural) >= 0.5) frame.style.width = `${locked}px`
      } finally {
        probing = false
      }
    }
    const shrink = (): void => {
      if (probing) return
      const current = imageRef.current
      if (current === null) return
      if (labels.failed !== undefined && (!current.complete || current.naturalWidth === 0 || frame.hasAttribute('data-loading'))) return
      if (!frame.hasAttribute('data-frame')) {
        probe()
        return
      }
      const rendered = current.getBoundingClientRect().width
      const styled = Number.parseFloat(frame.style.width)
      if (rendered > 0 && rendered + 0.5 < styled) frame.style.width = `${rendered}px`
    }
    const current = imageRef.current
    current?.addEventListener('load', probe)
    let observer: ResizeObserver | undefined
    if (typeof ResizeObserver === 'function') {
      observer = new ResizeObserver((entries) => {
        for (const entry of entries) {
          if (entry.target === stage) probe()
          else shrink()
        }
      })
      observer.observe(stage)
      if (current !== null) observer.observe(current)
    } else {
      window.addEventListener('resize', probe)
    }
    probe()
    return () => {
      current?.removeEventListener('load', probe)
      observer?.disconnect()
      window.removeEventListener('resize', probe)
    }
  }, [src, showStrip, imageNode, imageSettled, labels.failed])

  useEffect(() => {
    const current = dialogRef.current?.querySelector<HTMLElement>('[aria-current="true"]')
    if (typeof current?.scrollIntoView === 'function') {
      current.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    }
  }, [thumbnailIndex, src])

  useEffect(() => {
    restoreRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
    closeRef.current?.focus()
    const onKeyDown = (event: globalThis.KeyboardEvent): void => {
      // A portaled image menu owns Escape and Tab until it returns focus.
      if (event.defaultPrevented || document.activeElement?.closest(menuPopupSelector)) return
      if (event.key === 'Escape') {
        event.stopPropagation()
        onClose()
        return
      }
      if (event.key === 'Tab') {
        // Keep focus inside the dialog: cycle its own controls only.
        event.preventDefault()
        const controls = [...(dialogRef.current?.querySelectorAll('button') ?? [])]
        const index = controls.indexOf(document.activeElement as HTMLButtonElement)
        const step = event.shiftKey ? -1 : 1
        controls[(index + step + controls.length) % controls.length]?.focus()
        return
      }
      if (event.key === 'ArrowLeft' && onPrevRef.current !== undefined) {
        event.preventDefault()
        event.stopPropagation()
        onPrevRef.current()
      } else if (event.key === 'ArrowRight' && onNextRef.current !== undefined) {
        event.preventDefault()
        event.stopPropagation()
        onNextRef.current()
      }
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => {
      window.removeEventListener('keydown', onKeyDown, true)
      restoreRef.current?.focus()
    }
  }, [onClose])

  return createPortal(
    <div
      ref={dialogRef}
      className={css.backdrop}
      role="dialog"
      aria-modal="true"
      aria-label={labels.dialog}
      data-image-lightbox=""
      onMouseDown={(event) => { if (!keepsPreviewOpen(event.target)) onClose() }}
    >
      <div ref={stageRef} className={css.stage} data-title={labels.title !== undefined || undefined}>
        <div className={css.mask} aria-hidden="true" />
        {labels.title !== undefined && <p className={css.title} aria-hidden="true">{labels.title}</p>}
        {onPrev !== undefined && labels.prev !== undefined && (
          <button type="button" className={css.prev} aria-label={labels.prev} onClick={onPrev}>
            <IconChevronLeftOutlineRegular size={16} />
          </button>
        )}
        {gallery === undefined ? image : (
          <div ref={galleryRef} className={css.gallery} data-loading={labels.failed !== undefined && !imageSettled || undefined}>
            {image}
            <p className={css.position} aria-live="polite">{gallery.position}</p>
            <div className={css.thumbs}>
              {gallery.frames.map((frame, index) => (
                <StripFrame
                  key={frame.src}
                  src={frame.src}
                  label={frame.label}
                  deferred={previewSrc !== undefined && labels.failed !== undefined && !stripReady && index !== thumbnailIndex}
                  current={index === thumbnailIndex}
                  index={index}
                  onSelect={gallery.select}
                />
              ))}
            </div>
          </div>
        )}
        {onNext !== undefined && labels.next !== undefined && (
          <button type="button" className={css.next} aria-label={labels.next} onClick={onNext}>
            <IconChevronRightOutlineRegular size={16} />
          </button>
        )}
        <div className={css.actions}>
          {canDownload && <button type="button" className={css.action} aria-label={labels.download} onClick={onDownload}>
            <IconDownloadOutlineRegular size={16} />
          </button>}
          <button ref={closeRef} type="button" className={css.action} aria-label={labels.close} onClick={onClose}>
            <IconCloseOutlineRegular size={16} />
          </button>
        </div>
      </div>
    </div>,
    document.body,
  )
}
