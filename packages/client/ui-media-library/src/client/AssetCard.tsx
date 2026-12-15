/**
 * Pure media asset card: borderless rounded thumbnail tile with restrained
 * hover-revealed actions in gallery mode and quick slot controls in compact mode.
 * @module @deepseek-ai/dsh-client-ui-media-library/src/client/AssetCard
 */

import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import clsx from 'clsx'
import {
  FileTypeIcon,
  IconCheckOutlineRegular,
  IconMicrophoneOutlineRegular,
  IconPlayOutlineRegular,
  Tooltip,
  useVideoPoster,
} from '@deepseek-ai/dsh-client-ui-primitives'
import type { MediaAssetId, MediaAssetRecord } from '@deepseek-ai/dsh-media-library/types'
import { startMediaAssetDrag } from './drag.ts'
import type { MediaLibraryMessageKey } from './locales/index.ts'
import css from './MediaLibrary.module.css'
import { prefersReducedMotion, supportsHoverPointer } from './motion.ts'
import { StarGlyph } from './StarGlyph.tsx'
import { mediaAssetContentUrl } from './upload.ts'

const MIN_ASPECT = 0.55
const MAX_ASPECT = 2.2
const AUDIO_WAVE_HEIGHTS = [18, 30, 44, 24, 52, 36, 58, 28, 48, 62, 32, 46, 26, 40, 22, 34]

type WaveBarStyle = React.CSSProperties & { readonly '--bar-i': number }

let activeVideoPreview: { readonly owner: symbol; readonly stop: () => void } | undefined

function claimVideoPreview(owner: symbol, stop: () => void): void {
  if (activeVideoPreview?.owner === owner) return
  activeVideoPreview?.stop()
  activeVideoPreview = { owner, stop }
}

function releaseVideoPreview(owner: symbol): void {
  if (activeVideoPreview?.owner === owner) activeVideoPreview = undefined
}

/** Props for {@link AssetCard}. */
export interface AssetCardProps {
  readonly asset: MediaAssetRecord
  readonly fit: 'contain' | 'cover'
  readonly layoutMode?: 'masonry' | 'grid' | undefined
  readonly aspectRatio?: number | undefined
  readonly selected?: boolean | undefined
  readonly selectionMode?: boolean | undefined
  readonly compact?: boolean | undefined
  readonly showSubjectLabel?: boolean | undefined
  readonly previewDisabled?: boolean | undefined
  /** Gallery cells are mounted only inside the visible or prefetched region. */
  readonly nearViewport?: boolean | undefined
  readonly remakeMode?: 'product' | 'both' | null | undefined
  readonly t: (key: MediaLibraryMessageKey) => string
  readonly onSelect?: ((asset: MediaAssetRecord) => void) | undefined
  readonly onToggleSelect?: ((asset: MediaAssetRecord) => void) | undefined
  readonly onOpenDetail?: ((asset: MediaAssetRecord) => void) | undefined
  readonly onToggleFavorite?: ((asset: MediaAssetRecord) => void) | undefined
  readonly onMeasureAspect?: ((assetId: MediaAssetId, ratio: number) => void) | undefined
  readonly onUse?: ((asset: MediaAssetRecord, targetSlot?: 'source' | 'product' | 'person') => void) | undefined
  readonly onImport?: ((asset: MediaAssetRecord) => void) | undefined
}

/**
 * Clamp an aspect ratio so extreme panoramas or strips stay visually balanced.
 * @param width - intrinsic pixel width.
 * @param height - intrinsic pixel height.
 * @returns clamped width/height ratio, or undefined when dimensions are invalid.
 */
export function clampAssetAspect(width: number | undefined, height: number | undefined): number | undefined {
  if (width === undefined || height === undefined || !Number.isFinite(width) || !Number.isFinite(height)) {
    return undefined
  }
  if (width <= 0 || height <= 0) return undefined
  const raw = width / height
  return Math.min(MAX_ASPECT, Math.max(MIN_ASPECT, Number(raw.toFixed(3))))
}

/**
 * Format duration in seconds as `m:ss`.
 * @param seconds - positive finite duration in seconds.
 * @returns formatted duration label, or undefined when absent/non-positive.
 */
export function formatMediaDuration(seconds: number | undefined): string | undefined {
  if (seconds === undefined || !Number.isFinite(seconds) || seconds <= 0) return undefined
  const total = Math.round(seconds)
  const mins = Math.floor(total / 60)
  const secs = total % 60
  return `${mins}:${secs.toString().padStart(2, '0')}`
}

