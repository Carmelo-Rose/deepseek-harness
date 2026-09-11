import { useCallback, useEffect, useState } from 'react'
import type { ImageAttachmentRef, ImageDisplayVariant } from '@deepseek-ai/dsh-attachment'
import type { ObservableSnapshot } from '@deepseek-ai/dsh-client-store'
import { Button, Modal } from '@deepseek-ai/dsh-client-ui-primitives'
import type { InjectFace, PropsLocale, PropsRuntime, PropsStore } from '@deepseek-ai/dsh-client-ui-slots'
import type { ComposerImageAttachment } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { Image2HistoryItem } from '@deepseek-ai/dsh-image2-mode/types'
import { IMAGE2_TOOL_ID } from './constants.ts'
import { SubjectPanel, type Image2HistoryPick, type Image2SubjectPick } from './SubjectPanel.tsx'
import type { createImage2Store } from './stores.ts'
import { applyImage2Template, IMAGE2_TEMPLATES, image2Template, type Image2TemplateId } from './templates.ts'
import css from './Image2Dock.module.css'

/** Injected Host/conversation verbs for the Image2 dock and history dialog. */
export interface Image2DockInjected {
  listHistory: () => Promise<readonly Image2HistoryItem[]>
  setFavorite: (jobId: Image2HistoryItem['jobId'], favorite: boolean) => Promise<void>
  deleteJob: (jobId: Image2HistoryItem['jobId']) => Promise<void>
  attachImages: (refs: readonly ImageAttachmentRef[]) => Promise<void>
  /** The composer rail, read when the subject panel opens. */
  listReferences: () => readonly ComposerImageAttachment[]
  /** This Session's newest successful generations, for the subject panel. */
  listSubjectHistory: () => Promise<readonly Image2HistoryPick[]>
  /** Session-authorized loader for a durable image version. */
  loadImage: (ref: ImageAttachmentRef, variant: ImageDisplayVariant) => Promise<string>
  /** Create one Session subject from the panel's pick. */
  createSubject: (name: string, pick: Image2SubjectPick) => void
  /** Close the subject creation panel. */
  closeSubjectPanel: () => void
  hooks: {
    /** Composer tool focus source; the dock rides the same focus as the chip. */
    toolFocus: ObservableSnapshot<string | null>
    /** Whether the subject creation panel is showing (the `@` menu opens it). */
    subjectPanel: ObservableSnapshot<boolean>
  }
}

/** Dock props. */
export type Image2DockProps =
  PropsRuntime<'conversation.input.dock'>
  & PropsStore<ReturnType<typeof createImage2Store>>
  & InjectFace<Image2DockInjected>
  & PropsLocale<'image2'>

/**
 * Template card track and history dialog. Present only while Image2 holds the
 * composer tool focus; aspect and variant pickers live on the chip instead.
 * The track itself is a fresh-session empty state: it only shows on a blank
 * Session (no turns yet, same moment as the home hero), and retires for good
 * once this session ran one generation. An already-ongoing Session never
 * shows it — the chip's own template menu is the way to pick or switch
 * templates there.
 */
