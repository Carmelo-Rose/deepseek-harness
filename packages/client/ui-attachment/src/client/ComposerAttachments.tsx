import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { ChangeEvent } from 'react'
import type {
  ComposerAttachment, ComposerAttachmentPresentation, ComposerAttachmentsProps, ComposerImageAttachment,
} from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { ObservableSnapshot } from '@deepseek-ai/dsh-client-store'
import {
  FileTypeIcon, IconCloseFillRegular, IconPlusOutlineMedium, IconRefreshOutlineRegular, IconWarningOutlineRegular, ImageLightbox, Tooltip,
} from '@deepseek-ai/dsh-client-ui-primitives'
import { AttachmentRail } from '../AttachmentRail.tsx'
import type { AttachmentRailItem } from '../AttachmentRail.tsx'
import { DropOverlay } from '../DropOverlay.tsx'
import { FileCard, type FileCardLabels, type FileCardState } from '../FileCard.tsx'
import { attachmentRailLabels, dropOverlayLabels, fileCardLabels, lightboxLabels } from './labels.ts'
import { installDocumentDropEvents } from './drop-events.ts'
import type { FactoryComponentPropsOf, InjectFace } from '@deepseek-ai/dsh-client-ui-slots'
import css from './ComposerAttachments.module.css'

/** Rail item retaining its browser-owned attachment for callbacks. */
interface ComposerRailItem extends AttachmentRailItem {
  attachment: ComposerAttachment
}

/** File transfer lookup and per-session attachment presentation (rail vs structured) injected by this attachment implementation. */
export interface ComposerAttachmentsInjected {
  readonly readFileDrag: (transfer: DataTransfer) => File | undefined
  hooks: {
    presentation: ObservableSnapshot<ComposerAttachmentPresentation>
    /** Focused composer tool for mode-owned attachment selection. */
    attachmentTool: ObservableSnapshot<string | null>
  }
}

/** The owner share and locale seat the attachment rail reads from its slot props. */
type ComposerAttachmentsInput = Pick<ComposerAttachmentsProps,
  | 'attachments' | 'canAcceptDrop' | 'canSubmit' | 'onAddFiles' | 'onRemoveAttachment' | 'uploads' | 'onRetryFile'
  | 'uploadFailureText' | 'dropLimits' | 't' | 'renderSlot' | 'renderSlotChain' | 'renderFactorySlot' | 'sessionId'>

/**
 * Install document intake and render the elected draft-attachment presentation.
 * @param props - drafts, upload state, attachment actions, and framework presentation seats.
 * @returns the mode presentation or default rail, with its shared drop overlay.
 */
export function ComposerAttachments({
  attachments, canAcceptDrop, canSubmit, onAddFiles, onRemoveAttachment, uploads, onRetryFile, uploadFailureText,
  dropLimits, t, readFileDrag,
  usePresentation, useAttachmentTool, renderSlot, renderSlotChain, renderFactorySlot, sessionId,
}: ComposerAttachmentsInput & InjectFace<ComposerAttachmentsInjected>) {
  const kind = usePresentation(p => p.kind)
  const composerTool = useAttachmentTool(value => value)
  const [dragActive, setDragActive] = useState(false)
  const dragDepth = useRef(0)
  useEffect(() => {
    return installDocumentDropEvents(canAcceptDrop, onAddFiles, dragDepth, setDragActive, readFileDrag)
  }, [canAcceptDrop, onAddFiles, readFileDrag])
  const owner = {
    attachments, canAcceptDrop, canSubmit, onAddFiles, onRemoveAttachment, uploads, onRetryFile, uploadFailureText, dropLimits,
    composerTool,
  }
  if (kind === 'structured') return renderSlot('conversation.input.attachments.structured', owner)
  return <>
    {dragActive && <DropOverlay disabled={!canAcceptDrop} labels={dropOverlayLabels(t, canAcceptDrop, dropLimits)} />}
    {kind === 'leading'
      ? <LeadingAttachments
        attachments={attachments} canAcceptDrop={canAcceptDrop} onAddFiles={onAddFiles}
        onRemoveAttachment={onRemoveAttachment} uploads={uploads} onRetryFile={onRetryFile}
        uploadFailureText={uploadFailureText} t={t}
      />
      : renderSlotChain('conversation.input.attachments.presentation', owner, {
        fallback: renderFactorySlot('conversation.attachments.rail', owner), fallbackOnly: sessionId === undefined,
      })}
  </>
}

/**
 * Draw the add tile and small draft thumbnails above the composer text.
 * `data-composer-leading` tells the composer to give this row its own line and hide its toolbar add control.
 * @param props - drafts, upload state, and the same intake callback the toolbar picker uses.
 * @returns the leading add tile, optional thumbnails, and a file picker.
 */
