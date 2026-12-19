import {
  useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent, type DragEvent, type KeyboardEvent, type ReactNode,
} from 'react'
import {
  Button, IconCheckOutlineMedium, IconImageOutlineRegular, IconPlusOutlineRegular,
  Input, Modal, Tooltip,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { ImageAttachmentRef, ImageDisplayVariant } from '@deepseek-ai/dsh-attachment'
import type { ComposerImageAttachment } from '@deepseek-ai/dsh-client-ui-conversation/client'
import { IMAGE2_SUBJECT_NAME_MAX } from './constants.ts'
import type { Image2Key } from './locales.ts'
import css from './SubjectPanel.module.css'

const ACCEPTED_IMAGE_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif'])

type HistoryThumbState =
  | { readonly status: 'loaded'; readonly url: string }
  | { readonly status: 'failed' }

/** One picture offered by this Session's history, newest first. */
export interface Image2HistoryPick {
  readonly ref: ImageAttachmentRef
  /** Prompt of the run that produced it; the unnamed-subject fallback. */
  readonly prompt: string
}

/** What the user picked as the subject's picture. */
export type Image2SubjectPick =
  | { readonly kind: 'upload'; readonly file: File }
  | { readonly kind: 'reference'; readonly attachment: ComposerImageAttachment }
  | { readonly kind: 'history'; readonly item: Image2HistoryPick }

/** Props of the subject creation panel. */
export interface SubjectPanelProps {
  readonly open: boolean
  /** Draft images currently on the composer rail. */
  readonly references: readonly ComposerImageAttachment[]
  /** This Session's most recent successful generations. */
  readonly history: readonly Image2HistoryPick[]
  /** Session-authorized loader for a durable image version. */
  readonly loadImage: (ref: ImageAttachmentRef, variant: ImageDisplayVariant) => Promise<string>
  readonly onCreate: (name: string, pick: Image2SubjectPick) => void
  readonly onClose: () => void
  readonly t: (key: Image2Key, params?: Record<string, unknown>) => string
}

/** Stable key of one selectable tile. */
function pickKey(pick: Image2SubjectPick): string {
  if (pick.kind === 'upload') return `upload:${pick.file.name}:${String(pick.file.size)}`
  if (pick.kind === 'reference') return `reference:${String(pick.attachment.id)}`
  return `history:${String(pick.item.ref.attachmentId)}`
}

/**
 * Create one Session subject from an upload, a reference image already on the
 * rail, or an image this Session generated. The name is optional: a blank one
 * falls back to the file name, then the source prompt, then a numbered name.
 * @param props - the three picture sources, the create/close verbs, and the copy.
 * @returns the modal body while open.
 */
export function SubjectPanel({
  open, references, history, loadImage, onCreate, onClose, t,
}: SubjectPanelProps): ReactNode {
  const [name, setName] = useState('')
  const [pick, setPick] = useState<Image2SubjectPick | null>(null)
  const [uploaded, setUploaded] = useState<{ readonly file: File; readonly url: string } | null>(null)
  const [dragging, setDragging] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [historyState, setHistoryState] = useState<ReadonlyMap<string, HistoryThumbState>>(new Map())
  const fileInput = useRef<HTMLInputElement>(null)

  // The panel's own upload preview is panel-scoped: the created subject gets a
  // fresh draft image with its own URL, so this one dies with the panel.
  useEffect(() => {
    if (uploaded === null) return
    const { url } = uploaded
    return () => { URL.revokeObjectURL(url) }
  }, [uploaded])

  useEffect(() => {
    if (open) return
    setName('')
    setPick(null)
    setUploaded(null)
    setDragging(false)
    setError(null)
    setHistoryState(new Map())
  }, [open])

  useEffect(() => {
    if (!open || history.length === 0) return
    let live = true
    for (const item of history) {
      const id = String(item.ref.attachmentId)
      void loadImage(item.ref, 'display').then((url) => {
        if (live) setHistoryState(prev => new Map(prev).set(id, { status: 'loaded', url }))
      }, () => {
        // A thumbnail that will not load only costs that single tile its
        // picture; the row still names its prompt and stays pickable.
        if (live) setHistoryState(prev => new Map(prev).set(id, { status: 'failed' }))
      })
    }
    return () => { live = false }
  }, [open, history, loadImage])

  const selectedKey = useMemo(() => pick === null ? null : pickKey(pick), [pick])

  const adoptFile = (file: File | undefined): void => {
    if (file === undefined || !ACCEPTED_IMAGE_TYPES.has(file.type)) return
    setUploaded({ file, url: URL.createObjectURL(file) })
    setPick({ kind: 'upload', file })
    setError(null)
  }

  const onDragOver = (event: DragEvent<HTMLElement>): void => {
    event.preventDefault()
    setDragging(true)
  }

  const onDragLeave = (event: DragEvent<HTMLElement>): void => {
    if (event.currentTarget.contains(event.relatedTarget as Node | null)) return
    setDragging(false)
  }

  const onDrop = (event: DragEvent<HTMLElement>): void => {
    event.preventDefault()
    setDragging(false)
    adoptFile(event.dataTransfer.files[0])
  }

  const confirm = useCallback((): void => {
    if (pick === null) {
      setError(t('subject.panel.pickRequired'))
      return
    }
    onCreate(name, pick)
    onClose()
  }, [name, onCreate, onClose, pick, t])
  const openFilePicker = useCallback((): void => { fileInput.current?.click() }, [])
  const changeName = useCallback((event: ChangeEvent<HTMLInputElement>): void => {
    setName(event.target.value)
  }, [])
  const nameKeyDown = useCallback((event: KeyboardEvent<HTMLInputElement>): void => {
    if (event.key !== 'Enter' || event.nativeEvent.isComposing) return
    event.preventDefault()
    confirm()
  }, [confirm])

  const renderTile = (
    key: string,
    thumb: HistoryThumbState | undefined,
    label: string,
    next: Image2SubjectPick,
  ): ReactNode => {
    const selected = selectedKey === key
    let tileContent
    if (thumb === undefined) {
      tileContent = <span className={css.tileSkeleton} aria-hidden="true" />
    } else if (thumb.status === 'failed') {
      tileContent = (
        <span className={css.tileFallback} aria-hidden="true">
          <IconImageOutlineRegular size={18} />
        </span>
      )
    } else {
      tileContent = <img src={thumb.url} alt="" className={css.tileImage} />
    }
    return (
      <button
        key={key}
        type="button"
        className={css.tile}
        data-selected={selected || undefined}
        aria-pressed={selected}
        aria-label={label}
        onClick={() => {
          setPick(next)
          setError(null)
        }}
      >
        {tileContent}
        {selected && (
          <span className={css.checkBadge} aria-hidden="true">
            <IconCheckOutlineMedium size={11} />
          </span>
        )}
      </button>
    )
  }

  const hasExistingImages = references.length > 0 || history.length > 0
  const uploadPick: Image2SubjectPick | null = uploaded === null ? null : { kind: 'upload', file: uploaded.file }
  const uploadSelected = uploadPick !== null && selectedKey === pickKey(uploadPick)
  let uploadControl
  if (uploaded === null) {
    uploadControl = (
      <button
        type="button"
        className={hasExistingImages ? `${css.dropzone} ${css.dropzoneCompact}` : css.dropzone}
        data-dragging={dragging || undefined}
        aria-label={t('subject.panel.upload')}
        onClick={openFilePicker}
        onDragOver={onDragOver}
        onDragLeave={onDragLeave}
        onDrop={onDrop}
      >
        {hasExistingImages ? (
          <span className={css.dropzonePrimary}>
            <IconPlusOutlineRegular size={16} />
            <span>{t('subject.panel.uploadHint')}</span>
          </span>
        ) : (
          <>
            <IconImageOutlineRegular size={22} />
            <span className={css.dropzonePrimary}>{t('subject.panel.uploadHint')}</span>
            <span className={css.dropzoneFormats}>{t('subject.panel.uploadFormats')}</span>
          </>
        )}
      </button>
    )
  } else {
    uploadControl = (
      <div
        className={css.uploadedRow}
        onDragOver={onDragOver}
        onDragLeave={onDragLeave}
        onDrop={onDrop}
      >
        <button
          type="button"
          className={css.uploadedCard}
          data-selected={uploadSelected || undefined}
          data-dragging={dragging || undefined}
          aria-pressed={uploadSelected}
          aria-label={uploaded.file.name}
          onClick={() => {
            setPick({ kind: 'upload', file: uploaded.file })
            setError(null)
          }}
        >
          <img src={uploaded.url} alt="" className={css.uploadedThumb} />
          <Tooltip label={uploaded.file.name} onlyWhenClipped portal>
            <span className={css.uploadedName}>{uploaded.file.name}</span>
          </Tooltip>
          {uploadSelected && (
            <span className={css.uploadedCheck} aria-hidden="true">
              <IconCheckOutlineMedium size={11} />
            </span>
          )}
        </button>
        <Button
          size="sm"
          variant="outline"
          onClick={openFilePicker}
        >
          {t('subject.panel.replace')}
        </Button>
      </div>
    )
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={t('subject.panel.title')}
      closeLabel={t('subject.panel.close')}
      className={css.dialog}
      contentClassName={css.content}
      footer={(
        <div className={css.footer}>
          <Button size="sm" variant="outline" onClick={onClose}>{t('subject.panel.cancel')}</Button>
          <Button size="sm" variant="primary" disabled={pick === null} onClick={confirm}>
            {t('subject.panel.confirm')}
          </Button>
        </div>
      )}
    >
      <div className={css.body}>
        <label className={css.field}>
          <span className={css.label}>{t('subject.panel.name')}</span>
          <Input
            className={css.nameInput}
            icon={<span className={css.atPrefix} aria-hidden="true">@</span>}
            value={name}
            maxLength={IMAGE2_SUBJECT_NAME_MAX}
            aria-label={t('subject.panel.name')}
            placeholder={t('subject.panel.namePlaceholder')}
            onChange={changeName}
            onKeyDown={nameKeyDown}
          />
        </label>

        <section className={css.section}>
          <h3 className={css.sectionTitle}>{t('subject.panel.upload')}</h3>
          {uploadControl}
          <input
            ref={fileInput}
            type="file"
            accept="image/png,image/jpeg,image/webp,image/gif"
            hidden
            onChange={(event) => {
              const file = event.target.files?.[0]
              event.target.value = ''
              adoptFile(file)
            }}
          />
        </section>

        {references.length > 0 && (
          <section className={css.section}>
            <div className={css.sectionHeader}>
              <h3 className={css.sectionTitle}>{t('subject.panel.references')}</h3>
              <span className={css.count}>{references.length}</span>
            </div>
            <div className={css.grid}>
              {references.map(attachment => renderTile(
                `reference:${String(attachment.id)}`,
                { status: 'loaded', url: attachment.previewUrl },
                attachment.file.name,
                { kind: 'reference', attachment },
              ))}
            </div>
          </section>
        )}

        {history.length > 0 && (
          <section className={css.section}>
            <div className={css.sectionHeader}>
              <h3 className={css.sectionTitle}>{t('subject.panel.history')}</h3>
              <span className={css.count}>{history.length}</span>
            </div>
            <div className={css.grid}>
              {history.map(item => renderTile(
                `history:${String(item.ref.attachmentId)}`,
                historyState.get(String(item.ref.attachmentId)),
                item.prompt,
                { kind: 'history', item },
              ))}
            </div>
          </section>
        )}

        {error !== null && <p className={css.error} role="alert">{error}</p>}
      </div>
    </Modal>
  )
}
