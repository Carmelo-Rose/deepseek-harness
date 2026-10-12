/** Feature request footer button and body-portaled form using derived slot props. */
import { useId, useRef, useState } from 'react'
import { randomUUID } from '@deepseek-ai/dsh-util-crypto'
import { Button, IconEditOutlineRegular, Modal, Tooltip } from '@deepseek-ai/dsh-client-ui-primitives'
import type { InjectFace, PropsLocale, PropsRuntime, PropsStore } from '@deepseek-ai/dsh-client-ui-slots'
import type { FeatureRequestAvailability, FeatureRequestId, FeatureRequestSubmission, FeatureRequestResult } from '../types.ts'
import type { createRequestStore } from './store.ts'
import css from './RequestForm.module.css'

type Store = ReturnType<typeof createRequestStore>

/** JSON data and the single submit callback supplied by the plugin assembly. */
export interface FeatureRequestFormInjected {
  readonly hooks: { readonly availability: import('@deepseek-ai/dsh-client-store').ObservableSnapshot<FeatureRequestAvailability | null> }
  /** Recheck whether the server currently permits the entry.
   * @returns after capability presence has been refreshed.
   */
  readonly refresh: () => Promise<void>
  /** Send entered content once.
   * @param input - user-entered content and retry identity.
   * @returns a sanitized creation outcome.
   */
  readonly submit: (input: FeatureRequestSubmission) => Promise<FeatureRequestResult>
}

type FooterProps = PropsRuntime<'sidebar.footer.action'> & PropsStore<Store>
  & InjectFace<FeatureRequestFormInjected> & PropsLocale<'feature-request'>
type FormProps = PropsRuntime<'shell.overlay'> & PropsStore<Store>
  & InjectFace<FeatureRequestFormInjected> & PropsLocale<'feature-request'>

/**
 * Render the localized footer action in expanded and collapsed sidebars.
 * @param props - column geometry, draft verbs, availability hook, and localized copy.
 * @returns the entry button, or null while unavailable.
 */
export function RequestFooter({ wide, actions, useAvailability, refresh, t }: FooterProps) {
  const available = useAvailability(s => s)
  if (available === null) return null
  return (
    <Tooltip label={t('entry')} portal disabled={wide}>
      <Button className={css.entry} aria-label={t('entry')} onClick={() => { actions.open(); void refresh() }}
        icon={<IconEditOutlineRegular size={wide ? 16 : 18} />}>
        {wide && <span>{t('entry')}</span>}
      </Button>
    </Tooltip>
  )
}

/**
 * Render a stable shell overlay retaining drafts and outcomes after sidebar collapse.
 * @param props - derived draft, availability, submission, and locale shares.
 * @returns the portaled dialog while open.
 */
export function RequestForm({ useStore, useAvailability, actions, submit, t }: FormProps) {
  const state = useStore(s => s)
  const limits = useAvailability(s => s)
  const titleId = useId()
  const descriptionId = useId()
  const noticeId = useId()
  const pending = useRef(false)
  const [reconciled, setReconciled] = useState(false)
  const result = state.result
  const needsReconciliation = result?.ok === false && (result.code === 'unknown' || result.code === 'conflict')
  const frozen = state.busy || result?.ok === true || result?.code === 'unknown'
    || result?.code === 'network' || result?.code === 'conflict'
  const blocked = state.busy || result?.ok === true || result?.code === 'unknown' || result?.code === 'conflict'
  const valid = limits !== null && state.title.trim() !== '' && state.description.trim() !== ''
    && state.title.length <= limits.titleLimit && state.description.length <= limits.descriptionLimit
  const onSubmit = async (): Promise<void> => {
    if (pending.current || blocked || !valid) return
    pending.current = true
    setReconciled(false)
    const id = state.id ?? randomUUID() as FeatureRequestId
    actions.start(id)
    try {
      actions.finish(await submit({ id, title: state.title, description: state.description }))
    } finally {
      pending.current = false
    }
  }
  return (
    <Modal open={state.open} title={t('entry')} closeLabel={t('close')} onClose={actions.close}
      className={css.dialog} contentClassName={css.content} footer={result?.ok
        ? <Button variant="primary" onClick={actions.reset}>{t('close')}</Button>
        : needsReconciliation ? <Button disabled={!reconciled} onClick={() => {
          actions.recover(reconciled); setReconciled(false)
        }}>{t('recover')}</Button>
          : <Button variant="primary" type="submit" form={titleId} disabled={blocked || !valid}>
            {state.busy ? t('submitting') : t('submit')}
          </Button>}>
      <form id={titleId} className={css.form} onSubmit={(event) => { event.preventDefault(); void onSubmit() }} aria-describedby={noticeId}>
        <p id={noticeId} className={css.disclosure}>{t('disclosure')}</p>
        <label htmlFor={`${titleId}-input`}>{t('title')}</label>
        <input id={`${titleId}-input`} data-modal-autofocus value={state.title} readOnly={frozen}
          maxLength={limits?.titleLimit} required aria-describedby={`${titleId}-limit`}
          onChange={(event) => { actions.edit('title', event.target.value) }} />
        <span id={`${titleId}-limit`} className={css.counter}>{state.title.length}/{limits?.titleLimit ?? '—'}</span>
        <label htmlFor={descriptionId}>{t('description')}</label>
        <textarea id={descriptionId} value={state.description} readOnly={frozen}
          maxLength={limits?.descriptionLimit} required aria-describedby={`${descriptionId}-limit`}
          onChange={(event) => { actions.edit('description', event.target.value) }} />
        <span id={`${descriptionId}-limit`} className={css.counter}>{state.description.length}/{limits?.descriptionLimit ?? '—'}</span>
        <div className={css.outcome} role={result?.ok === false ? 'alert' : 'status'} aria-live="polite">
          {result?.ok ? <><span>{t('success')}</span> <a href={result.url} target="_blank" rel="noopener noreferrer">{t('view')}</a></>
            : result ? t(`error.${result.code}`) : null}
        </div>
        {needsReconciliation && <label className={css.reconcile}>
          <input type="checkbox" checked={reconciled} onChange={(event) => { setReconciled(event.target.checked) }} />
          {t('reconcile')}
        </label>}
      </form>
    </Modal>
  )
}
