import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { ImageAttachmentRef, ImageDisplayVariant } from '@deepseek-ai/dsh-attachment'
import type { ObservableSnapshot } from '@deepseek-ai/dsh-client-store'
import { Button } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { InjectFace, PropsLocale, PropsRuntime, PropsStore } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { ComposerImageAttachment } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { Image2HistoryItem, Image2JobId } from '@deepseek-ai/dsh-image2-mode/types'
import { IMAGE2_TOOL_ID } from './constants.ts'
import { Image2ReeditConfirm } from './Image2ReeditConfirm.tsx'
import type { Image2ReeditResult, Image2RefillSettings } from './reedit.ts'
import { Image2HistoryDialog, type Image2HistoryVerbs } from './Image2History.tsx'
import { Image2TemplatesDialog, Image2TemplateTrack, type Image2TemplateVerbs } from './Image2Templates.tsx'
import type { Image2SavedTemplatesState } from './saved-templates.ts'
import {
  IMAGE2_SAVED_TEMPLATE_HIGHLIGHT_MS, type Image2TemplateReveal,
} from './template-save-notice.ts'
import { SubjectPanel, type Image2HistoryPick, type Image2SubjectPick } from './SubjectPanel.tsx'
import type { createImage2Store } from './stores.ts'
import { image2TemplateCards, type Image2TemplateCard } from './template-cards.ts'
import { applyImage2Template, image2Template } from './templates.ts'
import css from './Image2Dock.module.css'

/** Injected Host/conversation verbs for the Image2 dock, template track, and history. */
export interface Image2DockInjected extends Image2HistoryVerbs, Image2TemplateVerbs {
  /** The composer rail, read when the subject panel opens. */
  listReferences: () => readonly ComposerImageAttachment[]
  /** This Session's newest successful generations, for the subject panel. */
  listSubjectHistory: () => Promise<readonly Image2HistoryPick[]>
  /** Load a durable image version through the current Session's read scope. */
  loadImage: (ref: ImageAttachmentRef, variant: ImageDisplayVariant) => Promise<string>
  /** Create one Session subject from the panel's pick. */
  createSubject: (name: string, pick: Image2SubjectPick) => void
  /** Close the subject creation panel. */
  closeSubjectPanel: () => void
  /** Re-read the Host's saved templates into the shared cache. */
  refreshTemplates: () => Promise<void>
  /** Drop the locate emphasis for a template the reader just saved. */
  clearTemplateReveal: () => void
  /** Give Image2 this Session's composer, exactly as picking its chip does. */
  takeFocus: () => void
  /**
   * Fill the composer from one history row. The job card's edit again uses this
   * same verb: occupied composers confirm first, and nothing is sent.
   */
  reedit: (jobId: Image2JobId, options?: { readonly replace?: boolean }) => Promise<Image2ReeditResult>
  /**
   * Register the live mode-store restore so edit again can write settings
   * from outside this dock.
   * @returns the unbind called when this dock unmounts.
   */
  bindRefill: (restore: (next: Image2RefillSettings) => void) => () => void
  hooks: {
    /** Composer tool focus source; the dock rides the same focus as the chip. */
    toolFocus: ObservableSnapshot<string | null>
    /** Whether the subject creation panel is showing (the `@` menu opens it). */
    subjectPanel: ObservableSnapshot<boolean>
    /** The Host's saved templates and card arrangement, as this tab last read them. */
    savedTemplates: ObservableSnapshot<Image2SavedTemplatesState>
    /** View on the save-success notice: bring this template's card into view. */
    templateReveal: ObservableSnapshot<Image2TemplateReveal | null>
  }
}

/** Dock props. */
export type Image2DockProps =
  PropsRuntime<'conversation.input.dock'>
  & PropsStore<ReturnType<typeof createImage2Store>>
  & InjectFace<Image2DockInjected>
  & PropsLocale<'image2'>

/**
 * Template card track, the manage dialog, and the history dialog. Present only
 * while Image2 holds the composer tool focus; aspect and variant pickers live
 * on the chip instead.
 *
 * The track itself is a fresh-session empty state: it only shows on a blank
 * Session (no turns yet, same moment as the home hero), and retires for good
 * once this session ran one generation. An already-ongoing Session never shows
 * it — the chip's own template menu is the way to pick or switch templates
 * there, and its manage entry is how the cards are arranged once the track is
 * gone.
 */