function LeadingAttachments({
  attachments, canAcceptDrop, onAddFiles, onRemoveAttachment, uploads, onRetryFile, uploadFailureText, t,
}: Pick<ComposerRailProps, 'attachments' | 'onRemoveAttachment' | 'uploads' | 'onRetryFile' | 'uploadFailureText' | 't'>
  & Pick<ComposerAttachmentsInput, 'canAcceptDrop' | 'onAddFiles'>) {
  const picker = useRef<HTMLInputElement>(null)
  const onPick = (event: ChangeEvent<HTMLInputElement>): void => {
    const files = event.target.files === null ? [] : [...event.target.files]
    event.target.value = ''
    if (files.length > 0) onAddFiles(files)
  }
  return (
    <div className={css.leading} data-composer-leading="">
      <Tooltip label={t('input.uploadAttachment')} side="top" delayMs={500} portal>
        <button
          type="button"
          className={css.leadingAdd}
          aria-label={t('input.uploadAttachment')}
          disabled={!canAcceptDrop}
          onClick={() => { picker.current?.click() }}
        >
          <IconPlusOutlineMedium size={20} />
        </button>
      </Tooltip>
      <input ref={picker} type="file" multiple hidden disabled={!canAcceptDrop} onChange={onPick} />
      <ComposerAttachmentRail
        attachments={attachments}
        onRemoveAttachment={onRemoveAttachment}
        uploads={uploads}
        onRetryFile={onRetryFile}
        uploadFailureText={uploadFailureText}
        compact
        t={t}
      />
    </div>
  )
}

type ComposerRailProps = Pick<FactoryComponentPropsOf<'conversation.attachments.rail'>,
  'attachments' | 'onRemoveAttachment' | 'uploads' | 'onRetryFile' | 'uploadFailureText' | 't'> & {
  /** Square file tiles for the row above the draft. The default rail keeps wide file cards. */
    compact?: boolean
  }

/**
 * Render a reusable attachment rail without installing document-level intake.
 * @param props - ordered drafts, upload state, localized labels, and attachment actions.
 * @returns file cards, image thumbnails, and an optional original preview.
 */
export function ComposerAttachmentRail({
  attachments, onRemoveAttachment, uploads, onRetryFile, uploadFailureText, t, compact = false,
}: ComposerRailProps) {
  const [preview, setPreview] = useState<ComposerImageAttachment | null>(null)
  const closePreview = useCallback(() => { setPreview(null) }, [])
  useEffect(() => {
    if (preview !== null && !attachments.some(attachment => attachment.id === preview.id)) setPreview(null)
  }, [attachments, preview])
  const railItems = useMemo<ComposerRailItem[]>(() => attachments.map(attachment => ({ id: attachment.id, attachment })), [attachments])
  return (
    <>
      {railItems.length > 0 && (
        <div className={css.rail}>
          <AttachmentRail
            items={railItems}
            labels={attachmentRailLabels(t)}
            room={compact}
            renderItem={(item) => {
              const attachment = item.attachment
              if (attachment.kind === 'file') {
                const upload = uploads[attachment.id]
                const state = upload === undefined && attachment.uploadPolicy === 'manual'
                  ? 'ready'
                  : upload === undefined || upload.status === 'uploading'
                    ? 'uploading'
                    : upload.status === 'ready' ? 'ready' : 'error'
                if (compact) {
                  return (
                    <LeadingFileTile
                      file={attachment.file}
                      state={state}
                      {...upload?.status === 'uploading' && upload.total !== undefined && upload.total > 0
                        ? { progress: upload.loaded / upload.total }
                        : {}}
                      labels={fileCardLabels(t, attachment.file.name)}
                      onRemove={() => { onRemoveAttachment(attachment.id) }}
                      onRetry={() => { onRetryFile(attachment.id) }}
                    />
                  )
                }
                return (
                  <FileCard
                    name={attachment.file.name || t('file.label')}
                    bytes={attachment.file.size}
                    state={state}
                    {...upload?.status === 'uploading' && upload.total !== undefined && upload.total > 0
                      ? { progress: upload.loaded / upload.total }
                      : {}}
                    labels={fileCardLabels(t, attachment.file.name)}
                    onRemove={() => { onRemoveAttachment(attachment.id) }}
                    onRetry={() => { onRetryFile(attachment.id) }}
                  />
                )
              }
              // An uploading image shows its progress; a failed upload turns the thumbnail into its retry
              // control, except one the Host refused, which explains why and leaves removal as the way out.
              // The refusal is the only explanation of its warning, so a tap or click also pins it.
              const upload = uploads[attachment.id]
              const name = attachment.file.name || t('image.pending')
              const refusal = upload?.status === 'error' && upload.reason !== undefined
                ? uploadFailureText(upload.reason)
                : undefined
              return (
                <div className={css.imageItem}>
                  {refusal !== undefined
                    ? (
                      <Tooltip label={refusal} side="top" delayMs={300} portal openOnClick>
                        <button
                          type="button"
                          className={`${css.thumbnail} ${css.thumbnailFailed} ${css.thumbnailRefused}`}
                          aria-label={refusal}
                        >
                          <img src={attachment.previewUrl} alt="" />
                          <span className={css.failureGlyph} aria-hidden><IconWarningOutlineRegular size={16} /></span>
                        </button>
                      </Tooltip>
                    )
                    : upload?.status === 'error'
                      ? (
                        <Tooltip label={t('file.uploadFailed')} side="top" delayMs={300} portal>
                          <button
                            type="button"
                            className={`${css.thumbnail} ${css.thumbnailFailed}`}
                            aria-label={t('file.retry', { name })}
                            onClick={() => { onRetryFile(attachment.id) }}
                          >
                            <img src={attachment.previewUrl} alt="" />
                            <span className={css.failureGlyph} aria-hidden><IconRefreshOutlineRegular size={16} /></span>
                          </button>
                        </Tooltip>
                      )
                      : (
                        <button
                          type="button"
                          className={css.thumbnail}
                          title={t('image.openOriginal')}
                          aria-busy={upload?.status === 'uploading'}
                          onClick={() => { setPreview(attachment) }}
                        >
                          <img src={attachment.previewUrl} alt={name} />
                        </button>
                      )}
                  {upload?.status === 'uploading' && (
                    <span className={css.progressTrack} aria-hidden>
                      <span
                        className={css.progressBar}
                        style={upload.total === undefined || upload.total <= 0
                          ? undefined
                          : { width: `${String(Math.min(1, upload.loaded / upload.total) * 100)}%` }}
                      />
                    </span>
                  )}
                  <button
                    type="button"
                    className={compact ? `${css.remove} ${css.removeCorner}` : css.remove}
                    aria-label={t('image.remove', { name })}
                    onClick={() => { onRemoveAttachment(attachment.id) }}
                  >
                    <IconCloseFillRegular size={12} />
                  </button>
                </div>
              )
            }}
          />
        </div>
      )}
      {preview !== null && (
        <ImageLightbox
          src={preview.previewUrl}
          alt={preview.file.name || t('image.original')}
          labels={lightboxLabels(t)}
          onClose={closePreview}
        />
      )}
    </>
  )
}