function formatElapsedDuration(seconds: number): string {
  const safe = Number.isFinite(seconds) && seconds > 0 ? Math.floor(seconds) : 0
  const mins = Math.floor(safe / 60)
  const secs = safe % 60
  return `${mins}:${secs.toString().padStart(2, '0')}`
}

/** Single media card whose cleanup stops only video previews that actually started. */
export function AssetCard(props: AssetCardProps): React.ReactElement {
  const {
    asset,
    fit,
    layoutMode = 'grid',
    aspectRatio,
    selected = false,
    selectionMode = false,
    compact = false,
    showSubjectLabel = false,
    previewDisabled = false,
    remakeMode,
    t,
  } = props
  const thumbUrl = mediaAssetContentUrl(asset, asset.kind === 'image' || asset.kind === 'video' ? 'thumb' : 'original')
  const videoPoster = useVideoPoster(
    asset.kind === 'video' && asset.storage.kind !== 'video-remake-gateway' ? thumbUrl : undefined,
  )
  const cleanupDragRef = useRef<(() => void) | undefined>(undefined)
  const popTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const previewTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const previewOwnerRef = useRef(Symbol('asset-card-preview'))
  const previewMountedRef = useRef(false)
  const hoverBlockedRef = useRef(false)
  const scrollListenerRef = useRef<(() => void) | undefined>(undefined)
  const imgRef = useRef<HTMLImageElement | null>(null)
  const videoRef = useRef<HTMLVideoElement | null>(null)
  const videoProgressFillRef = useRef<HTMLDivElement | null>(null)
  const videoTimeRef = useRef<HTMLSpanElement | null>(null)
  const previewRafRef = useRef<number | undefined>(undefined)
  const previewingRef = useRef(false)

  const [starPopping, setStarPopping] = useState(false)
  const [imgLoaded, setImgLoaded] = useState(false)
  const [previewMounted, setPreviewMounted] = useState(false)
  const [previewing, setPreviewing] = useState(false)
  const [previewFrameReady, setPreviewFrameReady] = useState(false)
  const [measuredDuration, setMeasuredDuration] = useState<number | undefined>(undefined)

  const showCompactBody = compact || (remakeMode !== null && remakeMode !== undefined)
  const isMasonryGallery = layoutMode === 'masonry' && !showCompactBody
  const shouldCover = isMasonryGallery || fit === 'cover'
  const showSelectCheck = props.onToggleSelect !== undefined
  const durationLabel = formatMediaDuration(asset.durationSeconds ?? videoPoster.durationSeconds ?? measuredDuration)
  const timingRef = useRef({ durationSeconds: asset.durationSeconds, measuredDuration })
  timingRef.current = { durationSeconds: asset.durationSeconds, measuredDuration }
  const durationLabelRef = useRef(durationLabel)
  durationLabelRef.current = durationLabel
  const isStarred = asset.favorite || asset.pinnedSubject
  const favLabel = isStarred ? t('mediaLibrary.unfavorite') : t('mediaLibrary.favorite')

  useLayoutEffect(() => {
    if (asset.kind !== 'image') return
    const node = imgRef.current
    setImgLoaded(Boolean(node?.complete && node.naturalWidth > 0))
  }, [thumbUrl, asset.kind])

  const stopHoverPreview = useCallback((): void => {
    if (previewTimerRef.current !== undefined) {
      clearTimeout(previewTimerRef.current)
      previewTimerRef.current = undefined
    }
    const scrollListener = scrollListenerRef.current
    if (scrollListener !== undefined) {
      window.removeEventListener('scroll', scrollListener, true)
      scrollListenerRef.current = undefined
    }
    releaseVideoPreview(previewOwnerRef.current)
    if (!previewingRef.current && !previewMountedRef.current) return
    if (previewRafRef.current !== undefined) {
      cancelAnimationFrame(previewRafRef.current)
      previewRafRef.current = undefined
    }
    previewingRef.current = false
    setPreviewing(false)
    setPreviewFrameReady(false)
    previewMountedRef.current = false
    setPreviewMounted(false)
    if (videoProgressFillRef.current !== null) {
      videoProgressFillRef.current.style.width = '0%'
    }
    if (videoTimeRef.current !== null) {
      videoTimeRef.current.textContent = durationLabelRef.current ?? ''
    }
  }, [])

  useEffect(() => {
    if (previewDisabled) stopHoverPreview()
  }, [previewDisabled, stopHoverPreview])

  useEffect(() => () => {
    if (popTimerRef.current !== undefined) clearTimeout(popTimerRef.current)
    stopHoverPreview()
  }, [stopHoverPreview])

  useEffect(() => {
    if (!previewMounted) return
    const video = videoRef.current
    if (video === null) return
    previewingRef.current = true
    setPreviewing(true)
    void video.play().catch((error: unknown) => {
      // Autoplay policies or unready streams may reject silent preview playback.
      void error
    })

    const tick = (): void => {
      if (!previewingRef.current) return
      const cur = Number.isFinite(video.currentTime) ? video.currentTime : 0
      const dur = Number.isFinite(video.duration) && video.duration > 0
        ? video.duration
        : (timingRef.current.durationSeconds ?? timingRef.current.measuredDuration ?? 0)
      if (videoProgressFillRef.current !== null && dur > 0) {
        const pct = Math.min(100, Math.max(0, (cur / dur) * 100))
        videoProgressFillRef.current.style.width = `${pct.toFixed(1)}%`
      }
      if (videoTimeRef.current !== null) videoTimeRef.current.textContent = formatElapsedDuration(cur)
      previewRafRef.current = requestAnimationFrame(tick)
    }
    previewRafRef.current = requestAnimationFrame(tick)
    return () => {
      if (previewRafRef.current !== undefined) {
        cancelAnimationFrame(previewRafRef.current)
        previewRafRef.current = undefined
      }
      try {
        video.pause()
        video.removeAttribute('src')
        video.load()
      } catch (error: unknown) {
        // Ignore media reset errors when the browser has already unloaded the preview.
        void error
      }
    }
  }, [previewMounted])

  const startHoverPreview = (): void => {
    hoverBlockedRef.current = false
    if (asset.kind !== 'video' || showCompactBody || previewDisabled) return
    if (prefersReducedMotion() || !supportsHoverPointer()) return
    const blockWhileScrolling = (): void => {
      hoverBlockedRef.current = true
      stopHoverPreview()
    }
    const previousListener = scrollListenerRef.current
    if (previousListener !== undefined) window.removeEventListener('scroll', previousListener, true)
    scrollListenerRef.current = blockWhileScrolling
    window.addEventListener('scroll', blockWhileScrolling, true)
    if (previewTimerRef.current !== undefined) clearTimeout(previewTimerRef.current)
    previewTimerRef.current = setTimeout(() => {
      previewTimerRef.current = undefined
      if (hoverBlockedRef.current || previewDisabled) return
      claimVideoPreview(previewOwnerRef.current, stopHoverPreview)
      previewMountedRef.current = true
      setPreviewMounted(true)
    }, 350)
  }

  const handleCardLeave = (): void => {
    hoverBlockedRef.current = false
    stopHoverPreview()
  }

  const handleDragStart = (event: React.DragEvent): void => {
    cleanupDragRef.current?.()
    cleanupDragRef.current = startMediaAssetDrag(event.dataTransfer, asset)
  }

  const handleDragEnd = (): void => {
    cleanupDragRef.current?.()
    cleanupDragRef.current = undefined
  }

  const handlePrimaryActivate = (): void => {
    stopHoverPreview()
    if (props.onSelect !== undefined) props.onSelect(asset)
    else props.onOpenDetail?.(asset)
  }

  const reportMeasuredDimensions = (width: number, height: number): void => {
    if (props.onMeasureAspect === undefined) return
    if (asset.width !== undefined && asset.height !== undefined) return
    const ratio = clampAssetAspect(width, height)
    if (ratio !== undefined) props.onMeasureAspect(asset.id, ratio)
  }

  const cardNode = (
    <div
      className={clsx(
        css.card,
        compact && css.cardCompact,
        isMasonryGallery && css.cardGallery,
        selected && css.cardSelected,
        previewing && css.cardPreviewing,
      )}
      data-asset-key={`${asset.sourceId}:${asset.id}`}
      draggable
      onMouseEnter={startHoverPreview}
      onMouseLeave={handleCardLeave}
      onDragStart={handleDragStart}
      onDragEnd={handleDragEnd}
    >
      <div
        ref={videoPoster.ref}
        className={css.thumbBox}
        style={isMasonryGallery && aspectRatio !== undefined ? { aspectRatio: String(aspectRatio) } : undefined}
        role="button"
        tabIndex={0}
        aria-label={asset.name}
        onClick={handlePrimaryActivate}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault()
            handlePrimaryActivate()
          }
        }}
      >
        {asset.kind === 'image' ? (
          <img
            ref={imgRef}
            src={thumbUrl}
            alt={asset.name}
            loading="lazy"
            decoding="async"
            onLoad={(e) => {
              setImgLoaded(true)
              reportMeasuredDimensions(e.currentTarget.naturalWidth, e.currentTarget.naturalHeight)
            }}
            onError={() => {
              setImgLoaded(true)
            }}
            className={clsx(css.thumbImg, shouldCover && css.thumbCover, imgLoaded && css.thumbImgLoaded)}
          />
        ) : asset.kind === 'video' ? (
          <>
            {asset.storage.kind === 'video-remake-gateway' ? (
              <video
                src={thumbUrl}
                preload={props.nearViewport ? 'metadata' : 'none'}
                muted
                playsInline
                onLoadedMetadata={(e) => {
                  if (asset.durationSeconds === undefined && Number.isFinite(e.currentTarget.duration)) {
                    setMeasuredDuration(e.currentTarget.duration)
                  }
                }}
                className={clsx(css.thumbImg, css.thumbImgLoaded, shouldCover && css.thumbCover)}
              />
            ) : videoPoster.failed || videoPoster.src === undefined ? (
              <div className={css.videoPosterFallback} aria-hidden="true">
                <IconPlayOutlineRegular size={24} />
              </div>
            ) : (
              <img
                src={videoPoster.src}
                onLoad={(event) => {
                  reportMeasuredDimensions(event.currentTarget.naturalWidth, event.currentTarget.naturalHeight)
                }}
                alt=""
                loading="lazy"
                decoding="async"
                className={clsx(css.thumbImg, css.thumbImgLoaded, shouldCover && css.thumbCover)}
              />
            )}
            {previewMounted && (
              <video
                ref={videoRef}
                poster={videoPoster.src}
                src={mediaAssetContentUrl(asset, 'original')}
                preload="none"
                muted
                loop
                playsInline
                onLoadedMetadata={(e) => {
                  reportMeasuredDimensions(e.currentTarget.videoWidth, e.currentTarget.videoHeight)
                  if (
                    asset.durationSeconds === undefined
                    && Number.isFinite(e.currentTarget.duration)
                    && e.currentTarget.duration > 0
                  ) {
                    setMeasuredDuration(e.currentTarget.duration)
                  }
                }}
                onPlaying={() => setPreviewFrameReady(true)}
                className={clsx(css.videoPreview, previewFrameReady && css.videoPreviewReady, shouldCover && css.thumbCover)}
              />
            )}
            <span className={css.videoBadge} aria-hidden="true">
              {!showCompactBody && <span className={css.videoLiveDot} aria-hidden="true" />}
              <IconPlayOutlineRegular size={11} />
              <span ref={videoTimeRef} className={css.videoBadgeTime}>{durationLabel ?? ''}</span>
            </span>
            {!showCompactBody && (
              <div className={css.videoProgress} aria-hidden="true">
                <div ref={videoProgressFillRef} className={css.videoProgressFill} />
              </div>
            )}
          </>
        ) : asset.kind === 'audio' ? (
          <div className={css.audioPlaceholder}>
            <div className={css.audioTop}>
              <span className={css.audioKindTag}>
                <IconMicrophoneOutlineRegular size={13} />
                <span>{t('mediaLibrary.kind.audio')}</span>
              </span>
              {durationLabel !== undefined && (
                <span className={css.audioDuration}>{durationLabel}</span>
              )}
            </div>
            <div className={css.audioWaveBars} aria-hidden="true">
              {AUDIO_WAVE_HEIGHTS.map((height, idx) => (
                <span
                  key={idx}
                  className={css.audioWaveBar}
                  style={{ height: `${Math.round(height * 0.65)}px`, '--bar-i': idx } as WaveBarStyle}
                />
              ))}
            </div>
            <span className={css.audioName}>{asset.name}</span>
          </div>
        ) : (
          <div className={css.filePlaceholder}>
            <FileTypeIcon path={asset.name} size={28} />
            <span className={css.filePlaceholderName}>{asset.name}</span>
          </div>
        )}

        {!showCompactBody && !showSubjectLabel && (asset.kind === 'image' || asset.kind === 'video') && (
          <>
            <div className={css.thumbScrim} aria-hidden="true" />
            <div
              className={clsx(
                css.thumbHoverCaption,
                asset.kind === 'video' && css.thumbHoverCaptionVideo,
              )}
              aria-hidden="true"
            >
              <span className={css.thumbHoverCaptionText}>{asset.name}</span>
            </div>
          </>
        )}
      </div>

      {showSelectCheck && (
        <div className={clsx(css.overlayTopLeft, (selected || selectionMode) && css.overlayVisible)}>
          <Tooltip label={t('mediaLibrary.selectItem')} side="top" portal>
            <button
              type="button"
              className={clsx(css.checkBtn, selected && css.checkBtnSelected)}
              aria-label={t('mediaLibrary.selectItem')}
              aria-pressed={selected}
              onClick={(e) => {
                e.stopPropagation()
                props.onToggleSelect?.(asset)
              }}
            >
              <IconCheckOutlineRegular size={12} className={css.checkBtnIcon} />
            </button>
          </Tooltip>
        </div>
      )}

      {!showCompactBody && asset.scope === 'tenant' && props.onToggleFavorite !== undefined && (
        <div className={clsx(css.overlayTopRight, isStarred && css.overlayVisible)}>
          <Tooltip label={favLabel} side="top" portal>
            <button
              type="button"
              className={clsx(
                css.overlayIconBtn,
                isStarred && css.overlayIconBtnActive,
                starPopping && css.overlayStarPop,
              )}
              aria-label={favLabel}
              aria-pressed={isStarred}
              onClick={(e) => {
                e.stopPropagation()
                setStarPopping(true)
                if (popTimerRef.current !== undefined) clearTimeout(popTimerRef.current)
                popTimerRef.current = setTimeout(() => { setStarPopping(false) }, 240)
                props.onToggleFavorite?.(asset)
              }}
            >
              <StarGlyph filled={isStarred} size={13} />
            </button>
          </Tooltip>
        </div>
      )}

      {!showCompactBody && (props.onUse !== undefined || (asset.scope === 'shared-readonly' && props.onImport !== undefined)) && (
        <div className={css.overlayBottomRight}>
          {asset.scope === 'shared-readonly' && props.onImport !== undefined && (
            <button
              type="button"
              className={css.overlayPillBtn}
              onClick={(e) => {
                e.stopPropagation()
                props.onImport?.(asset)
              }}
            >
              {t('mediaLibrary.importToPersonal')}
            </button>
          )}
          {props.onUse !== undefined && (
            <button
              type="button"
              className={css.overlayPillBtn}
              onClick={(e) => {
                e.stopPropagation()
                props.onUse?.(asset)
              }}
            >
              {t('mediaLibrary.use')}
            </button>
          )}
        </div>
      )}

      {showCompactBody && (
        <div className={css.cardBody}>
          <div className={css.cardTitle} title={asset.name}>{asset.name}</div>
          <div className={css.cardFooter}>
            {asset.scope === 'tenant' && props.onToggleFavorite !== undefined && (
              <Tooltip label={favLabel} side="top" portal>
                <button
                  type="button"
                  className={clsx(css.iconBtn, isStarred && css.detailStarActive)}
                  aria-label={favLabel}
                  aria-pressed={isStarred}
                  onClick={() => { props.onToggleFavorite?.(asset) }}
                >
                  <StarGlyph filled={isStarred} size={13} />
                </button>
              </Tooltip>
            )}
            {asset.scope === 'shared-readonly' && props.onImport !== undefined && (
              <button
                type="button"
                className={css.iconBtn}
                onClick={() => { props.onImport?.(asset) }}
              >
                {t('mediaLibrary.importToPersonal')}
              </button>
            )}

            {remakeMode !== null && remakeMode !== undefined && props.onUse !== undefined ? (
              asset.kind === 'video' ? (
                <button
                  type="button"
                  className={css.iconBtn}
                  onClick={() => { props.onUse?.(asset, 'source') }}
                >
                  {t('mediaLibrary.slot.source')}
                </button>
              ) : (
                <div className={css.slotGroup}>
                  <button
                    type="button"
                    className={css.iconBtn}
                    onClick={() => { props.onUse?.(asset, 'product') }}
                  >
                    {t('mediaLibrary.slot.product')}
                  </button>
                  {remakeMode === 'both' && (
                    <button
                      type="button"
                      className={css.iconBtn}
                      onClick={() => { props.onUse?.(asset, 'person') }}
                    >
                      {t('mediaLibrary.slot.person')}
                    </button>
                  )}
                </div>
              )
            ) : props.onUse !== undefined && (
              <button
                type="button"
                className={css.iconBtn}
                onClick={() => { props.onUse?.(asset) }}
              >
                {compact ? t('mediaLibrary.insert') : t('mediaLibrary.use')}
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  )

  if (!showSubjectLabel || showCompactBody) return cardNode

  return (
    <div className={css.subjectTile}>
      {cardNode}
      <div className={css.subjectCaption} title={asset.name}>
        {`@${asset.name}`}
      </div>
    </div>
  )
}