export function Image2Dock({
  sessionId, session, useStore, actions, inputActions: baseInputActions, useInput, useToolFocus, useSubjectPanel,
  useSavedTemplates, refreshTemplates, attachImages, listHistory, setFavorite, deleteJob, saveTemplate,
  renameTemplate, deleteTemplate, setTemplateOrder, useTemplateReveal, clearTemplateReveal, takeFocus,
  listReferences, listSubjectHistory, loadImage, createSubject, closeSubjectPanel, reedit, bindRefill, t,
}: Image2DockProps) {
  // inputActions may be absent until the session input kit attaches.
  const inputActions = baseInputActions as (typeof baseInputActions) | undefined
  const active = useToolFocus(focused => focused === IMAGE2_TOOL_ID)
  const templateId = useStore(s => s.templateId)
  const historyOpen = useStore(s => s.historyOpen)
  const templatesOpen = useStore(s => s.templatesOpen)
  const generated = useStore(s => s.generated)
  const draftHasContent = useInput(state => state.draft.trim() !== '')
  const subjectPanelOpen = useSubjectPanel(open => open)
  const saved = useSavedTemplates(state => state)
  const reveal = useTemplateReveal(current => current)
  const revealTimer = useRef<number | null>(null)
  const revealSeq = useRef<number | null>(reveal?.seq ?? null)
  const [subjectHistory, setSubjectHistory] = useState<readonly Image2HistoryPick[]>([])
  const [confirmJob, setConfirmJob] = useState<Image2JobId | null>(null)
  // View scrolls the track when it is showing, and opens Manage templates when
  // the track is folded. Folding after the first generation is unchanged.
  const trackVisible = session.blank && !generated && image2Template(templateId)?.operation !== 'split-layers'
  // A save raised from the history dialog leaves that Modal open, and its mask
  // covers both the track and Manage templates: View closes it so the located
  // card is actually on screen. The dialog is closed unconditionally rather
  // than watched, so a reader who reopens history later is not shut out of it.
  //
  // The notice is workspace-wide and names no Session, so the dock in front
  // answers for its own. When Image2 does not hold the composer (the save came
  // from the job card of an older conversation) View enters the mode first: the
  // track and Manage templates live on this dock, which exists only in that
  // mode, and without it the press would change nothing on screen. Entering
  // flips `active`, and the same effect then locates the card.
  const takeFocusRef = useRef(takeFocus)
  useEffect(() => { takeFocusRef.current = takeFocus }, [takeFocus])
  useEffect(() => {
    if (reveal === null) return
    if (!active) {
      takeFocusRef.current()
      return
    }
    actions.setHistoryOpen(false)
    if (!trackVisible) actions.setTemplatesOpen(true)
  }, [reveal, active, trackVisible, actions])
  // Scroll, emphasis and the highlight window start only once nothing covers
  // the card; otherwise the window can run out while the mask is still up.
  const locate = historyOpen ? null : reveal

  useEffect(() => { revealSeq.current = reveal?.seq ?? null }, [reveal])

  const acknowledgeReveal = useCallback((seq: number) => {
    if (revealTimer.current !== null) window.clearTimeout(revealTimer.current)
    revealTimer.current = window.setTimeout(() => {
      revealTimer.current = null
      if (revealSeq.current === seq) clearTemplateReveal()
    }, IMAGE2_SAVED_TEMPLATE_HIGHLIGHT_MS)
  }, [clearTemplateReveal])

  useEffect(() => () => {
    if (revealTimer.current !== null) window.clearTimeout(revealTimer.current)
  }, [])

  // The job card's edit again writes this session's mode store through the
  // restore the renderer handed this dock. Register it for the plugin verb.
  useEffect(() => bindRefill(actions.restore), [bindRefill, actions.restore])

  const refresh = useCallback(() => {
    void refreshTemplates().catch(() => {
      // The track still shows this build's own templates when the Remote read
      // fails; the saved half simply stays as it was.
    })
  }, [refreshTemplates])

  // The Host owns the saved templates, and another Session may have added one:
  // read them when this dock takes the composer, not once at plugin load.
  useEffect(() => {
    if (active) refresh()
  }, [active, refresh])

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

  const cards = useMemo(
    () => image2TemplateCards({ saved: saved.items, order: saved.order, t }),
    [saved.items, saved.order, t],
  )

  const historyVerbs = useMemo((): Image2HistoryVerbs => ({
    listHistory, setFavorite, deleteJob, attachImages, loadImage, saveTemplate,
  }), [listHistory, setFavorite, deleteJob, attachImages, loadImage, saveTemplate])

  const templateVerbs = useMemo((): Image2TemplateVerbs => ({
    renameTemplate, deleteTemplate, setTemplateOrder, loadImage,
  }), [renameTemplate, deleteTemplate, setTemplateOrder, loadImage])

  const applyCard = useCallback((card: Image2TemplateCard): void => {
    applyImage2Template(card, {
      setTemplateId: actions.setTemplateId,
      setAspectRatio: actions.setAspectRatio,
      setModel: actions.setModel,
      setVariants: actions.setVariants,
      setDraft: (prompt: string) => { inputActions?.setDraft(prompt) },
      draftHasContent,
    })
  }, [actions, draftHasContent, inputActions])

  const closeHistory = useCallback((): void => {
    setConfirmJob(null)
    actions.setHistoryOpen(false)
  }, [actions])

  const finishReedit = useCallback((jobId: Image2JobId, replace: boolean): void => {
    const pending = replace ? reedit(jobId, { replace: true }) : reedit(jobId)
    void pending.then((result) => {
      if (result.kind === 'needs-confirm') {
        setConfirmJob(jobId)
        return
      }
      closeHistory()
    })
  }, [closeHistory, reedit])

  const createFirstFromHistory = useCallback((): void => {
    closeHistory()
    // The history Modal held focus; hand it back to the composer after unmount.
    queueMicrotask(() => {
      document.querySelector<HTMLElement>('[data-composer-input]')?.focus()
    })
  }, [closeHistory])

  const restore = useCallback((item: Image2HistoryItem): void => {
    finishReedit(item.jobId, false)
  }, [finishReedit])

  const openTemplates = useCallback((): void => { actions.setTemplatesOpen(true) }, [actions])
  const openHistory = useCallback((): void => { actions.setHistoryOpen(true) }, [actions])
  const closeTemplates = useCallback((): void => { actions.setTemplatesOpen(false) }, [actions])
  const reorderTemplates = useCallback((ids: readonly string[]): void => {
    void setTemplateOrder(ids).then(refresh)
  }, [refresh, setTemplateOrder])
  const replaceReedit = useCallback((): void => {
    if (confirmJob !== null) finishReedit(confirmJob, true)
  }, [confirmJob, finishReedit])
  const cancelReedit = useCallback((): void => { setConfirmJob(null) }, [])

  if (!active) return null

  // The track shows only on a blank Session's first Image2 use; once it
  // retires (a generation ran, or the Session has already moved on) the dock
  // reserves no row of its own, though it stays mounted for the dialogs.
  return (
    // History and template management are opened from the chip's menu, so the
    // dock stays mounted for those dialogs after the track folds away;
    // collapsed it contributes no box.
    <div className={css.dock} data-session={sessionId} data-collapsed={!trackVisible || undefined}>
      {trackVisible && (
        <section aria-label={t('dock.title')}>
          <div className={css.heading}>
            <strong>{t('dock.title')}</strong>
            <span className={css.headingActions}>
              <Button size="sm" variant="ghost" onClick={openTemplates}>
                {t('template.manage.open')}
              </Button>
              <Button size="sm" variant="ghost" onClick={openHistory}>
                {t('history.title')}
              </Button>
            </span>
          </div>
          <Image2TemplateTrack
            cards={cards}
            activeId={templateId}
            onApply={applyCard}
            onReorder={reorderTemplates}
            loadImage={loadImage}
            label={t('control.template')}
            highlightId={locate?.id}
            highlightSeq={locate?.seq}
            onLocated={acknowledgeReveal}
            t={t}
          />
        </section>
      )}
      <Image2TemplatesDialog
        open={templatesOpen}
        onClose={closeTemplates}
        cards={cards}
        onApply={applyCard}
        verbs={templateVerbs}
        onChanged={refresh}
        highlightId={locate?.id}
        highlightSeq={locate?.seq}
        onLocated={acknowledgeReveal}
        t={t}
      />
      <Image2HistoryDialog
        open={historyOpen}
        onClose={closeHistory}
        onRestore={restore}
        onCreateFirst={createFirstFromHistory}
        verbs={historyVerbs}
        t={t}
      />
      {confirmJob !== null && (
        <Image2ReeditConfirm
          open
          onReplace={replaceReedit}
          onCancel={cancelReedit}
          t={t}
        />
      )}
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