/**
 * One square file tile for the row above the draft. A video shows its first frame.
 * @param props - the file, its upload state, and the same labels as a file card.
 * @returns the tile, its remove control, and retry when the upload failed.
 */
function LeadingFileTile({
  file, state, progress, labels, onRemove, onRetry,
}: {
  file: File
  state: FileCardState
  progress?: number
  labels: FileCardLabels
  onRemove: () => void
  onRetry: () => void
}) {
  const name = file.name || labels.label
  const preview = useVideoFrame(file)
  return (
    <div className={css.leadingFrame} title={name} aria-label={name}>
      <div className={state === 'error' ? `${css.leadingTile} ${css.thumbnailFailed}` : css.leadingTile}>
        {preview !== undefined
          ? (
            <video
              className={css.leadingPreview}
              src={preview}
              muted
              playsInline
              preload="auto"
              onLoadedData={(event) => {
                const node = event.currentTarget
                if (node.currentTime === 0 && node.duration > 0) node.currentTime = Math.min(0.1, node.duration)
              }}
            />
          )
          : <span aria-hidden><FileTypeIcon path={name} size={22} /></span>}
        {state === 'error' && (
          <button type="button" className={css.leadingRetry} aria-label={labels.retry} onClick={onRetry}>
            <IconRefreshOutlineRegular size={16} />
          </button>
        )}
        {state === 'uploading' && (
          <span className={css.progressTrack} aria-hidden>
            <span
              className={css.progressBar}
              style={progress === undefined ? undefined : { width: `${String(Math.min(1, Math.max(0, progress)) * 100)}%` }}
            />
          </span>
        )}
      </div>
      <button type="button" className={`${css.remove} ${css.removeCorner}`} aria-label={labels.remove} onClick={onRemove}>
        <IconCloseFillRegular size={12} />
      </button>
    </div>
  )
}

/** Browser preview of one local video, released when the file changes. */
function useVideoFrame(file: File): string | undefined {
  const video = /\.(mp4|webm|mov)$/iu.test(file.name)
  const [url, setUrl] = useState<string | undefined>(undefined)
  useEffect(() => {
    if (!video || typeof URL.createObjectURL !== 'function') return
    let next: string
    try {
      next = URL.createObjectURL(file)
    } catch (error) {
      // A host that refuses an object URL still shows the file glyph.
      if (error instanceof Error) return
      return
    }
    setUrl(next)
    return () => { URL.revokeObjectURL(next) }
  }, [file, video])
  return video ? url : undefined
}
