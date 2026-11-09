/** Startup release-note dialog and the General settings changelog. */
import { useEffect, useState } from 'react'
import type { ObservableSnapshot } from '@deepseek-ai/dsh-client-store'
import { Button, Modal, Tag, type TagTone } from '@deepseek-ai/dsh-client-ui-primitives'
import type { InjectFace, PropsLocale, PropsRuntime, PropsStore } from '@deepseek-ai/dsh-client-ui-slots'
import type {} from '@deepseek-ai/dsh-client-ui-layout/client'
import type {} from '@deepseek-ai/dsh-client-ui-settings/client'
import type { ReleaseNote, ReleaseNoteGroup, ReleaseNoteScope } from '../types.ts'
import { noteLanguage, noteText, visibleReleaseNotes } from './notes.ts'
import type { createReleaseNotesStore } from './store.ts'
import { promptTarget, releaseDateFields } from './view.ts'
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
 * Shared palette for a change group. The startup dialog and the settings list both use it.
 * Features are green, fixes are amber, and improvements stay the neutral gray tag.
 * @param group - which list the heading names.
 * @returns the existing tag tone for that group.
 */
function groupTone(group: ReleaseNoteGroup): TagTone {
  if (group === 'features') return 'success'
  if (group === 'fixes') return 'warning'
  return 'neutral'
}

/**
 * Localized calendar date for a release id. An id that is not `YYYY-MM-DD` is shown as written.
 * @param id - version id.
 * @param language - notes language. English uses the month name.
 * @param t - localized chrome.
 * @returns the date line.
 */
function formatReleaseDate(id: string, language: 'zh' | 'en', t: OverlayProps['t']): string {
  const fields = releaseDateFields(id)
  if (fields === undefined) return id
  const month = language === 'en'
    ? new Intl.DateTimeFormat('en', { month: 'long', timeZone: 'UTC' }).format(
      new Date(Date.UTC(Number(fields.year), Number(fields.month) - 1, Number(fields.day))),
    )
    : fields.month
  return t('date', { year: fields.year, month, day: fields.day })
}

/**
 * Count line for one collapsed day. A group of zero items is left out.
 * @param note - version being summarized.
 * @param t - localized chrome.
 * @returns the joined counts, or undefined when every group is empty.
 */
function changeSummary(note: ReleaseNote, t: OverlayProps['t']): string | undefined {
  const parts = [
    note.features.length > 0 ? t('count.features', { count: note.features.length }) : undefined,
    note.improvements.length > 0 ? t('count.improvements', { count: note.improvements.length }) : undefined,
    note.fixes.length > 0 ? t('count.fixes', { count: note.fixes.length }) : undefined,
  ].filter((part): part is string => part !== undefined)
  return parts.length === 0 ? undefined : parts.join(' · ')
}

/**
 * Render one version's headline, when present, and one tag per non-empty group with its sentences below.
 * @param props.note - version to render.
 * @param props.language - notes language.
 * @param props.t - localized chrome.
 * @returns the title and sentences.
 */
function NoteItems({ note, language, t }: {
  note: ReleaseNote
  language: 'zh' | 'en'
  t: OverlayProps['t']
}) {
  return (
    <div className={css.items}>
      {note.headline !== undefined && <h3 className={css.headline}>{noteText(note.headline, language)}</h3>}
      {GROUPS.map(group => note[group].length === 0
        ? null
        : (
            <div key={group} className={css.item}>
              <Tag tone={groupTone(group)}>{t(`group.${group}`)}</Tag>
              {note[group].map((item, index) => (
                <p key={index} className={css.sentence}>{noteText(item, language)}</p>
              ))}
            </div>
          ))}
    </div>
  )
}

/**
 * Render one older release, collapsed until its row is opened.
 * @param props.note - version to render.
 * @param props.language - notes language.
 * @param props.t - localized chrome.
 * @returns the date row and, once opened, that day's sentences.
 */
function HistoryDay({ note, language, t }: {
  note: ReleaseNote
  language: 'zh' | 'en'
  t: OverlayProps['t']
}) {
  const [open, setOpen] = useState(false)
  const summary = changeSummary(note, t)
  return (
    <div className={css.historyDay}>
      <button
        type="button"
        className={css.historyToggle}
        aria-expanded={open}
        onClick={() => { setOpen(current => !current) }}
      >
        <span className={css.historyLabel}>
          <span className={css.historyDate}>{formatReleaseDate(note.id, language, t)}</span>
          {summary !== undefined && <span className={css.historyCount}>{summary}</span>}
        </span>
        <span className={open ? css.markOpen : css.mark} aria-hidden="true" />
      </button>
      {open && <NoteItems note={note} language={language} t={t} />}
    </div>
  )
}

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
            <Tag tone={groupTone(group)} className={css.groupTag}>{t(`group.${group}`)}</Tag>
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
    <Modal open title={t('promptTitle', { date: formatReleaseDate(target.note.id, language, t) })} closeLabel={t('close')} onClose={dismiss}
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
  const latestNote = visible[0]
  const target = promptTarget(state.phase, state.prompt, latestNote)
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
          className={css.historyDialog} contentClassName={css.historyContent}
          footer={<Button variant="primary" data-modal-autofocus onClick={actions.closeHistory}>{t('acknowledge')}</Button>}>
          {latestNote === undefined
            ? <p className={css.empty}>{t('empty')}</p>
            : (
              <>
                <section className={css.latest}>
                  <div className={css.latestMeta}>
                    <span className={css.date}>{formatReleaseDate(latestNote.id, language, t)}</span>
                    <span className={css.latestBadge}>{t('latest')}</span>
                  </div>
                  <NoteItems note={latestNote} language={language} t={t} />
                </section>
                {visible.length > 1 && (
                  <section className={css.history}>
                    <h3 className={css.historyHeading}>{t('historyHeading')}</h3>
                    {visible.slice(1).map(note => (
                      <HistoryDay key={note.id} note={note} language={language} t={t} />
                    ))}
                  </section>
                )}
              </>
            )}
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
