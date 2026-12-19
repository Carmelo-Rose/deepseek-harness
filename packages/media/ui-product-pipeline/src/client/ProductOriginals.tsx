/** Browse source photos from the product-code picker without changing its selection. */
import { useCallback, useEffect, useRef, useState, type ReactNode, type RefObject } from 'react'
import { IconLoadingOutlineRegular, ImageLightbox } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { TranslateNS } from '@deepseek-ai/dsh-client-ui-slots/client'
import css from './ProductPipelinePanel.module.css'

type WatchOriginal = (element: Element, notify: (near: boolean) => void) => () => void

/** Source photo list pinned to the product whose preview was opened. */
export interface ProductOriginalGallery {
  route: string
  relativePath: string
  code: string
  files: readonly [string, ...string[]]
  /** `mtimeMs-size` for each file. An empty map means the listing had no versions. */
  versions: Readonly<Record<string, string>>
  initialIndex: number
}

/**
 * Share one observer rooted in the scrollable product-code list.
 * @param root - picker scroll container.
 * @param enabled - whether the Host advertises original previews.
 * @param margin - Vertical distance in pixels to start loading before a tile scrolls into view.
 * @returns Registers a tile until it unmounts, reporting entry and exit.
 */
export function useProductOriginalVisibility(root: RefObject<HTMLDivElement | null>, enabled: boolean, margin = 96): WatchOriginal {
  const observerRef = useRef<IntersectionObserver | null>(null)
  const listeners = useRef(new Map<Element, (near: boolean) => void>())

  useEffect(() => {
    if (!enabled || typeof IntersectionObserver === 'undefined') return
    const observer = new IntersectionObserver((entries) => {
      if (observerRef.current !== observer) return
      for (const entry of entries) listeners.current.get(entry.target)?.(entry.isIntersecting)
    }, { root: root.current, rootMargin: `${margin}px 0px` })
    observerRef.current = observer
    for (const element of listeners.current.keys()) observer.observe(element)
    return () => {
      observerRef.current = null
      observer.disconnect()
    }
  }, [enabled, margin, root])

  return useCallback((element, notify) => {
    listeners.current.set(element, notify)
    observerRef.current?.observe(element)
    return () => {
      observerRef.current?.unobserve(element)
      listeners.current.delete(element)
    }
  }, [])
}

function photoHref(route: string, relativePath: string, file: string, rendition: 'thumb' | 'display', version: string | undefined): string {
  const params = new URLSearchParams({ relativePath, file })
  if (rendition === 'thumb') params.set('thumb', '1')
  else params.set('w', '1600')
  if (version !== undefined && version !== '') params.set('v', version)
  return `${route}?${params}`
}

interface OriginalManifest { readonly files: readonly string[]; readonly versions: Readonly<Record<string, string>> }

type Manifest = OriginalManifest | 'failed' | null

