/**
 * Full-viewport immersive asset lightbox with bottom filmstrip switcher and a
 * collapsible right-hand metadata inspector with inline rename and subject pin.
 * @module @deepseek-ai/dsh-client-ui-media-library/src/client/MediaAssetLightbox
 */

import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import clsx from 'clsx'
import {
  FileTypeIcon,
  IconChevronLeftOutlineRegular,
  IconChevronRightOutlineRegular,
  IconCloseOutlineRegular,
  IconCopyOutlineRegular,
  IconDownloadOutlineRegular,
  IconMicrophoneOutlineRegular,
  IconPanelLeftOutlineRegular,
  IconPlayOutlineRegular,
  Modal,
  Tooltip,
  fileSizeText,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
import type {
  MediaAssetId,
  MediaAssetOrigin,
  MediaAssetRecord,
  MediaAssetRole,
} from '@deepseek-ai/dsh-media-library/types'
import { formatMediaDuration } from './AssetCard.tsx'
import type { MediaLibraryMessageKey } from './locales.ts'
import css from './MediaLibrary.module.css'
import {
  computeLightboxMediaRect,
  createMorphGhost,
  prefersReducedMotion,
  supportsWebAnimations,
} from './motion.ts'
import { StarGlyph } from './StarGlyph.tsx'
import { mediaAssetContentUrl } from './upload.ts'

/** Roles treated as reusable subjects alongside explicitly pinned items. */
export const SUBJECT_ROLES = new Set<MediaAssetRole>(['product', 'model', 'logo'])

const AI_OUTPUT_ORIGINS = new Set<MediaAssetOrigin>([
  'image2-output',
  'image2-split',
  'tool-image-output',
  'video-output',
  'tool-video-output',
  'video-remake-delivery',
])

const LIGHTBOX_WAVE_HEIGHTS = [28, 48, 72, 54, 88, 64, 42, 82, 94, 58, 76, 48, 66, 36, 52, 32, 60, 44, 70, 38]

/**
 * Determine whether an asset belongs to the Subject Library.
 * @param asset - candidate asset record.
 * @returns true when the asset is an image pinned as subject or bearing a subject role.
 */
export function isAssetInSubjects(asset: MediaAssetRecord): boolean {
  return asset.favorite || asset.pinnedSubject || (asset.kind === 'image' && SUBJECT_ROLES.has(asset.role))
}

function isTextEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false
  return target instanceof HTMLInputElement
    || target instanceof HTMLTextAreaElement
    || target instanceof HTMLSelectElement
    || target.isContentEditable
}

function resolveSourceLabelKey(asset: MediaAssetRecord): MediaLibraryMessageKey {
  if (asset.scope === 'shared-readonly' || asset.origin === 'external-readonly') {
    return 'mediaLibrary.detail.sourceShared'
  }
  return AI_OUTPUT_ORIGINS.has(asset.origin)
    ? 'mediaLibrary.detail.sourceOutput'
    : 'mediaLibrary.detail.sourceUpload'
}

function formatAddedTime(timestamp: number): string {
  try {
    return new Intl.DateTimeFormat(undefined, {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    }).format(new Date(timestamp))
  } catch {
    return ''
  }
}

/** Props for {@link MediaAssetLightbox}. */
export interface MediaAssetLightboxProps {
  readonly asset: MediaAssetRecord
  readonly items: readonly MediaAssetRecord[]
  readonly detailIndex: number
  readonly t: (key: MediaLibraryMessageKey) => string
  readonly getCardElement?: ((asset: MediaAssetRecord) => HTMLElement | null) | undefined
  readonly onClose: () => void
  readonly onNavigate: (asset: MediaAssetRecord) => void
  readonly onToggleFavorite: (asset: MediaAssetRecord) => void
  readonly onUpdateAsset: (
    id: MediaAssetId,
    patch: { readonly name?: string; readonly role?: MediaAssetRole; readonly pinnedSubject?: boolean; readonly note?: string },
  ) => void
  readonly onRemoveAsset: (id: MediaAssetId) => void
  readonly onUseAsset?: ((asset: MediaAssetRecord) => void) | undefined
  readonly onImportAsset: (asset: MediaAssetRecord) => void
}

