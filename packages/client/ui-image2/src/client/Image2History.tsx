import { useCallback, useEffect, useMemo, useState, type ChangeEvent } from 'react'
import {
  Button, IconCheckOutlineRegular, IconCopyOutlineRegular, IconDownloadOutlineRegular,
  IconImageOutlineRegular, IconRefreshOutlineRegular, IconSearchOutlineRegular,
  IconTrashOutlineRegular, IconWarningOutlineRegular,
  Input, Modal, useNearViewport, writeClipboard,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
import { downloadImage, extensionOf } from './download-image.ts'
import { Image2Lightbox } from './Image2Lightbox.tsx'
import type { ImageAttachmentRef, ImageDisplayVariant } from '@deepseek-ai/dsh-attachment'
import type { TranslateNS } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { Image2HistoryItem, Image2JobId } from '@deepseek-ai/dsh-image2-mode/types'
import { isImage2LogoOperation } from '@deepseek-ai/dsh-image2-mode/types'
import {
  filterImage2History, groupImage2History, IMAGE2_HISTORY_PAGE, image2HistoryImages,
} from './history-view.ts'
import { image2ModelLabel } from './models.ts'
import { Image2DeleteConfirmation } from './Image2DeleteConfirmation.tsx'
import { SaveTemplateDialog, type Image2SaveTemplateDraft } from './SaveTemplateDialog.tsx'
import { StarGlyph } from './StarGlyph.tsx'
import { ReferenceModelResults } from './ReferenceModelResults.tsx'
import css from './Image2History.module.css'

/** Host verbs the history dialog drives. */
export interface Image2HistoryVerbs {
  /** Read the workspace history, newest first. */
  listHistory: () => Promise<readonly Image2HistoryItem[]>
  /** Set or clear one row's favorite flag. */
  setFavorite: (jobId: Image2JobId, favorite: boolean) => Promise<void>
  /** Delete one row. */
  deleteJob: (jobId: Image2JobId) => Promise<void>
  /** Put images back on the composer rail as references. */
  attachImages: (refs: readonly ImageAttachmentRef[]) => Promise<void>
  /** Load a stored image version through the current Session's read scope. */
  loadImage: (ref: ImageAttachmentRef, variant: ImageDisplayVariant) => Promise<string>
  /** Keep one row's prompt as an inspiration template. */
  saveTemplate: (input: Image2SaveTemplateDraft & { title: string }) => Promise<void>
}

/** Local `HH:MM` of one timestamp; the day itself is the group heading. */
function clockTime(at: number): string {
  const date = new Date(at)
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`
}

/** One stored image of a history row: the picture, and its download action. */
function HistoryThumb({ image, label, loadImage, images, index, onOpenImage, t }: {
  image: ImageAttachmentRef
  label: string
  loadImage: Image2HistoryVerbs['loadImage']
  images: readonly ImageAttachmentRef[]
  index: number
  onOpenImage: (images: readonly ImageAttachmentRef[], index: number) => void
  t: TranslateNS<'image2'>
}) {
  const [src, setSrc] = useState<string | null>(null)
  const [failed, setFailed] = useState(false)
  const { attach, reached } = useNearViewport('200px')

  const load = useCallback(() => {
    let live = true
    setFailed(false)
    void loadImage(image, 'display').then((url) => {
      if (live) {
        setSrc(url)
        setFailed(false)
      }
    }, () => {
      if (live) {
        setFailed(true)
      }
    })
    return () => { live = false }
  }, [image, loadImage])
  const open = useCallback(() => { onOpenImage(images, index) }, [onOpenImage, images, index])

  useEffect(() => {
    if (!reached) return
    return load()
  }, [reached, load])

  const download = (): void => {
    void loadImage(image, 'original').then((url) => {
      void downloadImage(url, image.name ?? `${t('gallery.image')}.${extensionOf(image.mediaType)}`, image.mediaType)
    }, () => {
      // Same as above: a failed read leaves the thumbnail as it is.
    })
  }

  return (
    <div ref={attach} className={css.thumb} data-image2-history-thumb>
      <button
        type="button"
        className={css.thumbOpen}
        disabled={src === null && !failed}
        aria-label={t('gallery.openNamed', { name: label })}
        onClick={src !== null ? open : load}
      >
        {src !== null && (
          <img className={css.thumbImage} src={src} alt={label} decoding="async" draggable={false} />
        )}
        {src === null && !failed && (
          <span className={css.thumbSkeleton} aria-hidden />
        )}
        {failed && (
          <span className={css.thumbFailed} title={t('gallery.loadFailed')}>
            <IconWarningOutlineRegular size={18} />
          </span>
        )}
      </button>
      {src !== null && (
        <span className={css.thumbChrome}>
          <button
            type="button"
            className={css.thumbAction}
            title={t('gallery.download')}
            aria-label={t('gallery.downloadNamed', { name: label })}
            onClick={download}
          >
            <IconDownloadOutlineRegular size={12} />
          </button>
        </span>
      )}
    </div>
  )
}

/** One history row: its pictures, what it ran with, and what can be done with it again. */
function HistoryRow({ item, verbs, onRestore, onSaveTemplate, onOpenImage, onChanged, t }: {
  item: Image2HistoryItem
  verbs: Image2HistoryVerbs
  onRestore: (item: Image2HistoryItem) => void
  onSaveTemplate: (item: Image2HistoryItem) => void
  onOpenImage: (images: readonly ImageAttachmentRef[], index: number) => void
  onChanged: () => void
  t: TranslateNS<'image2'>
}) {
  const [confirmingDelete, setConfirmingDelete] = useState(false)
  const [copied, setCopied] = useState(false)
  const images = image2HistoryImages(item)
  const logoOperation = isImage2LogoOperation(item.snapshot.model) ? item.snapshot.model : undefined
  const displayPrompt = logoOperation === undefined ? item.prompt : t(`logoTemplate.operation.${logoOperation}`)
  const lineEnd = displayPrompt.indexOf('\n')
  const title = lineEnd < 0 ? displayPrompt : displayPrompt.slice(0, lineEnd)

  const copyPrompt = useCallback(() => {
    void writeClipboard(displayPrompt).then((ok) => {
      if (ok) {
        setCopied(true)
        setTimeout(() => { setCopied(false) }, 2000)
      }
    })
  }, [displayPrompt])
  const confirmDelete = useCallback(() => { void verbs.deleteJob(item.jobId).then(onChanged) }, [verbs, item.jobId, onChanged])
  const cancelDelete = useCallback(() => { setConfirmingDelete(false) }, [])
  const useAsReference = useCallback((refs: readonly ImageAttachmentRef[]) => {
    void verbs.attachImages(refs)
  }, [verbs])
  const restore = useCallback(() => { onRestore(item) }, [onRestore, item])
  const saveTemplate = useCallback(() => { onSaveTemplate(item) }, [onSaveTemplate, item])

  return (
    <li className={css.row} data-image2-history-row={item.jobId}>
      <div className={css.rowHeader}>
        <div className={css.metaPill}>
          <p className={css.meta}>
            {logoOperation !== undefined
              ? t('logoTemplate.history', { time: clockTime(item.createdAt), operation: displayPrompt, count: images.length })
              : t('history.meta', {
                time: clockTime(item.createdAt),
                model: image2ModelLabel(item.model, t),
                ratio: item.aspectRatio,
                count: images.length,
              })}
          </p>
        </div>
        <div className={css.quickActions}>
          <button
            type="button"
            className={css.iconAction}
            data-favorite={item.favorite || undefined}
            aria-pressed={item.favorite}
            title={item.favorite ? t('history.unfavorite') : t('history.favorite')}
            aria-label={item.favorite ? t('history.unfavorite') : t('history.favorite')}
            onClick={() => { void verbs.setFavorite(item.jobId, !item.favorite).then(onChanged) }}
          >
            <StarGlyph filled={item.favorite} />
          </button>
          {confirmingDelete ? (
            <Image2DeleteConfirmation
              className={css.confirm}
              textClassName={css.confirmText}
              text={t('history.deleteConfirm')}
              groupLabel={t('history.deleteConfirm')}
              marker="history"
              confirmLabel={t('history.deleteYes')}
              cancelLabel={t('history.deleteNo')}
              onConfirm={confirmDelete}
              onCancel={cancelDelete}
            />
          ) : (
            <button
              type="button"
              className={css.iconAction}
              title={t('history.delete')}
              aria-label={t('history.delete')}
              data-image2-history-delete="ask"
              onClick={() => { setConfirmingDelete(true) }}
            >
              <IconTrashOutlineRegular size={14} />
            </button>
          )}
        </div>
      </div>

      {images.length > 0 && (
        <div className={css.thumbs}>
          {images.map((image, index) => (
            <HistoryThumb
              key={image.attachmentId + String(index)}
              image={image}
              label={title}
              loadImage={verbs.loadImage}
              images={images}
              index={index}
              onOpenImage={onOpenImage}
              t={t}
            />
          ))}
        </div>
      )}
      {item.snapshot.referenceModels !== undefined && (
        <ReferenceModelResults
          models={item.snapshot.referenceModels}
          loadImage={verbs.loadImage}
          onUseAsReference={useAsReference}
          t={t}
        />
      )}
      {logoOperation !== undefined && item.snapshot.slots.filter(slot => slot.status === 'failed').map(slot => (
        <p key={slot.index} className={css.error}>
          {t('failure.slot', { index: slot.index + 1 })} {slot.error ?? t('row.failed')}
        </p>
      ))}

      <div className={css.promptContainer}>
        <p className={css.prompt} title={displayPrompt}>{displayPrompt}</p>
        <button
          type="button"
          className={css.copyPrompt}
          data-copied={copied || undefined}
          title={copied ? t('batch.copied') : t('batch.copy')}
          aria-label={copied ? t('batch.copied') : t('batch.copy')}
          onClick={copyPrompt}
        >
          {copied ? <IconCheckOutlineRegular size={12} /> : <IconCopyOutlineRegular size={12} />}
          <span className={css.copyPromptText}>{copied ? t('batch.copied') : t('batch.copy')}</span>
        </button>
      </div>

      <div className={css.rowActions}>
        <Button
          size="sm"
          variant="outline"
          icon={<IconRefreshOutlineRegular />}
          onClick={restore}
        >
          {t('history.reuse')}
        </Button>
        {images.length > 0 && logoOperation === undefined && (
          <Button size="sm" variant="ghost" onClick={saveTemplate}>
            {t('template.save.action')}
          </Button>
        )}
      </div>
    </li>
  )
}

/**
 * The generation history: every run this workspace made, with the pictures it
 * produced, what it ran with, and the ways to run it again. Rows are searched
 * by the prompt the reader wrote, filtered to favorites, grouped by the day
 * they ran on, and paged, so a long history stays readable and cheap to render.
 * @param props - open state, the Host verbs, and the reuse handler.
 * @returns the dialog; the Modal renders nothing while closed.
 */
export function Image2HistoryDialog({ open, onClose, onRestore, onCreateFirst, verbs, t }: {
  open: boolean
  onClose: () => void
  /** Put one row's settings and prompt back into the composer. */
  onRestore: (item: Image2HistoryItem) => void
  /**
   * Empty-state CTA: close the dialog and return the keyboard to the composer
   * so the reader can describe their first image.
   */
  onCreateFirst?: () => void
  verbs: Image2HistoryVerbs
  t: TranslateNS<'image2'>
}) {
  const [items, setItems] = useState<readonly Image2HistoryItem[]>([])
  const [error, setError] = useState<string | null>(null)
  const [query, setQuery] = useState('')
  const [favoritesOnly, setFavoritesOnly] = useState(false)
  const [visible, setVisible] = useState(IMAGE2_HISTORY_PAGE)
  const [viewing, setViewing] = useState<{
    images: readonly ImageAttachmentRef[]
    index: number
  } | null>(null)
  const [lightboxSrc, setLightboxSrc] = useState<string | null>(null)
  const [saving, setSaving] = useState<Image2HistoryItem | null>(null)
  const { listHistory } = verbs

  const refresh = useCallback(() => {
    void listHistory().then((next) => {
      setItems(next)
      setError(null)
    }, (reason: unknown) => {
      setError(reason instanceof Error ? reason.message : String(reason))
    })
  }, [listHistory])

  // Every open re-reads: another Session's run lands in this same workspace
  // history, and a dialog showing what was there an hour ago is worse than one
  // that waits a moment.
  useEffect(() => {
    if (!open) return
    refresh()
    setVisible(IMAGE2_HISTORY_PAGE)
  }, [open, refresh])

  const target = viewing === null ? undefined : viewing.images[viewing.index]
  useEffect(() => {
    if (target === undefined || viewing === null) {
      setLightboxSrc(null)
      return
    }
    let live = true
    void verbs.loadImage(target, 'original').then((url) => { if (live) setLightboxSrc(url) }, () => {
      if (live) setViewing(null)
    })
    return () => { live = false }
  }, [target, viewing, verbs])

  const matched = useMemo(
    () => filterImage2History(items, { query, favoritesOnly }),
    [items, query, favoritesOnly],
  )
  const page = useMemo(() => matched.slice(0, visible), [matched, visible])
  const groups = useMemo(() => groupImage2History(page, Date.now()), [page])
  const remaining = matched.length - page.length

  const savingImages = saving === null ? [] : image2HistoryImages(saving)
  let savingDraft: Image2SaveTemplateDraft | null
  if (saving === null) savingDraft = null
  else {
    savingDraft = {
      prompt: saving.prompt,
      model: saving.model,
      aspectRatio: saving.aspectRatio,
      // The save action is offered only on a row that produced pictures, so
      // the first one is the card's.
      /* v8 ignore next -- a row with no image offers no save action */
      ...savingImages[0] === undefined ? {} : { thumbnail: savingImages[0] },
    }
  }
  const handleClose = useCallback(() => { if (viewing === null) onClose() }, [viewing, onClose])
  const handleSearch = useCallback((event: ChangeEvent<HTMLInputElement>) => {
    setQuery(event.target.value)
    setVisible(IMAGE2_HISTORY_PAGE)
  }, [])
  const createFirst = useCallback(() => { (onCreateFirst ?? onClose)() }, [onCreateFirst, onClose])
  const handleSaveTemplate = useCallback((row: Image2HistoryItem) => { setSaving(row) }, [])
  const handleOpenImage = useCallback((images: readonly ImageAttachmentRef[], index: number) => {
    setViewing({ images, index })
  }, [])
  const showMore = useCallback(() => { setVisible(current => current + IMAGE2_HISTORY_PAGE) }, [])
  const handleCursor = useCallback((next: number) => {
    if (viewing !== null) setViewing({ images: viewing.images, index: next })
  }, [viewing])
  const closeLightbox = useCallback(() => { setViewing(null) }, [])
  const saveSavingTemplate = useCallback(async (title: string) => {
    /* v8 ignore next -- the dialog is open only while a row is being saved */
    if (savingDraft === null) return
    await verbs.saveTemplate({ ...savingDraft, title })
  }, [savingDraft, verbs])
  const closeSave = useCallback(() => { setSaving(null) }, [])

  return (
    <>
      <Modal
        open={open}
        // While a picture is open on top, Escape and the backdrop belong to the
        // lightbox: closing the whole history under it would be a surprise.
        onClose={handleClose}
        title={t('history.title')}
        closeLabel={t('history.close')}
        className={css.dialog}
        contentClassName={css.content}
      >
        {items.length > 0 && (
          <div className={css.toolbar}>
            <Input
              className={css.search}
              value={query}
              icon={<IconSearchOutlineRegular size={14} />}
              placeholder={t('history.search')}
              aria-label={t('history.search')}
              onChange={handleSearch}
            />
            <button
              type="button"
              className={css.filter}
              data-active={favoritesOnly || undefined}
              aria-pressed={favoritesOnly}
              onClick={() => {
                setFavoritesOnly(current => !current)
                setVisible(IMAGE2_HISTORY_PAGE)
              }}
            >
              <StarGlyph filled={favoritesOnly} />
              {t('history.favoritesOnly')}
            </button>
            <span className={css.count}>{t('history.total', { count: matched.length })}</span>
          </div>
        )}
        {error !== null && <p className={css.error} role="alert">{error}</p>}
        {error === null && matched.length === 0 && items.length === 0 && (
          <div className={css.emptyState} data-image2-history-empty>
            <span className={css.emptyIcon} aria-hidden>
              <IconImageOutlineRegular size={28} />
            </span>
            <strong className={css.emptyTitle}>{t('history.empty')}</strong>
            <p className={css.emptyHint}>{t('history.empty.hint')}</p>
            <Button
              size="sm"
              variant="outline"
              onClick={createFirst}
            >
              {t('history.empty.action')}
            </Button>
          </div>
        )}
        {error === null && matched.length === 0 && items.length > 0 && (
          <p className={css.empty}>{t('history.noMatch')}</p>
        )}
        {groups.map(group => (
          <section key={group.date} className={css.group}>
            <h3 className={css.groupTitle}>
              {group.day === 'older' ? group.date : t(`history.day.${group.day}`)}
            </h3>
            <ul className={css.list}>
              {group.items.map(item => (
                <HistoryRow
                  key={item.jobId}
                  item={item}
                  verbs={verbs}
                  onRestore={onRestore}
                  onSaveTemplate={handleSaveTemplate}
                  onOpenImage={handleOpenImage}
                  onChanged={refresh}
                  t={t}
                />
              ))}
            </ul>
          </section>
        ))}
        {remaining > 0 && (
          <Button
            className={css.more}
            size="sm"
            variant="outline"
            onClick={showMore}
          >
            {t('history.more', { count: remaining })}
          </Button>
        )}
      </Modal>
      {viewing !== null && (
        <Image2Lightbox src={lightboxSrc} name={undefined} t={t} cursor={viewing.index}
          total={viewing.images.length}
          onCursor={handleCursor}
          onClose={closeLightbox} />
      )}
      <SaveTemplateDialog
        open={saving !== null}
        draft={savingDraft}
        loadImage={verbs.loadImage}
        onSave={saveSavingTemplate}
        onClose={closeSave}
        t={t}
      />
    </>
  )
}
