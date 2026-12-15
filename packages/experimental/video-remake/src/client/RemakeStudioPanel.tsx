/**
 * Full-viewport Video Remake Studio panel (`main` slot `video-remake-studio`):
 * Dual-track editorial canvas (`01 原视频` landscape strip + `02 产品图 / 人物图` 4:5 wall)
 * paired with an ultra-slim frosted floating command pill dock.
 * @module @deepseek-ai/dsh-video-remake/client/RemakeStudioPanel
 */

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type DragEvent,
  type KeyboardEvent,
  type ReactElement,
} from 'react'
import type { ObservableSnapshot } from '@deepseek-ai/dsh-client-store'
import {
  IconCheckOutlineRegular,
  IconChevronLeftOutlineRegular,
  IconCloseOutlineRegular,
  IconFolderOpenOutlineRegular,
  IconImageOutlineRegular,
  IconPlayOutlineRegular,
  IconSearchOutlineRegular,
  IconUserOutlineRegular,
  IconVideoPromptOutlineRegular,
  useObjectUrl,
  useVideoPoster,
} from '@deepseek-ai/dsh-client-ui-primitives'
import type { SubmitOutcome } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { RemakeMode } from '../record.ts'
import { remakeRoles, type DraftMaterial, type RemakeDraft, type RemakeRole } from './draft.ts'
import {
  formatTrayDuration,
  libraryAssetKey, roleForLibraryAsset,
  remakeAssetThumbUrl,
  selectStudioDualTracks,
  type RemakeLibraryAsset,
} from './library-bridge.ts'
import css from './remake-studio.module.css'

const IMAGE_ACCEPT = '.jpg,.jpeg,.png,.webp,.avif'
const VIDEO_ACCEPT = '.mp4,.mov,.webm'
const EMPTY_DRAFT: RemakeDraft = { active: false, mode: 'product', materials: [], pendingImages: [] }
const NOOP_UNSUBSCRIBE = () => {}

function cx(...parts: readonly (string | false | undefined)[]): string {
  return parts.filter(Boolean).join(' ')
}

/** Per-session draft controls exposed to the Studio `main` panel. */
export interface RemakeStudioSessionFace {
  readonly state: ObservableSnapshot<RemakeDraft>
  readonly select: (mode: RemakeMode) => boolean
  readonly replace: (role: RemakeRole, files: readonly File[]) => boolean
  readonly addImages: (files: readonly File[]) => void
  readonly retryImage: (id: string) => void
  readonly assignImage: (id: string, role: 'product' | 'person') => void
  readonly removePendingImage: (id: string) => void
  readonly swapImages: () => void
  readonly clearAll: () => void
  readonly getNotes: () => string
  readonly setNotes: (text: string) => void
  readonly submit: (notes: string) => Promise<SubmitOutcome>
  readonly backToRemakeComposer: () => void
  readonly exit: () => void
  readonly pickVideo: (asset: RemakeLibraryAsset) => Promise<void>
  readonly pickImage: (asset: RemakeLibraryAsset) => Promise<void>
  readonly removeAssetFromSlot: (role: RemakeRole, asset: RemakeLibraryAsset) => void
}

/** Injected Host/client actions for {@link RemakeStudioPanel}. */
export interface RemakeStudioPanelFace {
  readonly resolveSession: (sessionId: SessionId) => RemakeStudioSessionFace | undefined
  readonly openLibraryPicker: (initialKind?: 'all' | 'image' | 'video') => Promise<void>
  readonly toggleFavorite: (asset: RemakeLibraryAsset) => Promise<void>
  readonly closeStudio: () => void
  readonly readFileDrag: (transfer: DataTransfer) => File | undefined
  readonly hooks: {
    readonly studioSession: ObservableSnapshot<SessionId | null>
    readonly libraryAssets: ObservableSnapshot<readonly RemakeLibraryAsset[]>
  }
}

/** Props composed for the `main` (`video-remake-studio`) slot entry. */
export type RemakeStudioPanelProps = PropsRuntime<'main'>
  & PropsLocale<'videoRemake'>
  & InjectFace<RemakeStudioPanelFace>

interface SegmentOption<T extends string> {
  readonly value: T
  readonly label: string
}

