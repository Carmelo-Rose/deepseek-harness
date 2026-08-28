import { useCallback, useEffect, useState } from 'react'
import type { ImageAttachmentRef } from '@deepseek-ai/dsh-attachment'
import type { InjectFace, PropsLocale, PropsRuntime, PropsStore } from '@deepseek-ai/dsh-client-ui-slots'
import type { Image2HistoryItem } from '@deepseek-ai/dsh-image2-mode/types'
import type { createImage2Store } from './stores.ts'
import { applyImage2Template, IMAGE2_TEMPLATES, image2Template, type Image2TemplateId } from './templates.ts'
import css from './Image2Dock.module.css'

/** Injected Host/conversation verbs for the Image2 dock and history sheet. */
export interface Image2DockInjected {
  listHistory: () => Promise<readonly Image2HistoryItem[]>
  setFavorite: (jobId: Image2HistoryItem['jobId'], favorite: boolean) => Promise<void>
  deleteJob: (jobId: Image2HistoryItem['jobId']) => Promise<void>
  attachImages: (refs: readonly ImageAttachmentRef[]) => Promise<void>
}

/** Dock props. */
export type Image2DockProps =
  PropsRuntime<'conversation.input.dock'>
  & PropsStore<ReturnType<typeof createImage2Store>>
  & InjectFace<Image2DockInjected>
  & PropsLocale<'image2'>

/**
 * Template card rail and history sheet. Hidden while Image2 mode is off.
 * Aspect and variant pickers live on the composer pill.
 */
export function Image2Dock({
  sessionId, useStore, actions, inputActions: baseInputActions, listHistory, setFavorite, deleteJob, attachImages, t,
}: Image2DockProps) {
  // inputActions may be absent until the session input kit attaches.
  const inputActions = baseInputActions as (typeof baseInputActions) | undefined
  const active = useStore(s => s.active)
  const templateId = useStore(s => s.templateId)
  const historyOpen = useStore(s => s.historyOpen)
  const [items, setItems] = useState<readonly Image2HistoryItem[]>([])
  const [historyError, setHistoryError] = useState<string | null>(null)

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

  if (!active) return null

  const applyTemplate = (id: Image2TemplateId): void => {
    const template = image2Template(id)
    /* v8 ignore next -- ids are drawn from IMAGE2_TEMPLATES */
    if (template === undefined) return
    applyImage2Template(template, {
      setTemplateId: actions.setTemplateId,
      setAspectRatio: actions.setAspectRatio,
      setDraft: (prompt: string) => { inputActions?.setDraft(prompt) },
    })
  }

  const restore = (item: Image2HistoryItem): void => {
    actions.restore({
      templateId: null,
      aspectRatio: item.aspectRatio,
      variants: item.variants,
    })
    inputActions?.setDraft(item.prompt)
    if (item.references.length > 0) void attachImages(item.references)
    actions.setHistoryOpen(false)
  }

  const asReference = (item: Image2HistoryItem): void => {
    const images = item.snapshot.slots
      .map(slot => slot.image)
      .filter((image): image is ImageAttachmentRef => image !== undefined)
    void attachImages(images).then(() => { actions.setHistoryOpen(false) })
  }

  return (
    <div className={css.dock} data-session={sessionId}>
      <div className={css.rail} role="list">
        {IMAGE2_TEMPLATES.map(template => (
          <button
            key={template.id}
            type="button"
            role="listitem"
            className={css.card}
            data-active={templateId === template.id || undefined}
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
      {historyOpen && (
        <div className={css.sheet} role="dialog" aria-label={t('history.title')}>
          <div className={css.sheetHead}>
            <strong>{t('history.title')}</strong>
            <button type="button" onClick={() => { actions.setHistoryOpen(false) }}>{t('history.close')}</button>
          </div>
          {historyError !== null && <p className={css.error}>{historyError}</p>}
          {items.length === 0 && historyError === null && <p className={css.empty}>{t('history.empty')}</p>}
          <ul className={css.list}>
            {items.map(item => (
              <li key={item.jobId} className={css.item}>
                <span className={css.prompt}>{item.prompt}</span>
                <span className={css.meta}>{item.aspectRatio} · {item.variants}</span>
                <div className={css.itemActions}>
                  <button type="button" onClick={() => { restore(item) }}>{t('history.reuse')}</button>
                  <button type="button" onClick={() => { asReference(item) }}>{t('history.asReference')}</button>
                  <button
                    type="button"
                    onClick={() => { void setFavorite(item.jobId, !item.favorite).then(refresh) }}
                  >
                    {item.favorite ? t('history.unfavorite') : t('history.favorite')}
                  </button>
                  <button type="button" onClick={() => { void deleteJob(item.jobId).then(refresh) }}>
                    {t('history.delete')}
                  </button>
                </div>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  )
}