export function Image2Dock({
  sessionId, session, useStore, actions, inputActions: baseInputActions, useToolFocus, useSubjectPanel,
  listHistory, setFavorite, deleteJob, attachImages,
  listReferences, listSubjectHistory, loadImage, createSubject, closeSubjectPanel, t,
}: Image2DockProps) {
  // inputActions may be absent until the session input kit attaches.
  const inputActions = baseInputActions as (typeof baseInputActions) | undefined
  const active = useToolFocus(focused => focused === IMAGE2_TOOL_ID)
  const templateId = useStore(s => s.templateId)
  const historyOpen = useStore(s => s.historyOpen)
  const generated = useStore(s => s.generated)
  const subjectPanelOpen = useSubjectPanel(open => open)
  const [items, setItems] = useState<readonly Image2HistoryItem[]>([])
  const [historyError, setHistoryError] = useState<string | null>(null)
  const [subjectHistory, setSubjectHistory] = useState<readonly Image2HistoryPick[]>([])

  const refresh = useCallback(() => {
    void listHistory().then((next) => {
      setItems(next)
      setHistoryError(null)
    }, (error: unknown) => {
      setHistoryError(error instanceof Error ? error.message : String(error))
    })
  }, [listHistory])

  useEffect(() => {
    if (historyOpen) refresh()
  }, [historyOpen, refresh])

  useEffect(() => {
    if (!subjectPanelOpen) return
    let live = true
    void listSubjectHistory().then((picks) => {
      if (live) setSubjectHistory(picks)
    }, () => {
      // The panel still offers uploads and reference images when history
      // cannot be read; an empty section says so.
      if (live) setSubjectHistory([])
    })
    return () => { live = false }
  }, [subjectPanelOpen, listSubjectHistory])

  if (!active) return null

  const applyTemplate = (id: Image2TemplateId): void => {
    const template = image2Template(id)
    /* v8 ignore next -- ids are drawn from IMAGE2_TEMPLATES */
    if (template === undefined) return
    applyImage2Template(template, {
      setTemplateId: actions.setTemplateId,
      setAspectRatio: actions.setAspectRatio,
      setModel: actions.setModel,
      setDraft: (prompt: string) => { inputActions?.setDraft(prompt) },
    })
  }

  const closeHistory = (): void => { actions.setHistoryOpen(false) }

  const restore = (item: Image2HistoryItem): void => {
    actions.restore({
      templateId: null,
      model: item.model,
      aspectRatio: item.aspectRatio,
      variants: item.variants,
    })
    inputActions?.setDraft(item.prompt)
    if (item.references.length > 0) void attachImages(item.references)
    closeHistory()
  }

  const asReference = (item: Image2HistoryItem): void => {
    const images = item.snapshot.slots
      .map(slot => slot.image)
      .filter((image): image is ImageAttachmentRef => image !== undefined)
    void attachImages(images).then(closeHistory)
  }

  // The track shows only on a blank Session's first Image2 use; once it
  // retires (a generation ran, or the Session has already moved on) the dock
  // reserves no row of its own, though it stays mounted for the history dialog.
  const trackVisible = session.blank && !generated
  return (
    // History is opened from the chip's menu, so the dock stays mounted for the
    // dialog after the track folds away; collapsed it contributes no box.
    <div className={css.dock} data-session={sessionId} data-collapsed={!trackVisible || undefined}>
      {trackVisible && (
        <section aria-label={t('dock.title')}>
          <div className={css.heading}>
            <strong>{t('dock.title')}</strong>
            <Button size="sm" variant="ghost" onClick={() => { actions.setHistoryOpen(true) }}>
              {t('history.title')}
            </Button>
          </div>
          <div className={css.track} role="group" aria-label={t('control.template')}>
            {IMAGE2_TEMPLATES.map(template => (
              <button
                key={template.id}
                type="button"
                className={css.card}
                data-active={templateId === template.id || undefined}
                aria-pressed={templateId === template.id}
                aria-label={t(template.titleKey)}
                title={t(template.descriptionKey)}
                onClick={() => { applyTemplate(template.id) }}
              >
                <img src={template.thumbnail} alt="" className={css.thumb} />
                <span className={css.copy}>
                  <strong className={css.title}>{t(template.titleKey)}</strong>
                  <span className={css.desc}>{t(template.descriptionKey)}</span>
                </span>
              </button>
            ))}
          </div>
        </section>
      )}
      <Modal
        open={historyOpen}
        onClose={closeHistory}
        title={t('history.title')}
        closeLabel={t('history.close')}
        contentClassName={css.historyContent}
      >
        {historyError !== null && <p className={css.error} role="alert">{historyError}</p>}
        {items.length === 0 && historyError === null && <p className={css.empty}>{t('history.empty')}</p>}
        <ul className={css.list}>
          {items.map(item => (
            <li key={item.jobId} className={css.item}>
              <span className={css.prompt}>{item.prompt}</span>
              <span className={css.meta}>{item.aspectRatio} · {item.variants}</span>
              <div className={css.itemActions}>
                <Button size="sm" variant="outline" onClick={() => { restore(item) }}>
                  {t('history.reuse')}
                </Button>
                <Button size="sm" variant="ghost" onClick={() => { asReference(item) }}>
                  {t('history.asReference')}
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => { void setFavorite(item.jobId, !item.favorite).then(refresh) }}
                >
                  {item.favorite ? t('history.unfavorite') : t('history.favorite')}
                </Button>
                <Button size="sm" variant="ghost" onClick={() => { void deleteJob(item.jobId).then(refresh) }}>
                  {t('history.delete')}
                </Button>
              </div>
            </li>
          ))}
        </ul>
      </Modal>
      <SubjectPanel
        open={subjectPanelOpen}
        references={listReferences()}
        history={subjectHistory}
        loadImage={loadImage}
        onCreate={createSubject}
        onClose={closeSubjectPanel}
        t={t}
      />
    </div>
  )
}