function SlidingSegmented<T extends string>({
  options,
  value,
  disabled = false,
  ariaLabel,
  onChange,
}: {
  readonly options: readonly SegmentOption<T>[]
  readonly value: T
  readonly disabled?: boolean | undefined
  readonly ariaLabel: string
  readonly onChange: (next: T) => void
}): ReactElement {
  const wrapRef = useRef<HTMLDivElement>(null)
  const buttonRefs = useRef<Record<string, HTMLButtonElement | null>>({})
  const [pill, setPill] = useState<{ left: number; width: number }>({ left: 0, width: 0 })
  const labelKey = options.map(opt => `${opt.value}:${opt.label}`).join('|')

  const syncPill = useCallback(() => {
    const activeEl = buttonRefs.current[value]
    if (activeEl === null || activeEl === undefined) return
    setPill({ left: activeEl.offsetLeft, width: activeEl.offsetWidth })
  }, [value])

  useLayoutEffect(() => {
    syncPill()
  }, [syncPill, labelKey])

  useEffect(() => {
    const el = wrapRef.current
    if (el === null || typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(() => {
      syncPill()
    })
    observer.observe(el)
    return () => {
      observer.disconnect()
    }
  }, [syncPill])

  return (
    <div ref={wrapRef} className={css.segmented} role="tablist" aria-label={ariaLabel}>
      <span
        className={css.segmentedPill}
        aria-hidden="true"
        style={{
          width: `${pill.width}px`,
          transform: `translateX(${pill.left}px)`,
          opacity: pill.width > 0 ? 1 : 0,
        }}
      />
      {options.map((opt) => {
        const active = opt.value === value
        return (
          <button
            key={opt.value}
            ref={(node) => { buttonRefs.current[opt.value] = node }}
            type="button"
            role="tab"
            aria-selected={active}
            disabled={disabled}
            className={cx(css.segBtn, active && css.segBtnActive)}
            onClick={() => { onChange(opt.value) }}
          >
            <span>{opt.label}</span>
          </button>
        )
      })}
    </div>
  )
}

function SwapGlyph({ size = 13 }: { readonly size?: number }): ReactElement {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" aria-hidden="true" focusable="false">
      <path d="M2.5 5.25H13.5M13.5 5.25L10.75 2.5M13.5 5.25L10.75 8" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M13.5 10.75H2.5M2.5 10.75L5.25 8M2.5 10.75L5.25 13.5" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}

function StarIcon({ filled, size = 13 }: { readonly filled: boolean; readonly size?: number }): ReactElement {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" aria-hidden="true" focusable="false">
      <path
        d="M8 1.75l1.86 3.77 4.16.6-3.01 2.94.71 4.14L8 11.25l-3.72 1.95.71-4.14L1.98 6.12l4.16-.6L8 1.75z"
        fill={filled ? 'currentColor' : 'none'}
        stroke="currentColor"
        strokeWidth="1.25"
        strokeLinejoin="round"
      />
    </svg>
  )
}

function MaterialThumb({ file }: { readonly file: File }): ReactElement {
  const url = useObjectUrl(file)
  return url === undefined ? <IconImageOutlineRegular size={14} /> : <img src={url} alt="" draggable={false} />
}

function MaterialVideoThumb({ file }: { readonly file: File }): ReactElement {
  const url = useObjectUrl(file)
  return url === undefined
    ? <IconVideoPromptOutlineRegular size={14} />
    : <video src={url} muted playsInline preload="metadata" />
}

function isVideoFile(file: File): boolean {
  return /\.(mp4|mov|webm)$/iu.test(file.name)
    || ['video/mp4', 'video/quicktime', 'video/webm'].includes(file.type.toLowerCase())
}

const ROLE_LABEL_KEYS = {
  source: 'source',
  product: 'productImage',
  person: 'personImage',
} as const

const ROLE_ICONS = {
  source: IconVideoPromptOutlineRegular,
  product: IconImageOutlineRegular,
  person: IconUserOutlineRegular,
} as const

interface StudioWallCardProps {
  readonly asset: RemakeLibraryAsset
  readonly assignedRole: RemakeRole | undefined
  readonly aspect: 'video' | 'portrait'
  readonly busy: boolean
  readonly disabled: boolean
  readonly t: PropsLocale<'videoRemake'>['t']
  readonly onTogglePick: (asset: RemakeLibraryAsset, assignedRole: RemakeRole | undefined) => void
  readonly onToggleFavorite: (asset: RemakeLibraryAsset) => Promise<void>
}

function StudioWallCard({
  asset,
  assignedRole,
  aspect,
  busy,
  disabled,
  t,
  onTogglePick,
  onToggleFavorite,
}: StudioWallCardProps): ReactElement {
  const [preview, setPreview] = useState(false)
  const videoRef = useRef<HTMLVideoElement>(null)
  const [playing, setPlaying] = useState(false)
  const stopRef = useRef<(() => void) | undefined>(undefined)
  const thumbUrl = remakeAssetThumbUrl(asset)
  const dur = formatTrayDuration(asset.durationSeconds)
  const starred = asset.favorite || asset.pinnedSubject
  const selected = assignedRole !== undefined
  const assignedLabel = assignedRole === undefined ? undefined : t(ROLE_LABEL_KEYS[assignedRole])
  const actionLabel = selected
    ? t('libraryRemoveItem', { name: asset.name })
    : t('libraryPickItem', { name: asset.name })

  const gateway = asset.storage.kind === 'video-remake-gateway'
  const poster = useVideoPoster(asset.kind === 'video' && !gateway ? remakeAssetThumbUrl(asset, 'thumb') : undefined)
  const fallback = gateway || poster.failed
  const handleMouseLeave = (): void => { stopRef.current?.() }
  useEffect(() => () => { stopRef.current?.() }, [thumbUrl, selected, disabled])

  useEffect(() => {
    const video = videoRef.current
    if (!preview || video === null) return
    let active = true
    const reveal = (): void => { if (active) setPlaying(true) }
    const requestFrame = Reflect.get(video, 'requestVideoFrameCallback')
    const frame = typeof requestFrame === 'function'
      ? Reflect.apply(requestFrame, video, [reveal])
      : undefined
    if (frame === undefined) video.addEventListener('playing', reveal, { once: true })
    void video.play().catch(() => { /* Leave the still visible if autoplay is blocked. */ })
    return () => {
      active = false
      if (frame !== undefined) {
        const cancelFrame = Reflect.get(video, 'cancelVideoFrameCallback')
        if (typeof cancelFrame === 'function') Reflect.apply(cancelFrame, video, [frame])
      }
      video.removeEventListener('playing', reveal)
      video.pause()
      if (!fallback) {
        video.removeAttribute('src')
        video.load()
      } else if (video.readyState >= 1) {
        video.currentTime = 0
      }
    }
  }, [preview, fallback, thumbUrl])

  const handleMouseEnter = (): void => {
    if (asset.kind !== 'video' || disabled) return
    stopRef.current?.()
    const timer = window.setTimeout(() => { setPreview(true) }, 350)
    const stop = (): void => {
      window.clearTimeout(timer)
      window.removeEventListener('scroll', stop, true)
      stopRef.current = undefined
      setPlaying(false)
      setPreview(false)
    }
    stopRef.current = stop
    window.addEventListener('scroll', stop, true)
  }

  return (
    <div
      className={cx(
        css.wallCard,
        aspect === 'video' && css.wallCardVideo,
        selected && css.wallCardSelected,
      )}
      data-remake-wall-card
      data-asset-kind={asset.kind}
      data-selected={selected || undefined}
      onMouseEnter={handleMouseEnter}
      onMouseLeave={handleMouseLeave}
    >
      <button
        type="button"
        className={css.wallCardButton}
        disabled={disabled || busy}
        aria-pressed={selected}
        aria-label={actionLabel}
        title={asset.name}
        onClick={() => { onTogglePick(asset, assignedRole) }}
      >
        <div ref={poster.ref} className={cx(css.wallMedia, aspect === 'video' && css.wallMediaVideo)}>
          {asset.kind === 'video' ? (
            <>
              {poster.src && <img src={poster.src} alt="" draggable={false} />}
              {(preview || fallback) && (
                <video
                  src={thumbUrl}
                  ref={videoRef}
                  muted
                  loop
                  playsInline
                  preload="metadata"
                  className={cx(css.wallPreview, (playing || fallback) && css.wallPreviewReady)}
                  aria-hidden="true"
                />
              )}
            </>
          ) : (
            <img src={thumbUrl} alt={asset.name} loading="lazy" draggable={false} />
          )}

          <div className={css.wallScrim} aria-hidden="true" />

          {assignedLabel !== undefined && (
            <span className={css.wallRoleBadge}>
              <IconCheckOutlineRegular size={11} aria-hidden="true" />
              <span>{assignedLabel}</span>
            </span>
          )}

          {asset.kind === 'video' && (
            <span className={css.wallVideoPill}>
              <IconPlayOutlineRegular size={10} aria-hidden="true" />
              <span>{dur ?? t('studioKindVideo')}</span>
            </span>
          )}

          <div className={css.wallHoverFooter} aria-hidden="true">
            <span className={css.wallHoverTitle}>{asset.name}</span>
            <span className={css.wallHoverCta}>{selected ? t('studioHoverRemove') : t('studioHoverPick')}</span>
          </div>
        </div>
      </button>

      {asset.contentKey !== undefined && (
        <button
          type="button"
          className={cx(css.wallStarBtn, starred && css.wallStarBtnStarred)}
          aria-pressed={starred}
          aria-label={starred ? t('studioUnstar') : t('studioStar')}
          title={starred ? t('studioUnstar') : t('studioStar')}
          onClick={(event) => {
            event.stopPropagation()
            void onToggleFavorite(asset)
          }}
        >
          <StarIcon filled={starred} size={13} />
        </button>
      )}
    </div>
  )
}

function PendingVideoThumb({ asset }: { readonly asset: RemakeLibraryAsset }): ReactElement {
  const gateway = asset.storage.kind === 'video-remake-gateway'
  const poster = useVideoPoster(gateway ? undefined : remakeAssetThumbUrl(asset, 'thumb'))
  if (gateway || poster.failed) return <IconVideoPromptOutlineRegular size={14} />
  return <img ref={poster.ref} src={poster.src} alt="" draggable={false} />
}

function SlimSlotChip({
  pendingVideo,
  role,
  files,
  disabled,
  replace,
  t,
}: {
  readonly role: RemakeRole
  readonly pendingVideo?: RemakeLibraryAsset | undefined
  readonly files: readonly DraftMaterial[]
  readonly disabled: boolean
  readonly replace: (role: RemakeRole, files: readonly File[]) => boolean
  readonly t: PropsLocale<'videoRemake'>['t']
}): ReactElement {
  const inputRef = useRef<HTMLInputElement>(null)
  const [pulsing, setPulsing] = useState(false)
  const label = t(ROLE_LABEL_KEYS[role])
  const Icon = ROLE_ICONS[role]
  const selected = files[0]?.file
  const filled = pendingVideo !== undefined || selected !== undefined
  const tooltip = pendingVideo?.name ?? files.map(item => item.file.name).join(', ')
  const fileSig = pendingVideo === undefined ? files.map(item => item.id).join(',') : libraryAssetKey(pendingVideo)
  const prevSigRef = useRef(fileSig)

  useEffect(() => {
    if (fileSig === prevSigRef.current) return
    prevSigRef.current = fileSig
    if (fileSig === '') return
    setPulsing(true)
    const timer = window.setTimeout(() => { setPulsing(false) }, 280)
    return () => { window.clearTimeout(timer) }
  }, [fileSig])

  return (
    <div
      className={cx(
        css.slimSlot,
        filled && css.slimSlotFilled,
        pulsing && css.slimSlotPulsing,
      )}
      data-remake-role={role}
      data-selected={filled || undefined}
      aria-busy={pendingVideo !== undefined}
      data-stacked={files.length > 1 || undefined}
    >
      <input
        ref={inputRef}
        hidden
        type="file"
        aria-label={label}
        accept={role === 'source' ? VIDEO_ACCEPT : IMAGE_ACCEPT}
        multiple={role !== 'source'}
        disabled={disabled}
        onChange={(event) => {
          const picked = Array.from(event.currentTarget.files ?? [])
          if (picked.length > 0) replace(role, picked)
          event.currentTarget.value = ''
        }}
      />

      <button
        type="button"
        className={css.slimSlotTrigger}
        disabled={disabled}
        aria-label={label}
        title={filled ? tooltip : undefined}
        onClick={() => { inputRef.current?.click() }}
      >
        <span className={css.slimSlotThumb} aria-hidden="true">
          {pendingVideo !== undefined
            ? <PendingVideoThumb key={libraryAssetKey(pendingVideo)} asset={pendingVideo} />
            : selected === undefined
              ? <Icon size={14} />
              : role === 'source'
                ? <MaterialVideoThumb file={selected} />
                : <MaterialThumb file={selected} />}
        </span>
        <span className={css.slimSlotLabel}>{label}</span>
        {files.length > 1 && selected !== undefined && (
          <span className={css.slimSlotCount} aria-label={t('fileCount', { name: selected.name, n: files.length - 1 })}>
            {files.length}
          </span>
        )}
      </button>

      {filled && (
        <button
          type="button"
          className={css.slimSlotClear}
          disabled={disabled}
          aria-label={t('remove', { label })}
          title={t('remove', { label })}
          onClick={() => { replace(role, []) }}
        >
          <IconCloseOutlineRegular size={11} />
        </button>
      )}
    </div>
  )
}

/**
 * Full-viewport Video Remake Studio workspace registered into the `main` slot.
 * Renders Dual-Track Atelier shelves (`01 原视频` + `02 产品图 / 人物图`) above an
 * ultra-slim frosted floating command pill dock.
 * @param props - standard panel hooks and injected Studio/Library bridges.
 * @returns full-viewport dual-track Studio workspace.
 */
export function RemakeStudioPanel({
  useStudioSession,
  useSessions,
  useLibraryAssets,
  resolveSession,
  openLibraryPicker,
  toggleFavorite,
  closeStudio,
  readFileDrag,
  t,
}: RemakeStudioPanelProps): ReactElement {
  const studioSessionId = useStudioSession(id => id)
  const fallbackMainSessionId = useSessions((list) => {
    for (const summary of Object.values(list.byId)) {
      if ((summary.retainedBy.mainView ?? 0) > 0) return summary.id
    }
    return null
  })
  const activeSessionId = studioSessionId ?? fallbackMainSessionId
  const sessionFace = activeSessionId === null ? undefined : resolveSession(activeSessionId)

  const draft = useSyncExternalStore(
    useCallback(listener => sessionFace?.state.subscribe(listener) ?? NOOP_UNSUBSCRIBE, [sessionFace]),
    () => sessionFace?.state.getSnapshot() ?? EMPTY_DRAFT,
    () => EMPTY_DRAFT,
  )
  const assets = useLibraryAssets(list => list)

  const [query, setQuery] = useState('')
  const [searchOpen, setSearchOpen] = useState(false)
  const searchInputRef = useRef<HTMLInputElement>(null)
  const [loadingAssetIds, setLoadingAssetIds] = useState<ReadonlySet<string>>(() => new Set())
  const [dragActive, setDragActive] = useState(false)
  const dragDepthRef = useRef(0)
  const [notes, setNotesState] = useState('')

  useEffect(() => {
    setNotesState(sessionFace?.getNotes() ?? '')
  }, [sessionFace, activeSessionId])

  useEffect(() => {
    if (searchOpen) searchInputRef.current?.focus()
  }, [searchOpen])

  const dualTracks = useMemo(
    () => selectStudioDualTracks(assets, query),
    [assets, query],
  )

  const mode: RemakeMode = draft.mode ?? 'product'
  const submitting = draft.submitting === true
  const roles = remakeRoles(mode)
  const missingRoles = roles.filter(role => !draft.materials.some(item => item.role === role))
  const readyToSubmit = sessionFace !== undefined
    && !submitting
    && draft.pendingVideo === undefined
    && missingRoles.length === 0
    && draft.pendingImages.length === 0

  const submodeOptions = useMemo((): readonly SegmentOption<RemakeMode>[] => [
    { value: 'product', label: t('product') },
    { value: 'person', label: t('person') },
    { value: 'both', label: t('both') },
  ], [t])

  const handleTogglePick = useCallback((asset: RemakeLibraryAsset, assignedRole: RemakeRole | undefined) => {
    if (sessionFace === undefined || submitting) return
    if (assignedRole !== undefined) {
      sessionFace.removeAssetFromSlot(assignedRole, asset)
      return
    }
    if (asset.kind === 'video') {
      void sessionFace.pickVideo(asset)
      return
    }
    if (loadingAssetIds.has(libraryAssetKey(asset))) return
    setLoadingAssetIds((prev) => {
      const next = new Set(prev)
      next.add(libraryAssetKey(asset))
      return next
    })
    const action = sessionFace.pickImage(asset)
    void action.finally(() => {
      setLoadingAssetIds((prev) => {
        if (!prev.has(libraryAssetKey(asset))) return prev
        const next = new Set(prev)
        next.delete(libraryAssetKey(asset))
        return next
      })
    })
  }, [loadingAssetIds, sessionFace, submitting])

  const routePickedFiles = useCallback((files: readonly File[]) => {
    if (sessionFace === undefined || submitting || files.length === 0) return
    const videos = files.filter(isVideoFile)
    const images = files.filter(file => !isVideoFile(file))
    if (videos.length > 0) sessionFace.replace('source', videos.slice(0, 1))
    if (images.length > 0) sessionFace.addImages(images)
  }, [sessionFace, submitting])

  const handleDragEnter = (event: DragEvent<HTMLDivElement>): void => {
    if (submitting || sessionFace === undefined) return
    const dragged = readFileDrag(event.dataTransfer)
    if (dragged === undefined && !event.dataTransfer.types.includes('Files')) return
    event.preventDefault()
    dragDepthRef.current += 1
    setDragActive(true)
  }

  const handleDragOver = (event: DragEvent<HTMLDivElement>): void => {
    if (submitting || sessionFace === undefined) return
    const dragged = readFileDrag(event.dataTransfer)
    if (dragged === undefined && !event.dataTransfer.types.includes('Files')) return
    event.preventDefault()
  }

  const handleDragLeave = (): void => {
    dragDepthRef.current = Math.max(0, dragDepthRef.current - 1)
    if (dragDepthRef.current === 0) setDragActive(false)
  }

  const handleDrop = (event: DragEvent<HTMLDivElement>): void => {
    dragDepthRef.current = 0
    setDragActive(false)
    if (submitting || sessionFace === undefined) return
    const dragged = readFileDrag(event.dataTransfer)
    const files = dragged === undefined ? Array.from(event.dataTransfer.files) : [dragged]
    if (files.length === 0) return
    event.preventDefault()
    event.stopPropagation()
    const targetSlot = event.target instanceof Element
      ? event.target.closest<HTMLElement>('[data-remake-role]')?.dataset.remakeRole
      : undefined
    if (targetSlot === 'source' || targetSlot === 'product' || targetSlot === 'person') {
      sessionFace.replace(targetSlot, files)
      return
    }
    routePickedFiles(files)
  }

  const handleNotesChange = (value: string): void => {
    setNotesState(value)
    sessionFace?.setNotes(value)
  }

  const handleSubmit = async (): Promise<void> => {
    if (sessionFace === undefined || !readyToSubmit) return
    const outcome = await sessionFace.submit(notes)
    if (outcome.kind === 'success') {
      setNotesState('')
      closeStudio()
    }
  }

  const handleNotesKeyDown = (event: KeyboardEvent<HTMLInputElement>): void => {
    if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
      event.preventDefault()
      void handleSubmit()
    }
  }

  const readinessText = draft.pendingVideo !== undefined
    ? t('studioVideoLoading')
    : draft.pendingImages.some(item => item.status === 'classifying')
      ? t('studioClassifyingShort')
      : missingRoles.length === 0 && draft.pendingImages.length === 0
        ? t('studioReady')
        : t('studioMissing', { slots: missingRoles.map(role => t(ROLE_LABEL_KEYS[role])).join('、') })

  const hasAnyMaterials = draft.pendingVideo !== undefined || draft.materials.length > 0 || draft.pendingImages.length > 0
  const hasSwappableImages = draft.materials.some(item => item.role === 'product' || item.role === 'person')
  const trimmedQuery = query.trim()

  return (
    <div
      className={css.studio}
      data-remake-studio
      data-drag-active={dragActive || undefined}
      onDragEnter={handleDragEnter}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
    >
      <header className={css.topbar}>
        <div className={css.topbarLeft}>
          <button
            type="button"
            className={css.backPill}
            aria-label={t('studioBack')}
            onClick={() => {
              if (sessionFace !== undefined) sessionFace.backToRemakeComposer()
              else closeStudio()
            }}
          >
            <IconChevronLeftOutlineRegular size={15} />
            <span>{t('studioBack')}</span>
          </button>
        </div>

        {sessionFace !== undefined && (
          <div className={css.topbarCenter}>
            <SlidingSegmented
              options={submodeOptions}
              value={mode}
              disabled={submitting}
              ariaLabel={t('editMode')}
              onChange={(nextMode) => { sessionFace.select(nextMode) }}
            />
          </div>
        )}

        <div className={css.topbarRight}>
          {sessionFace !== undefined && (
            <>
              <div
                className={cx(css.miniSearch, (searchOpen || query.length > 0) && css.miniSearchOpen)}
                role="search"
              >
                <button
                  type="button"
                  className={css.miniSearchBtn}
                  aria-label={t('librarySearch')}
                  title={t('librarySearch')}
                  onClick={() => {
                    setSearchOpen(true)
                    requestAnimationFrame(() => { searchInputRef.current?.focus() })
                  }}
                >
                  <IconSearchOutlineRegular size={14} />
                </button>
                <input
                  ref={searchInputRef}
                  type="text"
                  className={css.miniSearchInput}
                  value={query}
                  tabIndex={searchOpen || query.length > 0 ? 0 : -1}
                  placeholder={t('librarySearchPlaceholder')}
                  aria-label={t('librarySearch')}
                  onChange={(event) => { setQuery(event.currentTarget.value) }}
                  onBlur={() => {
                    if (query.trim().length === 0) setSearchOpen(false)
                  }}
                  onKeyDown={(event) => {
                    if (event.key === 'Escape') {
                      setQuery('')
                      setSearchOpen(false)
                      event.currentTarget.blur()
                    }
                  }}
                />
                {(searchOpen || query.length > 0) && (
                  <button
                    type="button"
                    className={css.miniSearchClear}
                    aria-label={t('cancelDrop')}
                    onMouseDown={(event) => { event.preventDefault() }}
                    onClick={() => {
                      setQuery('')
                      setSearchOpen(false)
                    }}
                  >
                    <IconCloseOutlineRegular size={11} />
                  </button>
                )}
              </div>

              <button
                type="button"
                className={css.ghostPillBtn}
                disabled={submitting}
                onClick={() => { void openLibraryPicker('all') }}
              >
                <IconFolderOpenOutlineRegular size={13} />
                <span>{t('studioMoreFromLibrary')}</span>
              </button>
            </>
          )}
        </div>
      </header>

      {sessionFace === undefined ? (
        <div className={css.fallbackWrap}>
          <div className={css.fallbackCard}>
            <span>{t('studioSessionMissing')}</span>
            <button type="button" className={css.primaryCta} onClick={closeStudio}>
              {t('studioBack')}
            </button>
          </div>
        </div>
      ) : (
        <>
          <div className={css.remakeScroll}>
            <div className={css.dualCanvas} data-remake-studio-wall>
              {/* Track 01: Original Videos */}
              <section className={css.trackSection} data-remake-track="video">
                <div className={css.trackHeader}>
                  <div className={css.trackTitleGroup}>
                    <span className={css.trackIndex} aria-hidden="true">01</span>
                    <h2 className={css.trackTitle}>{t('source')}</h2>
                    {trimmedQuery.length === 0 && <span className={css.quietPill}>{t('studioTrackVideoHint')}</span>}
                  </div>
                  <button
                    type="button"
                    className={css.trackMoreBtn}
                    disabled={submitting}
                    onClick={() => { void openLibraryPicker('video') }}
                  >
                    <span>{t('studioMoreVideos')}</span>
                    <span aria-hidden="true">↗</span>
                  </button>
                </div>

                {dualTracks.videos.length === 0 ? (
                  <div className={css.trackEmpty}>
                    <span>{trimmedQuery.length > 0 ? t('libraryNoMatch') : t('studioEmptyVideos')}</span>
                    <button
                      type="button"
                      className={css.ghostPillBtn}
                      disabled={submitting}
                      onClick={() => { void openLibraryPicker('video') }}
                    >
                      <IconFolderOpenOutlineRegular size={13} />
                      <span>{t('studioEmptyPickLibrary')}</span>
                    </button>
                  </div>
                ) : (
                  <div className={css.trackVideoStrip}>
                    {dualTracks.videos.map((asset) => {
                      const assignedRole = draft.pendingVideo === undefined
                        ? roleForLibraryAsset(draft.materials, libraryAssetKey(asset))
                        : libraryAssetKey(draft.pendingVideo) === libraryAssetKey(asset) ? 'source' : undefined
                      return (
                        <StudioWallCard
                          key={libraryAssetKey(asset)}
                          asset={asset}
                          assignedRole={assignedRole}
                          aspect="video"
                          busy={loadingAssetIds.has(libraryAssetKey(asset))}
                          disabled={submitting}
                          t={t}
                          onTogglePick={handleTogglePick}
                          onToggleFavorite={toggleFavorite}
                        />
                      )
                    })}
                  </div>
                )}
              </section>

              {/* Track 02: Product & Person Reference Images */}
              <section className={css.trackSection} data-remake-track="image">
                <div className={css.trackHeader}>
                  <div className={css.trackTitleGroup}>
                    <span className={css.trackIndex} aria-hidden="true">02</span>
                    <h2 className={css.trackTitle}>{t('studioTrackImageTitle')}</h2>
                    {trimmedQuery.length === 0 && <span className={css.quietPill}>{t('studioTrackImageHint')}</span>}
                  </div>
                  <button
                    type="button"
                    className={css.trackMoreBtn}
                    disabled={submitting}
                    onClick={() => { void openLibraryPicker('image') }}
                  >
                    <span>{t('studioMoreImages')}</span>
                    <span aria-hidden="true">↗</span>
                  </button>
                </div>

                {dualTracks.images.length === 0 ? (
                  <div className={css.trackEmpty}>
                    <span>{trimmedQuery.length > 0 ? t('libraryNoMatch') : t('studioEmptyImages')}</span>
                    <button
                      type="button"
                      className={css.ghostPillBtn}
                      disabled={submitting}
                      onClick={() => { void openLibraryPicker('image') }}
                    >
                      <IconFolderOpenOutlineRegular size={13} />
                      <span>{t('studioEmptyPickLibrary')}</span>
                    </button>
                  </div>
                ) : (
                  <div className={css.trackImageGrid}>
                    {dualTracks.images.map((asset) => {
                      const assignedRole = roleForLibraryAsset(draft.materials, libraryAssetKey(asset))
                      return (
                        <StudioWallCard
                          key={libraryAssetKey(asset)}
                          asset={asset}
                          assignedRole={assignedRole}
                          aspect="portrait"
                          busy={loadingAssetIds.has(libraryAssetKey(asset))}
                          disabled={submitting}
                          t={t}
                          onTogglePick={handleTogglePick}
                          onToggleFavorite={toggleFavorite}
                        />
                      )
                    })}
                  </div>
                )}
              </section>
            </div>
          </div>

          {/* Ultra-Slim Floating Command Pill Dock */}
          <div className={css.slimDockWrap}>
            {(draft.pendingImages.length > 0 || draft.problem !== undefined || draft.submitError !== undefined) && (
              <div className={css.dockStatusTray}>
                {draft.pendingImages.length > 0 && (
                  <div className={css.pendingList}>
                    {draft.pendingImages.map((item) => {
                      const targetRoles = mode === 'both'
                        ? (['product', 'person'] as const)
                        : ([mode === 'person' ? 'person' : 'product'] as const)
                      return (
                        <div
                          key={item.id}
                          className={css.pendingPill}
                          data-status={item.status}
                          role={item.status === 'failed' ? 'alert' : 'status'}
                        >
                          <span className={css.pendingThumb} aria-hidden="true">
                            <MaterialThumb file={item.file} />
                          </span>
                          {item.status === 'classifying' && <span className={css.pendingDot} aria-hidden="true" />}
                          <span className={css.pendingText} title={item.file.name}>
                            {t(item.status === 'failed' ? 'classificationFailed' : 'classifying')}
                          </span>
                          {item.status === 'failed' && (
                            <span className={css.pendingActions}>
                              {targetRoles.map(role => (
                                <button
                                  key={role}
                                  type="button"
                                  className={css.pendingRoleBtn}
                                  disabled={submitting}
                                  onClick={() => { sessionFace.assignImage(item.id, role) }}
                                >
                                  {t(ROLE_LABEL_KEYS[role])}
                                </button>
                              ))}
                              <button
                                type="button"
                                className={css.pendingRetryBtn}
                                disabled={submitting}
                                aria-label={t('retryClassification')}
                                onClick={() => { sessionFace.retryImage(item.id) }}
                              >
                                {t('retryShort')}
                              </button>
                            </span>
                          )}
                          <button
                            type="button"
                            className={css.pendingCancel}
                            disabled={submitting}
                            aria-label={t('cancelDrop')}
                            onClick={() => { sessionFace.removePendingImage(item.id) }}
                          >
                            <IconCloseOutlineRegular size={12} />
                          </button>
                        </div>
                      )
                    })}
                  </div>
                )}

                {(draft.problem !== undefined || draft.submitError !== undefined) && (
                  <p role="alert" className={css.feedback}>
                    {draft.problem !== undefined ? t(draft.problem) : draft.submitError}
                  </p>
                )}
              </div>
            )}

            <div className={css.slimDock} data-remake-studio-dock>
              <div className={css.slimSlots} data-remake-studio-slots role="group" aria-label={t('materials')}>
                <SlimSlotChip
                  role="source"
                  pendingVideo={draft.pendingVideo}
                  files={draft.materials.filter(item => item.role === 'source')}
                  disabled={submitting}
                  replace={sessionFace.replace}
                  t={t}
                />

                {mode !== 'person' && (
                  <SlimSlotChip
                    role="product"
                    files={draft.materials.filter(item => item.role === 'product')}
                    disabled={submitting}
                    replace={sessionFace.replace}
                    t={t}
                  />
                )}

                {mode === 'both' && (
                  <button
                    type="button"
                    className={css.slimSwapBtn}
                    disabled={submitting || !hasSwappableImages}
                    aria-label={t('studioSwapSlots')}
                    title={t('studioSwapSlots')}
                    onClick={() => { sessionFace.swapImages() }}
                  >
                    <SwapGlyph size={13} />
                  </button>
                )}

                {mode !== 'product' && (
                  <SlimSlotChip
                    role="person"
                    files={draft.materials.filter(item => item.role === 'person')}
                    disabled={submitting}
                    replace={sessionFace.replace}
                    t={t}
                  />
                )}
              </div>

              <span className={css.slimDivider} aria-hidden="true" />

              <input
                type="text"
                className={css.slimNoteInput}
                disabled={submitting}
                value={notes}
                data-filled={notes.length > 0 || undefined}
                placeholder={t('notes')}
                aria-label={t('notes')}
                onChange={(event) => { handleNotesChange(event.currentTarget.value) }}
                onKeyDown={handleNotesKeyDown}
              />

              <div className={css.slimMeta}>
                {hasAnyMaterials && (
                  <button
                    type="button"
                    className={css.clearSlotsBtn}
                    disabled={submitting}
                    onClick={() => { sessionFace.clearAll() }}
                  >
                    {t('studioClearAll')}
                  </button>
                )}

                <span
                  className={cx(
                    css.readinessPill,
                    readyToSubmit && css.readinessPillReady,
                  )}
                >
                  <span className={css.readinessDot} aria-hidden="true" />
                  <span>{readinessText}</span>
                </span>
              </div>

              <button
                type="button"
                className={css.primaryCta}
                disabled={!readyToSubmit}
                onClick={() => { void handleSubmit() }}
              >
                {submitting ? t('studioSubmitting') : t('studioStartRemake')}
              </button>
            </div>
          </div>
        </>
      )}
    </div>
  )
}
