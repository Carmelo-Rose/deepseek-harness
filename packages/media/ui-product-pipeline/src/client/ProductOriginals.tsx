/** Browse source photos from the product-code picker without changing its selection. */
import { useCallback, useEffect, useRef, useState, type RefObject } from 'react'
import { IconLoadingOutlineRegular, ImageLightbox } from '@deepseek-ai/dsh-client-ui-primitives'
import type { TranslateNS } from '@deepseek-ai/dsh-client-ui-slots'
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
 * @returns Registers a tile until it unmounts, reporting entry and exit.
 */
export function useProductOriginalVisibility(root: RefObject<HTMLDivElement>, enabled: boolean): WatchOriginal {
  const observerRef = useRef<IntersectionObserver | null>(null)
  const listeners = useRef(new Map<Element, (near: boolean) => void>())

  useEffect(() => {
    if (!enabled || typeof IntersectionObserver === 'undefined') return
    const observer = new IntersectionObserver((entries) => {
      if (observerRef.current !== observer) return
      for (const entry of entries) listeners.current.get(entry.target)?.(entry.isIntersecting)
    }, { root: root.current, rootMargin: '96px 0px' })
    observerRef.current = observer
    for (const element of listeners.current.keys()) observer.observe(element)
    return () => {
      observerRef.current = null
      observer.disconnect()
    }
  }, [enabled, root])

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
    throw new Error('product-pipeline: invalid original preview response')
  }
  const record: Record<string, string> = {}
  for (const [name, version] of Object.entries(versions)) {
    if (typeof version !== 'string' || version === '') {
      throw new Error('product-pipeline: invalid original preview response')
    }
    record[name] = version
  }
  return record
}

async function readOriginals(route: string, relativePath: string, signal: AbortSignal): Promise<OriginalManifest> {
  const response = await fetch(`${route}?${new URLSearchParams({ relativePath })}`, { signal, cache: 'no-store' })
  if (!response.ok) throw new Error(`product-pipeline: original preview HTTP ${response.status}`)
  const value: unknown = await response.json()
  if (typeof value !== 'object' || value === null || !('files' in value)) {
    throw new Error('product-pipeline: invalid original preview response')
  }
  const files: unknown = value.files
  if (!Array.isArray(files) || !files.every((file): file is string => typeof file === 'string' && file !== '')) {
    throw new Error('product-pipeline: invalid original preview response')
  }
  return { files, versions: readVersions(value) }
}

/**
 * Show the first loadable thumbnail and open the complete source list on activation.
 * @param props - Host route, row identity, viewport observation, and preview action.
 * @returns A stable-size original-photo control or a missing-image indicator.
 */
export function ProductOriginalThumbnail({ route, relativePath, code, watch, disabled, onOpen, t }: {
  route: string
  relativePath: string
  code: string
  watch: WatchOriginal
  disabled: boolean
  onOpen: (gallery: ProductOriginalGallery) => void
  t: TranslateNS<'productPipeline'>
}) {
  const frame = useRef<HTMLSpanElement | null>(null)
  const [near, setNear] = useState(() => typeof IntersectionObserver === 'undefined')
  const [manifest, setManifest] = useState<Manifest>(null)
  const [coverIndex, setCoverIndex] = useState(0)
  const [imageStatus, setImageStatus] = useState<'loading' | 'ready' | 'failed'>('loading')

  useEffect(() => {
    if (frame.current === null || typeof IntersectionObserver === 'undefined') return
    return watch(frame.current, setNear)
  }, [watch])

  useEffect(() => {
    if (!near || manifest !== null) return
    const request = new AbortController()
    void readOriginals(route, relativePath, request.signal).then(
      (files) => { if (!request.signal.aborted) setManifest(files) },
      (_error: unknown) => { if (!request.signal.aborted) setManifest('failed') },
    )
    return () => { request.abort() }
  }, [manifest, near, relativePath, route])

  const files = manifest === 'failed' || manifest === null ? null : manifest.files
  const versions = manifest === 'failed' || manifest === null ? {} : manifest.versions
  const first = files?.[0]
  const cover = files?.[coverIndex]
  const failed = manifest === 'failed' || imageStatus === 'failed'
  const ready = !failed && imageStatus === 'ready'
  const loading = !failed && (manifest === null || imageStatus === 'loading')
  const actionable = failed || ready
  return <span ref={frame} className={css.originalTile}>
    {files?.length === 0 ? (
      <span className={css.originalCaption}>{t('original.empty')}</span>
    ) : (
      <button
        type="button"
        className={css.originalButton}
        aria-label={t(failed ? 'original.retry.aria' : ready ? 'original.open' : 'original.loading', { code })}
        aria-description={ready && files !== null && files.length > 1 ? t('original.count', { count: files.length }) : undefined}
        aria-disabled={!actionable || undefined}
        data-preview={ready || undefined}
        disabled={disabled}
        tabIndex={actionable ? undefined : -1}
        onClick={(event) => {
          if (failed) {
            setImageStatus('loading')
            setCoverIndex(0)
            setManifest(null)
          } else if (ready && first !== undefined && files !== null) {
            event.currentTarget.focus({ preventScroll: true })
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
            onLoad={() => { setImageStatus('ready') }}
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
    )}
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
  const { code, files, relativePath, route, versions } = gallery
  /* v8 ignore next -- the index stays within the nonempty gallery pinned at open. */
  const currentFile = files[index] ?? files[0]
  const multiple = files.length > 1
  const dialog = t('original.dialog', { code })
  return (
    <ImageLightbox
      src={photoHref(route, relativePath, currentFile, 'display', versions[currentFile])}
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
        onPrev: () => { setIndex(current => (current - 1 + files.length) % files.length) },
        onNext: () => { setIndex(current => (current + 1) % files.length) },
        thumbnails: files.map((file, n) => ({
          src: photoHref(route, relativePath, file, 'thumb', versions[file]),
          label: t('template.preview.thumb', { n: n + 1 }),
        })),
        thumbnailIndex: index,
        onSelectThumbnail: setIndex,
      } : {})}
    />
  )
}
