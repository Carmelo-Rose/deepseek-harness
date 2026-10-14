/** Startup release-note dialog and the General settings changelog. */
import { useEffect } from 'react'
import type { ObservableSnapshot } from '@deepseek-ai/dsh-client-store'
import { Button, Modal } from '@deepseek-ai/dsh-client-ui-primitives'
import type { InjectFace, PropsLocale, PropsRuntime, PropsStore } from '@deepseek-ai/dsh-client-ui-slots'
import type {} from '@deepseek-ai/dsh-client-ui-layout/client'
import type {} from '@deepseek-ai/dsh-client-ui-settings/client'
import type { ReleaseNote, ReleaseNoteGroup, ReleaseNoteScope } from '../types.ts'
import { noteLanguage, noteText, visibleReleaseNotes } from './notes.ts'
import type { createReleaseNotesStore } from './store.ts'
import { promptTarget } from './view.ts'
import css from './ReleaseNotes.module.css'

type Store = ReturnType<typeof createReleaseNotesStore>

/** Notes, account lookup, and the seen-id write supplied by the plugin assembly. */
export interface ReleaseNotesInjected {
  /** Parsed notes, including unconfirmed entries. */
  readonly notes: readonly ReleaseNote[]
  /**
   * Resolve the account scope and whether the latest note should open.
   * @param signal - abort signal for the lookup.
   * @returns undefined when the lookup was aborted or failed.
   */
  readonly prepare: (signal: AbortSignal) => Promise<{ scope: ReleaseNoteScope; prompt: boolean } | undefined>
  /**
   * Record the version id this scope has closed.
   * @param scope - browser-only or signed-in account.
   * @param id - version id to record.
   */
  readonly remember: (scope: ReleaseNoteScope, id: string) => void
  /** Active locale id. */
  readonly hooks: { readonly language: ObservableSnapshot<string> }
}

type OverlayProps = PropsRuntime<'shell.overlay'> & PropsStore<Store>
  & InjectFace<ReleaseNotesInjected> & PropsLocale<'release-notes'>
type RowProps = PropsRuntime<'settings.general.item'> & PropsStore<Store>
  & InjectFace<ReleaseNotesInjected> & PropsLocale<'release-notes'>

const GROUPS: readonly ReleaseNoteGroup[] = ['features', 'improvements', 'fixes']

/**
 * Render one version's non-empty change groups.
 * @param props.note - version to render.
 * @param props.language - notes language.
 * @param props.t - localized chrome.
 * @returns the groups that contain sentences.
 */
function NoteSections({ note, language, t }: {
  note: ReleaseNote
  language: 'zh' | 'en'
  t: OverlayProps['t']
}) {
  return (
    <>
      {GROUPS.map((group) => {
        const items = note[group]
        if (items.length === 0) return null
        return (
          <section key={group} className={css.group}>
            <h4 className={css.heading}>{t(`group.${group}`)}</h4>
            <ul className={css.list}>
              {items.map((item, index) => <li key={index}>{noteText(item, language)}</li>)}
            </ul>
          </section>
        )
      })}
    </>
  )
}

/**
 * Render the latest-note dialog for one resolved account scope.
 * @param props.target - note and account scope this dialog records on close.
 * @param props.language - notes language.
 * @param props.remember - seen-id write.
 * @param props.acknowledge - close the dialog.
 * @param props.t - localized chrome.
 * @returns the open dialog.
 */
function PromptDialog({ target, language, remember, acknowledge, t }: {
  target: { note: ReleaseNote; scope: ReleaseNoteScope }
  language: 'zh' | 'en'
  remember: ReleaseNotesInjected['remember']
  acknowledge: () => void
  t: OverlayProps['t']
}) {
  const dismiss = () => {
    remember(target.scope, target.note.id)
    acknowledge()
  }
  return (
    <Modal open title={t('promptTitle', { date: target.note.id })} closeLabel={t('close')} onClose={dismiss}
      className={css.dialog} contentClassName={css.content}
      footer={<Button variant="primary" data-modal-autofocus onClick={dismiss}>{t('acknowledge')}</Button>}>
      <NoteSections note={target.note} language={language} t={t} />
    </Modal>
  )
}

/**
 * Render the latest-note dialog and the settings changelog.
 * @param props - shared viewing state, notes, account lookup, and localized chrome.
 * @returns the dialogs that are currently open.
 */
export function ReleaseNotesOverlay({
  useStore, actions, notes, prepare, remember, useLanguage, t,
}: OverlayProps) {
  const state = useStore(snapshot => snapshot)
  const language = noteLanguage(useLanguage(active => active))
  const visible = visibleReleaseNotes(notes)
  const target = promptTarget(state.phase, state.prompt, visible[0])
  useEffect(() => {
    const controller = new AbortController()
    void prepare(controller.signal).then((decision) => {
      if (decision === undefined || controller.signal.aborted) return
      actions.ready(decision.scope, decision.prompt)
    })
    return () => { controller.abort() }
  }, [actions, prepare])
  return (
    <>
      {target !== undefined && (
        <PromptDialog target={target} language={language} remember={remember} acknowledge={actions.acknowledge} t={t} />
      )}
      {state.history && (
        <Modal open title={t('historyTitle')} closeLabel={t('close')} onClose={actions.closeHistory}
          className={css.dialog} contentClassName={css.content}
          footer={<Button variant="primary" data-modal-autofocus onClick={actions.closeHistory}>{t('close')}</Button>}>
          {visible.length === 0
            ? <p className={css.empty}>{t('empty')}</p>
            : visible.map(note => (
              <section key={note.id} className={css.versionBlock}>
                <h3 className={css.version}>{t('promptTitle', { date: note.id })}</h3>
                <NoteSections note={note} language={language} t={t} />
              </section>
            ))}
        </Modal>
      )}
    </>
  )
}

/**
 * Render the General settings entry that opens the changelog.
 * @param props - shared viewing state and localized chrome.
 * @returns the changelog button.
 */
export function ReleaseNotesRow({ actions, t }: RowProps) {
  return (
    <div className={css.row}>
      <button type="button" className={css.entry} onClick={actions.openHistory}>{t('entry')}</button>
    </div>
  )
}
