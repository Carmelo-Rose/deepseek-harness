import { useEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { Button, Modal } from '@deepseek-ai/dsh-client-ui-primitives'
import type { ImageAttachmentRef, ImageDisplayVariant } from '@deepseek-ai/dsh-attachment'
import type { ComposerImageAttachment } from '@deepseek-ai/dsh-client-ui-conversation/client'
import { IMAGE2_SUBJECT_NAME_MAX } from './constants.ts'
import type { Image2Key } from './locales.ts'
import css from './SubjectPanel.module.css'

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
  const [uploadUrl, setUploadUrl] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [historyUrls, setHistoryUrls] = useState<ReadonlyMap<string, string>>(new Map())
  const fileInput = useRef<HTMLInputElement>(null)

  // The panel's own upload preview is panel-scoped: the created subject gets a
  // fresh draft image with its own URL, so this one dies with the panel.
  useEffect(() => {
    if (uploadUrl === null) return
    return () => { URL.revokeObjectURL(uploadUrl) }
  }, [uploadUrl])

  useEffect(() => {
    if (!open) {
      setName('')
      setPick(null)
      setUploadUrl(null)
      setError(null)
    }
  }, [open])

  useEffect(() => {
    if (!open) return
    let live = true
    void Promise.all(history.map(async item => [
      String(item.ref.attachmentId),
      await loadImage(item.ref, 'display'),
    ] as const)).then((entries) => {
      if (live) setHistoryUrls(new Map(entries))
    }, () => {
      // A thumbnail that will not load only costs the tile its picture; the
      // row still names its prompt and stays pickable.
    })
    return () => { live = false }
  }, [open, history, loadImage])

  const selectedKey = useMemo(() => pick === null ? null : pickKey(pick), [pick])

  const confirm = (): void => {
    if (pick === null) {
      setError(t('subject.panel.pickRequired'))
      return
    }
    onCreate(name, pick)
    onClose()
  }

  const tile = (
    key: string,
    url: string | undefined,
    label: string,
    next: Image2SubjectPick,
  ): ReactNode => (
    <button
      key={key}
      type="button"
      className={css.tile}
      data-selected={selectedKey === key || undefined}
      aria-pressed={selectedKey === key}
      aria-label={label}
      title={label}
      onClick={() => {
        setPick(next)
        setError(null)
      }}
    >
      {url === undefined ? <span className={css.tilePlaceholder} /> : <img src={url} alt="" className={css.tileImage} />}
    </button>
  )

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={t('subject.panel.title')}
      closeLabel={t('subject.panel.close')}
      contentClassName={css.panel}
    >
      <label className={css.nameRow}>
        <span className={css.nameLabel}>{t('subject.panel.name')}</span>
        <input
          className={css.nameInput}
          type="text"
          value={name}
          maxLength={IMAGE2_SUBJECT_NAME_MAX}
          placeholder={t('subject.panel.namePlaceholder')}
          onChange={(event) => { setName(event.target.value) }}
        />
      </label>

      <section className={css.section}>
        <h3 className={css.sectionTitle}>{t('subject.panel.upload')}</h3>
        <div className={css.grid}>
          {uploadUrl !== null && pick?.kind === 'upload'
            ? tile(pickKey(pick), uploadUrl, pick.file.name, pick)
            : null}
          <button
            type="button"
            className={css.uploadTile}
            onClick={() => { fileInput.current?.click() }}
          >
            +
          </button>
        </div>
        <input
          ref={fileInput}
          type="file"
          accept="image/png,image/jpeg,image/webp,image/gif"
          hidden
          onChange={(event) => {
            const file = event.target.files?.[0]
            event.target.value = ''
            if (file === undefined) return
            setUploadUrl(URL.createObjectURL(file))
            setPick({ kind: 'upload', file })
            setError(null)
          }}
        />
      </section>

      <section className={css.section}>
        <h3 className={css.sectionTitle}>{t('subject.panel.references')}</h3>
        {references.length === 0
          ? <p className={css.empty}>{t('subject.panel.empty')}</p>
          : (
            <div className={css.grid}>
              {references.map(attachment => tile(
                `reference:${String(attachment.id)}`,
                attachment.previewUrl,
                attachment.file.name,
                { kind: 'reference', attachment },
              ))}
            </div>
          )}
      </section>

      <section className={css.section}>
        <h3 className={css.sectionTitle}>{t('subject.panel.history')}</h3>
        {history.length === 0
          ? <p className={css.empty}>{t('subject.panel.empty')}</p>
          : (
            <div className={css.grid}>
              {history.map(item => tile(
                `history:${String(item.ref.attachmentId)}`,
                historyUrls.get(String(item.ref.attachmentId)),
                item.prompt,
                { kind: 'history', item },
              ))}
            </div>
          )}
      </section>

      {error !== null && <p className={css.error} role="alert">{error}</p>}
      <div className={css.actions}>
        <Button size="sm" variant="outline" onClick={confirm}>{t('subject.panel.confirm')}</Button>
      </div>
    </Modal>
  )
}
