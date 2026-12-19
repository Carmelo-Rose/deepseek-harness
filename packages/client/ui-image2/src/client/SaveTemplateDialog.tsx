import { useCallback, useEffect, useState } from 'react'
import type { ChangeEvent, KeyboardEvent } from 'react'
import { Button, Input, Modal } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { ImageAttachmentRef, ImageDisplayVariant } from '@deepseek-ai/dsh-attachment'
import type { TranslateNS } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { Image2AspectRatio, Image2ModelSelection } from '@deepseek-ai/dsh-image2-mode/types'
import { IMAGE2_TEMPLATE_TITLE_MAX } from './constants.ts'
import css from './SaveTemplateDialog.module.css'

/** The run a save turns into a template: its prompt, its settings, and one of its images. */
export interface Image2SaveTemplateDraft {
  /** Prompt the reader wrote; the template applies this text verbatim. */
  readonly prompt: string
  /** Model + quality the run used, kept so the template reproduces it. */
  readonly model?: Image2ModelSelection
  /** Aspect ratio the run used. */
  readonly aspectRatio?: Image2AspectRatio
  /** One image the run produced, shown on the card. */
  readonly thumbnail?: ImageAttachmentRef
}

/**
 * Title a prompt suggests: its first non-empty line, cut to the stored maximum.
 * @param prompt - the prompt being saved.
 * @returns the suggested title, empty when the prompt is blank.
 */
export function image2SuggestedTitle(prompt: string): string {
  const line = prompt.split('\n').map(part => part.trim()).find(part => part !== '') ?? ''
  return line.slice(0, IMAGE2_TEMPLATE_TITLE_MAX)
}

/**
 * Name one prompt and keep it as an inspiration template. The prompt and the
 * settings are not editable here: what the card reproduces is the run the
 * reader is looking at, and a prompt they want to change is a prompt they can
 * change in the composer before saving it.
 * @param props - the draft to save, the image loader, and the save/close verbs.
 * @returns the dialog, or null while it is closed.
 */
export function SaveTemplateDialog({ open, draft, loadImage, onSave, onClose, t }: {
  open: boolean
  draft: Image2SaveTemplateDraft | null
  loadImage: (ref: ImageAttachmentRef, variant: ImageDisplayVariant) => Promise<string>
  /** Persist the template; rejection leaves the dialog open carrying the reason. */
  onSave: (title: string) => Promise<void>
  onClose: () => void
  t: TranslateNS<'image2'>
}) {
  const [title, setTitle] = useState('')
  const [preview, setPreview] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const prompt = draft?.prompt ?? ''

  // Every open starts from the prompt's own suggestion: the dialog is reused
  // across rows, so a title left over from the previous save would silently
  // name this one.
  useEffect(() => {
    if (!open) return
    setTitle(image2SuggestedTitle(prompt))
    setError(null)
    setSaving(false)
  }, [open, prompt])

  const thumbnail = draft?.thumbnail
  useEffect(() => {
    if (!open || thumbnail === undefined) {
      setPreview(null)
      return
    }
    let live = true
    void loadImage(thumbnail, 'display').then((url) => { if (live) setPreview(url) }, () => {
      // The card is still savable without its picture; the preview stays empty.
    })
    return () => { live = false }
  }, [open, thumbnail, loadImage])

  const trimmed = title.trim()
  const save = useCallback((): void => {
    if (trimmed === '' || saving) return
    setSaving(true)
    setError(null)
    void onSave(trimmed).then(onClose, (reason: unknown) => {
      setSaving(false)
      setError(reason instanceof Error ? reason.message : String(reason))
    })
  }, [onClose, onSave, saving, trimmed])
  const changeTitle = useCallback((event: ChangeEvent<HTMLInputElement>): void => {
    setTitle(event.target.value)
  }, [])
  const saveOnEnter = useCallback((event: KeyboardEvent<HTMLInputElement>): void => {
    if (event.key === 'Enter') save()
  }, [save])

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={t('template.save.title')}
      closeLabel={t('template.save.close')}
      className={css.dialog}
      footer={(
        <div className={css.footer}>
          <Button size="sm" variant="outline" onClick={onClose}>{t('template.save.cancel')}</Button>
          <Button size="sm" variant="primary" disabled={trimmed === '' || saving} onClick={save}>
            {saving ? t('template.save.saving') : t('template.save.confirm')}
          </Button>
        </div>
      )}
    >
      <div className={css.body}>
        {preview !== null && <img className={css.preview} src={preview} alt="" />}
        <label className={css.field}>
          <span className={css.label}>{t('template.save.name')}</span>
          <Input
            value={title}
            autoFocus
            maxLength={IMAGE2_TEMPLATE_TITLE_MAX}
            aria-label={t('template.save.name')}
            onChange={changeTitle}
            onKeyDown={saveOnEnter}
          />
        </label>
        {error !== null && <p className={css.error} role="alert">{error}</p>}
      </div>
    </Modal>
  )
}