/**
 * Render an immersive full-viewport lightbox paired with a collapsible metadata inspector.
 * @param props - active asset, navigable collection slice, and mutation callbacks.
 * @returns the lightbox dialog portal.
 */
export function MediaAssetLightbox(props: MediaAssetLightboxProps): React.ReactElement {
  const { asset, items, detailIndex, t, getCardElement, onClose, onNavigate, onToggleFavorite } = props
  const [inspectorOpen, setInspectorOpen] = useState(true)
  const [zoomed, setZoomed] = useState(false)
  const [zoomOrigin, setZoomOrigin] = useState('50% 50%')
  const [isOpen, setIsOpen] = useState(() => prefersReducedMotion() || !supportsWebAnimations())
  const [switchingDir, setSwitchingDir] = useState<'next' | 'prev' | null>(null)
  const [draftName, setDraftName] = useState(asset.name)
  const [showSaved, setShowSaved] = useState(false)
  const [copiedPrompt, setCopiedPrompt] = useState(false)
  const [confirmRemove, setConfirmRemove] = useState(false)

  const activeThumbRef = useRef<HTMLButtonElement | null>(null)
  const stageWrapRef = useRef<HTMLDivElement | null>(null)
  const stageRef = useRef<HTMLDivElement | null>(null)
  const stageMediaRef = useRef<HTMLImageElement | HTMLVideoElement | null>(null)
  const savedTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const copiedTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const closeTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const switchTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const openRafRef = useRef<number | undefined>(undefined)

  const activeMorphAnimRef = useRef<Animation | null>(null)
  const activeGhostRef = useRef<HTMLDivElement | null>(null)
  const hiddenCardElRef = useRef<HTMLElement | null>(null)
  const hiddenStageElRef = useRef<HTMLElement | null>(null)
  const morphSeqRef = useRef(0)
  const closingRef = useRef(false)
  const navDirRef = useRef<1 | -1 | 0>(0)
  const prevAssetIdRef = useRef(asset.id)
  const initialAssetRef = useRef(asset)
  const getCardElementRef = useRef(getCardElement)
  getCardElementRef.current = getCardElement

  const cleanupMorph = useCallback((): void => {
    if (activeMorphAnimRef.current !== null) {
      try {
        activeMorphAnimRef.current.cancel()
      } catch (error: unknown) {
        void error
      }
      activeMorphAnimRef.current = null
    }
    if (activeGhostRef.current !== null && activeGhostRef.current.parentNode !== null) {
      activeGhostRef.current.parentNode.removeChild(activeGhostRef.current)
    }
    activeGhostRef.current = null
    if (hiddenCardElRef.current !== null) {
      hiddenCardElRef.current.style.visibility = ''
      hiddenCardElRef.current = null
    }
    if (hiddenStageElRef.current !== null) {
      hiddenStageElRef.current.style.visibility = ''
      hiddenStageElRef.current = null
    }
  }, [])

  useEffect(() => {
    setDraftName(asset.name)
    setZoomed(false)
    setZoomOrigin('50% 50%')
    setConfirmRemove(false)
    setCopiedPrompt(false)
  }, [asset.id, asset.name])

  useEffect(() => () => {
    cleanupMorph()
    if (savedTimerRef.current !== undefined) clearTimeout(savedTimerRef.current)
    if (copiedTimerRef.current !== undefined) clearTimeout(copiedTimerRef.current)
    if (closeTimerRef.current !== undefined) clearTimeout(closeTimerRef.current)
    if (switchTimerRef.current !== undefined) clearTimeout(switchTimerRef.current)
    if (openRafRef.current !== undefined) cancelAnimationFrame(openRafRef.current)
  }, [cleanupMorph])

  useLayoutEffect(() => {
    if (prefersReducedMotion() || !supportsWebAnimations()) {
      setIsOpen(true)
      return
    }
    const openAsset = initialAssetRef.current
    const sourceCard = getCardElementRef.current?.(openAsset) ?? null
    const srcRect = sourceCard?.getBoundingClientRect()
    const rawMedia = sourceCard?.querySelector('img, video') ?? null
    const sourceMediaEl = rawMedia instanceof HTMLImageElement || rawMedia instanceof HTMLVideoElement
      ? rawMedia
      : null

    if (
      sourceCard !== null
      && srcRect !== undefined
      && srcRect.width > 0
      && srcRect.height > 0
      && (openAsset.kind === 'image' || openAsset.kind === 'video')
    ) {
      const stageMedia = stageMediaRef.current
      const stageMediaRect = stageMedia?.getBoundingClientRect()
      const dstRect = stageMediaRect !== undefined && stageMediaRect.width > 0 && stageMediaRect.height > 0
        ? stageMediaRect
        : stageWrapRef.current !== null
          ? computeLightboxMediaRect(
            stageWrapRef.current.getBoundingClientRect(),
            openAsset.width,
            openAsset.height,
            srcRect.width / srcRect.height,
          )
          : undefined

      const ghost = createMorphGhost(
        sourceMediaEl,
        openAsset.kind === 'image' ? mediaAssetContentUrl(openAsset, 'thumb') : undefined,
        srcRect,
        '12px',
        css.morphGhost,
      )

      if (ghost !== null && dstRect !== undefined && dstRect.width > 0 && dstRect.height > 0) {
        const seq = ++morphSeqRef.current
        hiddenCardElRef.current = sourceCard
        sourceCard.style.visibility = 'hidden'
        if (stageMedia !== null) {
          hiddenStageElRef.current = stageMedia
          stageMedia.style.visibility = 'hidden'
        }
        document.body.appendChild(ghost)
        activeGhostRef.current = ghost

        const anim = ghost.animate(
          [
            {
              left: `${srcRect.left}px`,
              top: `${srcRect.top}px`,
              width: `${srcRect.width}px`,
              height: `${srcRect.height}px`,
              borderRadius: '12px',
              boxShadow: '0 4px 16px rgba(0, 0, 0, 0.16)',
            },
            {
              left: `${dstRect.left}px`,
              top: `${dstRect.top}px`,
              width: `${dstRect.width}px`,
              height: `${dstRect.height}px`,
              borderRadius: '10px',
              boxShadow: '0 24px 64px rgba(0, 0, 0, 0.55)',
            },
          ],
          {
            duration: 360,
            easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
            fill: 'forwards',
          },
        )
        activeMorphAnimRef.current = anim

        const finishOpen = (): void => {
          if (seq !== morphSeqRef.current) return
          cleanupMorph()
        }
        anim.onfinish = finishOpen
        anim.oncancel = finishOpen

        openRafRef.current = requestAnimationFrame(() => {
          setIsOpen(true)
        })
        return
      }
    }

    openRafRef.current = requestAnimationFrame(() => {
      setIsOpen(true)
    })
  }, [cleanupMorph])

  useLayoutEffect(() => {
    if (prevAssetIdRef.current === asset.id) return
    prevAssetIdRef.current = asset.id
    const dir = navDirRef.current
    navDirRef.current = 0
    if (dir === 0 || stageRef.current === null || prefersReducedMotion() || !supportsWebAnimations()) return

    stageRef.current.animate(
      [
        { opacity: 0, transform: `translate3d(${dir * 28}px, 0, 0) scale(0.985)` },
        { opacity: 1, transform: 'translate3d(0, 0, 0) scale(1)' },
      ],
      { duration: 260, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' },
    )
  }, [asset.id])

  useEffect(() => {
    const el = activeThumbRef.current
    if (el !== null && typeof el.scrollIntoView === 'function') {
      el.scrollIntoView({ behavior: prefersReducedMotion() ? 'auto' : 'smooth', inline: 'center', block: 'nearest' })
    }
  }, [asset.id])

  const requestClose = useCallback((): void => {
    if (closingRef.current) return
    if (prefersReducedMotion() || !supportsWebAnimations()) {
      onClose()
      return
    }

    closingRef.current = true
    if (switchTimerRef.current !== undefined) {
      clearTimeout(switchTimerRef.current)
      switchTimerRef.current = undefined
    }
    if (closeTimerRef.current !== undefined) {
      clearTimeout(closeTimerRef.current)
      closeTimerRef.current = undefined
    }
    if (openRafRef.current !== undefined) {
      cancelAnimationFrame(openRafRef.current)
      openRafRef.current = undefined
    }
    cleanupMorph()

    const destCard = getCardElement?.(asset) ?? null
    const fromEl = stageMediaRef.current
    const fromRect = fromEl?.getBoundingClientRect()
    const destRect = destCard?.getBoundingClientRect()
    const destInViewport = destRect !== undefined
      && destRect.width > 0
      && destRect.height > 0
      && destRect.bottom > 0
      && destRect.top < window.innerHeight

    if (
      destCard !== null
      && fromEl !== null
      && fromRect !== undefined
      && fromRect.width > 0
      && fromRect.height > 0
      && destInViewport
      && (asset.kind === 'image' || asset.kind === 'video')
    ) {
      const ghost = createMorphGhost(
        fromEl,
        asset.kind === 'image' ? mediaAssetContentUrl(asset, 'display') : undefined,
        fromRect,
        '10px',
        css.morphGhost,
      )
      if (ghost !== null) {
        const seq = ++morphSeqRef.current
        hiddenStageElRef.current = fromEl
        hiddenCardElRef.current = destCard
        fromEl.style.visibility = 'hidden'
        destCard.style.visibility = 'hidden'
        document.body.appendChild(ghost)
        activeGhostRef.current = ghost
        setIsOpen(false)

        const anim = ghost.animate(
          [
            {
              left: `${fromRect.left}px`,
              top: `${fromRect.top}px`,
              width: `${fromRect.width}px`,
              height: `${fromRect.height}px`,
              borderRadius: '10px',
              boxShadow: '0 24px 64px rgba(0, 0, 0, 0.55)',
            },
            {
              left: `${destRect.left}px`,
              top: `${destRect.top}px`,
              width: `${destRect.width}px`,
              height: `${destRect.height}px`,
              borderRadius: '12px',
              boxShadow: '0 2px 10px rgba(0, 0, 0, 0.08)',
            },
          ],
          {
            duration: 300,
            easing: 'cubic-bezier(0.32, 0.72, 0, 1)',
            fill: 'forwards',
          },
        )
        activeMorphAnimRef.current = anim

        const finishClose = (): void => {
          if (seq !== morphSeqRef.current) return
          cleanupMorph()
          onClose()
        }
        anim.onfinish = finishClose
        anim.oncancel = finishClose
        return
      }
    }

    setIsOpen(false)
    closeTimerRef.current = setTimeout(() => {
      onClose()
    }, 280)
  }, [asset, cleanupMorph, getCardElement, onClose])

  const navigateWithDirection = useCallback((target: MediaAssetRecord, dir: 1 | -1): void => {
    cleanupMorph()
    if (closingRef.current) return
    if (switchTimerRef.current !== undefined) {
      clearTimeout(switchTimerRef.current)
      switchTimerRef.current = undefined
    }
    if (prefersReducedMotion() || !supportsWebAnimations()) {
      onNavigate(target)
      return
    }
    navDirRef.current = dir
    setSwitchingDir(dir > 0 ? 'next' : 'prev')
    switchTimerRef.current = setTimeout(() => {
      switchTimerRef.current = undefined
      setSwitchingDir(null)
      onNavigate(target)
    }, 95)
  }, [cleanupMorph, onNavigate])

  const prevAsset = detailIndex > 0 ? items[detailIndex - 1] : undefined
  const nextAsset = detailIndex >= 0 && detailIndex < items.length - 1 ? items[detailIndex + 1] : undefined

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (isTextEditableTarget(event.target)) return
      if (event.key === 'ArrowLeft' && prevAsset !== undefined) {
        event.preventDefault()
        navigateWithDirection(prevAsset, -1)
      } else if (event.key === 'ArrowRight' && nextAsset !== undefined) {
        event.preventDefault()
        navigateWithDirection(nextAsset, 1)
      } else if (event.key.toLowerCase() === 'i') {
        event.preventDefault()
        setInspectorOpen(open => !open)
      } else if (event.key.toLowerCase() === 'f' && asset.scope === 'tenant') {
        event.preventDefault()
        onToggleFavorite(asset)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => { window.removeEventListener('keydown', onKeyDown) }
  }, [asset, navigateWithDirection, nextAsset, onToggleFavorite, prevAsset])

  const normalizedDraftName = draftName.replace(/@/g, '').replace(/\s+/g, ' ').trim()

  const commitDetailName = (): void => {
    if (asset.scope !== 'tenant') return
    if (normalizedDraftName.length === 0) {
      setDraftName(asset.name)
      return
    }
    if (normalizedDraftName !== asset.name) {
      props.onUpdateAsset(asset.id, { name: normalizedDraftName })
      setShowSaved(true)
      if (savedTimerRef.current !== undefined) clearTimeout(savedTimerRef.current)
      savedTimerRef.current = setTimeout(() => { setShowSaved(false) }, 1600)
    }
  }

  const toggleDetailSubject = (): void => {
    if (asset.scope !== 'tenant') return
    onToggleFavorite(asset)
  }

  const handleCopyPrompt = (): void => {
    const prompt = asset.originMeta?.prompt
    if (!prompt) return
    if (typeof navigator !== 'undefined' && 'clipboard' in navigator) {
      void navigator.clipboard.writeText(prompt).catch(() => {})
    }
    setCopiedPrompt(true)
    if (copiedTimerRef.current !== undefined) clearTimeout(copiedTimerRef.current)
    copiedTimerRef.current = setTimeout(() => { setCopiedPrompt(false) }, 1400)
  }

  const handleKeyDownCapture = (event: React.KeyboardEvent<HTMLDivElement>): void => {
    if (event.key === 'Escape' && confirmRemove) {
      event.preventDefault()
      event.stopPropagation()
      setConfirmRemove(false)
    }
  }

  const isStarred = asset.favorite || asset.pinnedSubject
  const durationLabel = formatMediaDuration(asset.durationSeconds)
  const specsValue = asset.width !== undefined && asset.height !== undefined
    ? `${asset.width} × ${asset.height}`
    : durationLabel
  const addedTime = formatAddedTime(asset.createdAt)
  const cleanRefName = (asset.name.replace(/@/g, '').trim() || asset.name)

  return (
    <Modal
      open
      headless
      backdropBlur={false}
      title={asset.name}
      onClose={requestClose}
      onKeyDownCapture={handleKeyDownCapture}
      className={clsx(css.lightboxDialog, isOpen && css.lbOpen)}
    >
      <div className={css.lbRoot}>
        <div className={css.lbMain}>
          <div className={css.lbTopbar}>
            <div className={css.lbTopGroup}>
              {detailIndex >= 0 && items.length > 0 && (
                <span className={css.lbCounter}>{`${detailIndex + 1} / ${items.length}`}</span>
              )}
              {asset.kind === 'image' && (
                <button
                  type="button"
                  className={clsx(css.lbPillBtn, zoomed && css.lbPillBtnActive)}
                  aria-pressed={zoomed}
                  onClick={() => {
                    if (!zoomed) setZoomOrigin('50% 50%')
                    setZoomed(current => !current)
                  }}
                >
                  {zoomed ? t('mediaLibrary.detail.zoomOut') : t('mediaLibrary.detail.zoomIn')}
                </button>
              )}
            </div>

            <div className={css.lbTopGroup}>
              {asset.scope === 'tenant' && (
                <Tooltip label={isStarred ? t('mediaLibrary.unfavorite') : t('mediaLibrary.favorite')} side="bottom" portal>
                  <button
                    type="button"
                    className={clsx(css.lbPillBtn, css.lbPillIcon, isStarred && css.lbPillStarActive)}
                    aria-label={isStarred ? t('mediaLibrary.unfavorite') : t('mediaLibrary.favorite')}
                    aria-pressed={isStarred}
                    onClick={() => { props.onToggleFavorite(asset) }}
                  >
                    <StarGlyph filled={isStarred} size={15} />
                  </button>
                </Tooltip>
              )}

              <Tooltip label={t('mediaLibrary.download')} side="bottom" portal>
                <a
                  className={clsx(css.lbPillBtn, css.lbPillIcon)}
                  href={mediaAssetContentUrl(asset, 'original', true)}
                  download={asset.name}
                  aria-label={t('mediaLibrary.download')}
                >
                  <IconDownloadOutlineRegular size={15} />
                </a>
              </Tooltip>

              {asset.scope === 'shared-readonly' && (
                <button
                  type="button"
                  className={css.lbPillBtn}
                  onClick={() => { props.onImportAsset(asset) }}
                >
                  {t('mediaLibrary.importToPersonal')}
                </button>
              )}

              {props.onUseAsset !== undefined && (
                <button
                  type="button"
                  className={clsx(css.lbPillBtn, css.lbPillPrimary)}
                  onClick={() => { props.onUseAsset?.(asset) }}
                >
                  {t('mediaLibrary.use')}
                </button>
              )}

              <Tooltip label={t('mediaLibrary.detail.toggleInspector')} side="bottom" portal>
                <button
                  type="button"
                  className={clsx(css.lbPillBtn, inspectorOpen && css.lbPillBtnActive)}
                  aria-pressed={inspectorOpen}
                  onClick={() => { setInspectorOpen(open => !open) }}
                >
                  <IconPanelLeftOutlineRegular size={14} className={css.lbInspectorGlyph} />
                  <span>{t('mediaLibrary.detail.inspector')}</span>
                  <span className={css.lbKeyHint} aria-hidden="true">{t('mediaLibrary.detail.inspectorKey')}</span>
                </button>
              </Tooltip>

              <Tooltip label={t('mediaLibrary.detail.close')} side="bottom" portal>
                <button
                  type="button"
                  className={clsx(css.lbPillBtn, css.lbPillIcon)}
                  aria-label={t('mediaLibrary.detail.close')}
                  onClick={requestClose}
                >
                  <IconCloseOutlineRegular size={15} />
                </button>
              </Tooltip>
            </div>
          </div>

          <div
            ref={stageWrapRef}
            className={css.lbStageWrap}
            onClick={(e) => {
              if (e.target === e.currentTarget || e.target === stageRef.current) {
                requestClose()
              }
            }}
          >
            {prevAsset !== undefined && (
              <Tooltip label={t('mediaLibrary.detail.prev')} side="right" portal>
                <button
                  type="button"
                  className={clsx(css.lbNavBtn, css.lbNavPrev)}
                  aria-label={t('mediaLibrary.detail.prev')}
                  onClick={() => { navigateWithDirection(prevAsset, -1) }}
                >
                  <IconChevronLeftOutlineRegular size={18} />
                </button>
              </Tooltip>
            )}

            <div
              ref={stageRef}
              className={clsx(
                css.lbStage,
                switchingDir === 'next' && css.lbStageSwitchingNext,
                switchingDir === 'prev' && css.lbStageSwitchingPrev,
              )}
            >
              {asset.kind === 'image' ? (
                <img
                  ref={(node) => { stageMediaRef.current = node }}
                  src={mediaAssetContentUrl(asset, 'display')}
                  alt={asset.name}
                  className={clsx(css.lbImg, zoomed && css.lbImgZoomed)}
                  style={{ transformOrigin: zoomOrigin }}
                  onClick={(e) => {
                    if (!zoomed) {
                      const rect = e.currentTarget.getBoundingClientRect()
                      if (rect.width > 0 && rect.height > 0) {
                        const px = Math.max(10, Math.min(90, ((e.clientX - rect.left) / rect.width) * 100))
                        const py = Math.max(10, Math.min(90, ((e.clientY - rect.top) / rect.height) * 100))
                        setZoomOrigin(`${px.toFixed(1)}% ${py.toFixed(1)}%`)
                      }
                    }
                    setZoomed(current => !current)
                  }}
                />
              ) : asset.kind === 'video' ? (
                <video
                  key={asset.id}
                  ref={(node) => { stageMediaRef.current = node }}
                  src={mediaAssetContentUrl(asset, 'original')}
                  controls
                  playsInline
                  className={css.lbVideo}
                />
              ) : asset.kind === 'audio' ? (
                <div className={css.lbAudioCard}>
                  <div className={css.lbAudioHead}>
                    <span className={css.lbAudioTitle}>{asset.name}</span>
                    {durationLabel !== undefined && (
                      <span className={css.lbAudioMeta}>{durationLabel}</span>
                    )}
                  </div>
                  <div className={css.lbAudioBars} aria-hidden="true">
                    {LIGHTBOX_WAVE_HEIGHTS.map((height, idx) => (
                      <span
                        key={idx}
                        className={css.lbAudioBar}
                        style={{ height: `${Math.round(height * 0.6)}px` }}
                      />
                    ))}
                  </div>
                  <audio
                    key={asset.id}
                    src={mediaAssetContentUrl(asset, 'original')}
                    controls
                    className={css.lbAudioControl}
                  />
                </div>
              ) : (
                <div className={css.lbFileCard}>
                  <FileTypeIcon path={asset.name} size={42} />
                  <span className={css.lbFileName}>{asset.name}</span>
                  <span className={css.lbFileSize}>{fileSizeText(asset.bytes)}</span>
                </div>
              )}
            </div>

            {nextAsset !== undefined && (
              <Tooltip label={t('mediaLibrary.detail.next')} side="left" portal>
                <button
                  type="button"
                  className={clsx(css.lbNavBtn, css.lbNavNext)}
                  aria-label={t('mediaLibrary.detail.next')}
                  onClick={() => { navigateWithDirection(nextAsset, 1) }}
                >
                  <IconChevronRightOutlineRegular size={18} />
                </button>
              </Tooltip>
            )}
          </div>

          {items.length > 1 && (
            <div className={css.lbFilmstrip} role="navigation" aria-label={t('mediaLibrary.detail.filmstrip')}>
              {items.map((item, itemIdx) => {
                const isActive = item.id === asset.id && item.sourceId === asset.sourceId
                return (
                  <button
                    key={`${item.sourceId}:${item.id}`}
                    ref={isActive ? activeThumbRef : undefined}
                    type="button"
                    className={clsx(css.lbFilmThumb, isActive && css.lbFilmThumbActive)}
                    aria-label={item.name}
                    aria-current={isActive ? 'true' : undefined}
                    onClick={() => {
                      if (!isActive) {
                        const dir: 1 | -1 = detailIndex >= 0 && itemIdx < detailIndex ? -1 : 1
                        navigateWithDirection(item, dir)
                      }
                    }}
                  >
                    {item.kind === 'image' ? (
                      <img src={mediaAssetContentUrl(item, 'thumb')} alt="" />
                    ) : item.kind === 'video' ? (
                      <IconPlayOutlineRegular size={14} />
                    ) : item.kind === 'audio' ? (
                      <IconMicrophoneOutlineRegular size={14} />
                    ) : (
                      <FileTypeIcon path={item.name} size={16} />
                    )}
                  </button>
                )
              })}
            </div>
          )}
        </div>

        <aside
          className={clsx(css.lbInspector, !inspectorOpen && css.lbInspectorCollapsed)}
          aria-label={t('mediaLibrary.detail.title')}
          aria-hidden={!inspectorOpen}
        >
          <div className={css.lbInspInner}>
            <div className={css.lbInspBody}>
              <div className={css.lbInspHead}>
                <span>{t('mediaLibrary.detail.title')}</span>
                <span className={clsx(css.lbSavedTag, showSaved && css.lbSavedTagVisible)}>
                  {t('mediaLibrary.detail.saved')}
                </span>
              </div>

              {asset.scope === 'tenant' ? (
                <input
                  type="text"
                  className={css.lbTitleInput}
                  aria-label={t('mediaLibrary.detail.name')}
                  value={draftName}
                  onChange={(e) => { setDraftName(e.target.value) }}
                  onBlur={commitDetailName}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault()
                      commitDetailName()
                      e.currentTarget.blur()
                    }
                  }}
                />
              ) : (
                <div className={css.lbTitleReadonly}>{asset.name}</div>
              )}

              <div className={css.lbMetaList}>
                <div className={css.lbMetaRow}>
                  <span className={css.lbMetaKey}>{t('mediaLibrary.detail.type')}</span>
                  <span className={css.lbMetaVal}>{t(`mediaLibrary.kind.${asset.kind}`)}</span>
                </div>
                {specsValue !== undefined && (
                  <div className={css.lbMetaRow}>
                    <span className={css.lbMetaKey}>{t('mediaLibrary.detail.specs')}</span>
                    <span className={css.lbMetaVal}>{specsValue}</span>
                  </div>
                )}
                <div className={css.lbMetaRow}>
                  <span className={css.lbMetaKey}>{t('mediaLibrary.detail.size')}</span>
                  <span className={css.lbMetaVal}>{fileSizeText(asset.bytes)}</span>
                </div>
                <div className={css.lbMetaRow}>
                  <span className={css.lbMetaKey}>{t('mediaLibrary.detail.source')}</span>
                  <span className={css.lbMetaVal}>{t(resolveSourceLabelKey(asset))}</span>
                </div>
                {addedTime !== '' && (
                  <div className={css.lbMetaRow}>
                    <span className={css.lbMetaKey}>{t('mediaLibrary.detail.createdAt')}</span>
                    <span className={css.lbMetaVal}>{addedTime}</span>
                  </div>
                )}
              </div>

              {asset.scope === 'tenant' && (
                <div className={css.lbSwitchRow}>
                  <div className={css.lbSwitchCopy}>
                    <div className={css.lbSwitchTitle}>{t('mediaLibrary.subject.pin')}</div>
                    <div className={css.lbSwitchHint}>
                      {isStarred
                        ? `${t('mediaLibrary.detail.subjectCitePrefix')}${cleanRefName}${t('mediaLibrary.detail.subjectCiteSuffix')}`
                        : t('mediaLibrary.detail.subjectEnableHint')}
                    </div>
                  </div>
                  <button
                    type="button"
                    className={clsx(css.lbSwitch, isStarred && css.lbSwitchOn)}
                    aria-pressed={isStarred}
                    aria-label={isStarred ? t('mediaLibrary.subject.unpin') : t('mediaLibrary.subject.pin')}
                    onClick={toggleDetailSubject}
                  >
                    <span className={css.lbSwitchThumb} />
                  </button>
                </div>
              )}

              {asset.originMeta?.prompt && (
                <div className={css.lbPromptBox}>
                  <div className={css.lbPromptHead}>
                    <span>{t('mediaLibrary.detail.prompt')}</span>
                    <button
                      type="button"
                      className={css.lbCopyBtn}
                      onClick={handleCopyPrompt}
                    >
                      <IconCopyOutlineRegular size={12} />
                      <span>{copiedPrompt ? t('mediaLibrary.detail.copiedPrompt') : t('mediaLibrary.detail.copyPrompt')}</span>
                    </button>
                  </div>
                  <p className={css.lbPromptText}>{asset.originMeta.prompt}</p>
                </div>
              )}
            </div>

            <div className={css.lbInspFooter}>
              {confirmRemove ? (
                <>
                  <button
                    type="button"
                    className={css.lbInspBtn}
                    onClick={() => { setConfirmRemove(false) }}
                  >
                    {t('mediaLibrary.cancel')}
                  </button>
                  <button
                    type="button"
                    className={clsx(css.lbInspBtn, css.lbInspBtnDangerSolid)}
                    onClick={() => {
                      cleanupMorph()
                      setConfirmRemove(false)
                      props.onRemoveAsset(asset.id)
                    }}
                  >
                    {t('mediaLibrary.removeConfirmAction')}
                  </button>
                </>
              ) : (
                <>
                  <a
                    className={css.lbInspBtn}
                    href={mediaAssetContentUrl(asset, 'original', true)}
                    download={asset.name}
                  >
                    {t('mediaLibrary.detail.downloadOriginal')}
                  </a>
                  {asset.scope === 'tenant' && (
                    <button
                      type="button"
                      className={clsx(css.lbInspBtn, css.lbInspBtnDanger)}
                      onClick={() => { setConfirmRemove(true) }}
                    >
                      {t('mediaLibrary.remove')}
                    </button>
                  )}
                </>
              )}
            </div>
          </div>
        </aside>
      </div>
    </Modal>
  )
}