function readVersions(value: object): Readonly<Record<string, string>> {
  if (!('versions' in value) || value.versions === undefined) return {}
  const versions: unknown = value.versions
  if (typeof versions !== 'object' || versions === null || Array.isArray(versions)) {
    throw /* plain-error: readVersions throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-pipeline: invalid original preview response')
  }
  const record: Record<string, string> = {}
  for (const [name, version] of Object.entries(versions)) {
    if (typeof version !== 'string' || version === '') {
      throw /* plain-error: readVersions throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-pipeline: invalid original preview response')
    }
    record[name] = version
  }
  return record
}

async function readOriginals(route: string, relativePath: string, signal: AbortSignal, reload: boolean): Promise<OriginalManifest> {
  const response = await fetch(`${route}?${new URLSearchParams({ relativePath })}`, {
    signal,
    ...(reload ? { cache: 'reload' as const } : {}),
  })
  if (!response.ok) throw /* plain-error: readOriginals throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error(`product-pipeline: original preview HTTP ${response.status}`)
  const value: unknown = await response.json()
  if (typeof value !== 'object' || value === null || !('files' in value)) {
    throw /* plain-error: readOriginals throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-pipeline: invalid original preview response')
  }
  const files: unknown = value.files
  if (!Array.isArray(files) || !files.every((file): file is string => typeof file === 'string' && file !== '')) {
    throw /* plain-error: readOriginals throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-pipeline: invalid original preview response')
  }
  return { files, versions: readVersions(value) }
}

/**
 * Overlap the last folder's first screen of authorized image requests with its new catalog request.
 * Only the new listing can display a tile. A warmup never supplies stale gallery metadata.
 */
export class OriginalWarmup {
  private readonly covers = new Map<string, string>()
  private readonly pending = new Map<string, { result: Promise<OriginalManifest>; image: HTMLImageElement; controller: AbortController }>()
  private route = ''
  private expires = 0
  private timer: ReturnType<typeof setTimeout> | undefined

  /** @param path - Product path. @param src - Successfully displayed versioned cover URL. */
  remember(path: string, src: string): void {
    this.covers.delete(path)
    if (this.covers.size >= 32) this.covers.delete(this.covers.keys().next().value ?? '')
    this.covers.set(path, src)
  }

  /** @param route - Current image endpoint. @param folder - Explicitly entered business folder. */
  start(route: string, folder: string): void {
    this.stop()
    this.route = route
    this.expires = performance.now() + 3000
    this.timer = setTimeout(() => { this.stop() }, 3000)
    for (const [path, src] of [...this.covers].reverse()) {
      if (!path.startsWith(folder + '/') || !src.startsWith(route + '?')) continue
      const controller = new AbortController()
      const result = readOriginals(route, path, controller.signal, false)
      // A different query or a cancelled folder change can leave a warmup without a subscriber.
      void result.catch(() => undefined)
      const image = new Image()
      image.decoding = 'async'
      image.src = src
      this.pending.set(path, { result, image, controller })
      if (this.pending.size === 10) break
    }
  }

  /** @param route - Active endpoint. @param path - Visible row. @returns A single-use, freshly requested manifest. */
  take(route: string, path: string): { result: Promise<OriginalManifest>; cancel: () => void } | undefined {
    if (route !== this.route) return undefined
    if (performance.now() >= this.expires) { this.stop(); return undefined }
    const entry = this.pending.get(path)
    this.pending.delete(path)
    if (entry === undefined) return undefined
    return { result: entry.result, cancel: () => { entry.controller.abort(); entry.image.removeAttribute('src') } }
  }

  /** Cancel unused listing requests when the panel closes or changes folders. */
  stop(): void {
    clearTimeout(this.timer)
    this.timer = undefined
    for (const { image, controller } of this.pending.values()) {
      controller.abort()
      image.removeAttribute('src')
    }
    this.pending.clear()
  }
}

/**
 * Show the first loadable thumbnail and open the complete source list on activation.
 * @param props - Host route, row identity, viewport observation, and preview action.
 * @returns A stable-size original-photo control or a missing-image indicator.
 */
export function ProductOriginalThumbnail({ route, relativePath, code, watch, disabled, pendingRefresh, warmup, warmOnReturn, onOpen, t }: {
  route: string
  relativePath: string
  code: string
  watch: WatchOriginal
  disabled: boolean
  /** Paths awaiting their first successful read after the user refreshes the picker. */
  pendingRefresh: { readonly current: Set<string> }
  warmup: OriginalWarmup
  warmOnReturn: boolean
  onOpen: (gallery: ProductOriginalGallery) => void
  t: TranslateNS<'productPipeline'>
}) {
  const frame = useRef<HTMLSpanElement | null>(null)
  const [near, setNear] = useState(() => typeof IntersectionObserver === 'undefined')
  const [manifest, setManifest] = useState<Manifest>(null)
  const [coverIndex, setCoverIndex] = useState(0)
  const [imageStatus, setImageStatus] = useState<'loading' | 'ready' | 'failed'>('loading')
  const hoverTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const hoverImage = useRef<HTMLImageElement | null>(null)
  const cancelHover = useCallback(() => {
    clearTimeout(hoverTimer.current)
    hoverTimer.current = undefined
    hoverImage.current?.removeAttribute('src')
    hoverImage.current = null
  }, [])
  useEffect(() => cancelHover, [cancelHover])
  useEffect(() => {
    if (frame.current === null || typeof IntersectionObserver === 'undefined') return
    return watch(frame.current, setNear)
  }, [watch])

  useEffect(() => {
    if (!near || manifest !== null) return
    const request = new AbortController()
    const pending = pendingRefresh.current
    const reload = pending.has(relativePath)
    const warm = reload ? undefined : warmup.take(route, relativePath)
    void (warm?.result ?? readOriginals(route, relativePath, request.signal, reload)).then(
      (files) => {
        if (request.signal.aborted) return
        pending.delete(relativePath)
        setManifest(files)
      },
      (_error: unknown) => {
        if (!request.signal.aborted) setManifest('failed')
      },
    )
    return () => { request.abort(); warm?.cancel() }
  }, [manifest, near, pendingRefresh, relativePath, route, warmup])

  const retry = (): void => {
    pendingRefresh.current.add(relativePath)
    setManifest(null)
    setCoverIndex(0)
    setImageStatus('loading')
  }

  const files = manifest === 'failed' || manifest === null ? null : manifest.files
  const versions = manifest === 'failed' || manifest === null ? {} : manifest.versions
  const first = files?.[0]
  const cover = files?.[coverIndex]
  const failed = manifest === 'failed' || imageStatus === 'failed'
  const ready = !failed && imageStatus === 'ready'
  const loading = !failed && (manifest === null || imageStatus === 'loading')
  const actionable = failed || ready
  const warmDisplay = (): void => {
    if (!ready || cover === undefined || hoverTimer.current !== undefined || hoverImage.current !== null) return
    hoverTimer.current = setTimeout(() => {
      hoverTimer.current = undefined
      const image = new Image()
      image.fetchPriority = 'low'
      image.decoding = 'async'
      image.src = photoHref(route, relativePath, cover, 'display', versions[cover])
      hoverImage.current = image
    }, 150)
  }
  let ariaLabelKey: 'original.retry.aria' | 'original.open' | 'original.loading'
  if (failed) ariaLabelKey = 'original.retry.aria'
  else if (ready) ariaLabelKey = 'original.open'
  else ariaLabelKey = 'original.loading'
  let tileContent: ReactNode
  if (files?.length === 0) {
    tileContent = <span className={css.originalCaption}>{t('original.empty')}</span>
  } else {
    tileContent = (
      <button
        type="button"
        className={css.originalButton}
        aria-label={t(ariaLabelKey, { code })}
        aria-description={ready && files !== null && files.length > 1 ? t('original.count', { count: files.length }) : undefined}
        aria-disabled={!actionable || undefined}
        data-preview={ready || undefined}
        disabled={disabled}
        tabIndex={actionable ? undefined : -1}
        onMouseEnter={warmDisplay}
        onMouseLeave={cancelHover}
        onFocus={warmDisplay}
        onBlur={cancelHover}
        onClick={(event) => {
          if (failed) {
            retry()
          } else if (ready && first !== undefined && files !== null) {
            event.currentTarget.focus({ preventScroll: true })
            // Let the modal claim the same in-flight URL before dropping the hover image.
            clearTimeout(hoverTimer.current)
            hoverTimer.current = undefined
            hoverImage.current = null
            onOpen({ route, relativePath, code, files: [first, ...files.slice(1)], versions, initialIndex: coverIndex })
          }
        }}
      >
        {!failed && cover !== undefined && (near || imageStatus === 'ready') && (
          <img
            key={coverIndex}
            src={photoHref(route, relativePath, cover, 'thumb', versions[cover])}
            alt=""
            decoding="async"
            className={css.originalImage}
            data-ready={imageStatus === 'ready' || undefined}
            onLoad={(event) => {
              if (warmOnReturn && versions[cover]) warmup.remember(relativePath, event.currentTarget.getAttribute('src') ?? '')
              setImageStatus('ready')
            }}
            onError={() => {
              if (files?.[coverIndex + 1] === undefined) setImageStatus('failed')
              else {
                setCoverIndex(coverIndex + 1)
                setImageStatus('loading')
              }
            }}
          />
        )}
        {near && loading && <span className={css.originalLoading} aria-hidden="true"><IconLoadingOutlineRegular size={16} /></span>}
        {failed && <span className={css.originalCaption}>{t('picker.retry')}</span>}
        {ready && files !== null && files.length > 1 && (
          <span className={css.originalCount} aria-hidden="true">{files.length}</span>
        )}
      </button>
    )
  }
  return <span ref={frame} className={css.originalTile}>
    {tileContent}
  </span>
}

/**
 * Display the selected product's source photos in the shared image lightbox.
 * @param props - opened gallery, localized controls, and dismissal callback.
 * @returns A modal photo browser independent of the selected generation target.
 */
export function ProductOriginalLightbox({ gallery, t, onClose }: {
  gallery: ProductOriginalGallery
  t: TranslateNS<'productPipeline'>
  onClose: () => void
}) {
  const [index, setIndex] = useState(gallery.initialIndex)
  const [loadedSrc, setLoadedSrc] = useState<string | null>(null)
  const { code, files, relativePath, route, versions } = gallery
  /* v8 ignore next -- the index stays within the nonempty gallery pinned at open. */
  const currentFile = files[index] ?? files[0]
  const currentSrc = photoHref(route, relativePath, currentFile, 'display', versions[currentFile])
  // Keep the overlapping request alive across consecutive turns. A reversal changes the
  // prediction, but never competes with the foreground image for a third speculative slot.
  const ahead = useRef(new Map<string, HTMLImageElement>())
  const lastIndex = useRef(index)
  const direction = useRef(1)
  useEffect(() => {
    const pending = ahead.current
    return () => {
      for (const image of pending.values()) image.removeAttribute('src')
      pending.clear()
    }
  }, [])
  useEffect(() => {
    const count = files.length
    const distance = (index - lastIndex.current + count) % count
    if (distance !== 0) direction.current = distance <= count / 2 ? 1 : -1
    lastIndex.current = index
    const next = new Set<string>()
    for (let step = 1; step <= 2 && step < count; step++) {
      const file = files[(index + direction.current * step + count) % count]
      if (file !== undefined) next.add(photoHref(route, relativePath, file, 'display', versions[file]))
    }
    const pending = ahead.current
    for (const [src, image] of pending) {
      if (next.has(src)) continue
      if (src !== currentSrc) image.removeAttribute('src')
      pending.delete(src)
    }
    if (loadedSrc !== currentSrc) return
    for (const src of next) {
      if (pending.has(src)) continue
      const image = new Image()
      image.fetchPriority = 'low'
      image.decoding = 'async'
      image.src = src
      pending.set(src, image)
    }
  }, [currentSrc, files, index, loadedSrc, relativePath, route, versions])
  const multiple = files.length > 1
  const dialog = t('original.dialog', { code })
  const select = (next: number): void => { if (next !== index) { setLoadedSrc(null); setIndex(next) } }
  const handleImageLoad = useCallback(() => { setLoadedSrc(currentSrc) }, [currentSrc])
  return (
    <ImageLightbox
      src={currentSrc}
      previewSrc={photoHref(route, relativePath, currentFile, 'thumb', versions[currentFile])}
      onImageLoad={handleImageLoad}
      alt={dialog}
      labels={{
        dialog,
        title: t('original.title', { code }),
        close: t('template.preview.close'),
        failed: t('original.failed'),
        ...(multiple ? {
          prev: t('template.preview.prev'),
          next: t('template.preview.next'),
          position: t('template.preview.position', { n: index + 1, total: files.length }),
        } : {}),
      }}
      onClose={onClose}
      {...(multiple ? {
        onPrev: () => { setLoadedSrc(null); setIndex(current => (current - 1 + files.length) % files.length) },
        onNext: () => { setLoadedSrc(null); setIndex(current => (current + 1) % files.length) },
        thumbnails: files.map((file, n) => ({
          src: photoHref(route, relativePath, file, 'thumb', versions[file]),
          label: t('template.preview.thumb', { n: n + 1 }),
        })),
        thumbnailIndex: index,
        onSelectThumbnail: select,
      } : {})}
    />
  )
}
