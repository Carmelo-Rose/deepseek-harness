/** Session status, operator replies, and final delivery presentation for a video remake. */
import { useCallback, useEffect, useRef, useState } from 'react'
import type { SubmitEvent } from 'react'
import {
  Button, IconCheckCircleOutlineRegular, PathLabel, StateDot, Tag, writeClipboard,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { randomUUID } from '@deepseek-ai/dsh-util-crypto'
import type {} from './definition.ts'
import type { RemakeRoundData } from './definition.ts'
import type { NoticesHook } from './DeliveryNotices.tsx'
import { previewUrl } from './delivery-notices.ts'
import { appendRemakeFeedback, cancelRemake, loadRemakeEdit, RemakeActionError, requestRemakeRepair } from './submit.ts'
import type { RemakeEditView } from './submit.ts'
import type { RemakeDeliveryRecord, RemakeStatusRecord } from '../record.ts'
import { OrderMaterials, RemakeEditor } from './RemakeEditor.tsx'
import { VideoPreview } from './VideoPreview.tsx'
import css from './remake.module.css'

const editStageOrder: Record<RemakeEditView['stage'], number> = {
  staging: 0, submitting: 1, pending: 2, claimed: 3, delivering: 4, delivered: 5, rejected: 5, cancelled: 5,
}
const submissionRetryDelays = [250, 500, 1_000, 2_000] as const

function stageRank(stage: RemakeStatusRecord['stage']): number {
  if (stage === 'submitted' || stage === 'updated') return 0
  if (stage === 'started') return 1
  return 2
}

function preferLocalRound(server: RemakeRoundData, local: RemakeRoundData): boolean {
  const serverRevision = server.record.revision ?? 0
  const localRevision = local.record.revision ?? 0
  if (serverRevision !== localRevision) return localRevision > serverRevision
  return stageRank(local.record.stage) > stageRank(server.record.stage)
}

function latestDelivery(rounds: readonly RemakeRoundData[]): RemakeDeliveryRecord | undefined {
  let latest: RemakeDeliveryRecord | undefined
  for (const { record } of rounds) {
    if (record.stage !== 'delivered') continue
    const version = record.deliveryVersion ?? 1
    if (latest === undefined || version > (latest.deliveryVersion ?? 1)) latest = record
  }
  return latest
}

function formatClock(iso: string): string {
  return new Date(iso).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
}

function actionErrorText(error: { kind: 'conflict' | 'unavailable' | 'failed'; detail?: string }, t: PropsLocale<'videoRemake'>['t']): string {
  if (error.detail !== undefined) return error.detail
  if (error.kind === 'conflict') return t('actionConflict')
  if (error.kind === 'unavailable') return t('editUnavailable')
  return t('actionFailed')
}

/** Present one submitted task, its three-step progress, and any operator replies.
 * @param props - replayed session node and locale.
 * @returns the task's compact status card.
 */
export function RemakeStatus({ node, t, useAccess }: PropsRuntime<'conversation.chat.node', 'video-remake-status'> & PropsLocale<'videoRemake'>) {
  const [localRound, setLocalRound] = useState<RemakeRoundData | undefined>(undefined)
  const [feedback, setFeedback] = useState('')
  const [form, setForm] = useState<'repair' | 'feedback' | null>(null)
  const [formJobId, setFormJobId] = useState<string>()
  const [formRevision, setFormRevision] = useState<number>()
  const [formBase, setFormBase] = useState<{ jobId: string; version: number }>()
  const [busy, setBusy] = useState(false)
  const [actionError, setActionError] = useState<{ kind: 'conflict' | 'unavailable' | 'failed'; detail?: string }>()
  const [actionNotice, setActionNotice] = useState<'repairSubmitted' | 'feedbackSaved'>()
  const [viewRetry, setViewRetry] = useState(0)
  const [viewError, setViewError] = useState(false)
  const [editing, setEditing] = useState(false)
  const [saved, setSaved] = useState(false)
  const returnFocus = useRef(false)
  const editButton = useRef<HTMLButtonElement>(null)
  const actionController = useRef<AbortController | undefined>(undefined)
  const repairAttempt = useRef<{ jobId: string; baseJobId: string; baseVersion: number; feedback: string } | undefined>(undefined)
  const [view, setView] = useState<RemakeEditView>()
  const card = useRef<HTMLElement>(null)
  const originalRecord = node.data.rounds[0]?.record ?? node.data.record
  const storedRounds = node.data.rounds
  const rounds = storedRounds.map(round => round.record.jobId === localRound?.record.jobId
    && preferLocalRound(round, localRound) ? localRound : round)
  const localIsNew = localRound !== undefined && !storedRounds.some(round => round.record.jobId === localRound.record.jobId)
  const visibleRounds = localIsNew ? [...rounds, localRound] : rounds
  const latest = visibleRounds.at(-1) ?? { record: originalRecord }
  const root = visibleRounds[0]?.record ?? originalRecord
  const { record } = latest
  const { jobId, revision, stage } = record
  const latestResult = latestDelivery(visibleRounds)
  const deliveryVersion = latestResult?.deliveryVersion
  const readOnly = !useAccess('session/prompt')
  const task = view?.jobId === jobId ? view : undefined
  const current = task !== undefined && (task.revision ?? 0) >= (revision ?? 0) ? task : undefined
  const delivered = stage === 'delivered'
  const rejected = stage === 'rejected' || current?.stage === 'rejected'
  const cancelled = stage === 'cancelled' || current?.stage === 'cancelled'
  const started = stage === 'started' || current?.stage === 'claimed' || current?.stage === 'delivering'
  const awaiting = (stage === 'submitted' || stage === 'updated') && !started && !rejected && !cancelled
  const canCancel = awaiting && current?.stage === 'pending' && !readOnly
  const canRepair = latestResult !== undefined && latestResult.deliveryVersion !== undefined
    && latestResult.deliveryVersion > 0 && (delivered || rejected || cancelled) && !readOnly
  const canChangeFeedback = awaiting && record.repair !== undefined && current?.stage === 'pending' && !readOnly
  const canEdit = awaiting && record.repair === undefined && current?.editable === true && !readOnly
  const rootJobId = root.jobId

  const rememberView = useCallback((next: RemakeEditView): void => {
    setView((previous) => {
      if (previous?.jobId !== next.jobId) return next
      const incoming = next.revision ?? 0
      const stored = previous.revision ?? 0
      if (incoming !== stored) return incoming > stored ? next : previous
      return next.stage === previous.stage || editStageOrder[next.stage] > editStageOrder[previous.stage] ? next : previous
    })
  }, [])

  useEffect(() => {
    actionController.current?.abort()
    return () => { actionController.current?.abort() }
  }, [])

  useEffect(() => {
    if (editing || !returnFocus.current) return
    returnFocus.current = false
    const target = editButton.current ?? card.current
    target?.focus({ preventScroll: true })
  }, [editing])

  useEffect(() => {
    if (stage === 'cancelled') return
    const request = new AbortController()
    let timer: ReturnType<typeof setTimeout> | undefined
    const reportError = (): void => { if (!request.signal.aborted) setViewError(true) }
    const lookup = async (attempt: number): Promise<void> => {
      try {
        const next = await loadRemakeEdit(jobId, request.signal)
        if (request.signal.aborted) return
        if (next === undefined) {
          setViewError(false)
          return
        }
        rememberView(next)
        if (next.stage === 'staging' || next.stage === 'submitting') {
          const delay = submissionRetryDelays[attempt]
          if (delay === undefined) reportError()
          else timer = setTimeout(() => { void lookup(attempt + 1) }, delay)
          return
        }
        setViewError(false)
      } catch {
        reportError()
      }
    }
    void lookup(0)
    return () => {
      clearTimeout(timer)
      request.abort()
    }
  }, [jobId, revision, stage, viewRetry, rememberView])

  let progress: 'cancelled' | 'withdrawn' | 'rejected' | 'processed' | 'stepAwaiting' | 'awaitingRepair' | 'stepProcessing' | 'repairing' | 'processing'
  if (cancelled) progress = record.repair === undefined ? 'cancelled' : 'withdrawn'
  else if (rejected) progress = 'rejected'
  else if (delivered) progress = 'processed'
  else if (awaiting) progress = record.repair === undefined ? 'stepAwaiting' : 'awaitingRepair'
  else if (started) progress = record.repair === undefined ? 'stepProcessing' : 'repairing'
  else progress = 'processing'
  let statusTone: 'neutral' | 'success' | 'info' | 'warning'
  if (rejected || cancelled) statusTone = 'neutral'
  else if (delivered) statusTone = 'success'
  else if (started) statusTone = 'info'
  else statusTone = 'warning'
  let stepState: 'done' | 'idle' | 'ongoing'
  if (delivered) stepState = 'done'
  else if (awaiting) stepState = 'idle'
  else stepState = 'ongoing'
  const mode = current?.mode ?? record.mode
  const jobRecordView = current?.revision != null && current.revision >= (revision ?? 0) ? current : undefined
  const showViewError = viewError && stage !== 'cancelled'
  const visibleReplies = node.data.replies
  const closeEditor = useCallback((): void => {
    returnFocus.current = true
    setEditing(false)
  }, [])
  const retryView = useCallback((): void => { setViewRetry(value => value + 1) }, [])
  const startEditing = useCallback((): void => {
    setSaved(false)
    setEditing(true)
  }, [])
  const closeAction = useCallback((): void => {
    setForm(null)
    setActionError(undefined)
  }, [])
  const startAction = useCallback((kind: 'repair' | 'feedback'): void => {
    setForm(kind)
    setFeedback(kind === 'feedback' ? record.repair?.feedback ?? '' : '')
    setFormJobId(jobId)
    setFormRevision(revision)
    setFormBase(latestResult?.deliveryVersion === undefined ? undefined
      : { jobId: latestResult.jobId, version: latestResult.deliveryVersion })
    setActionError(undefined)
    setActionNotice(undefined)
  }, [jobId, latestResult, record.repair?.feedback, revision])
  const startRepair = useCallback((): void => { startAction('repair') }, [startAction])
  const startFeedback = useCallback((): void => { startAction('feedback') }, [startAction])
  const handleSaved = useCallback((next: RemakeEditView): void => {
    rememberView(next)
    setSaved(true)
    closeEditor()
  }, [closeEditor, rememberView])
  const feedbackFormCurrent = form === 'feedback' && canChangeFeedback && formJobId === jobId
    && formRevision === revision
  const repairFormCurrent = form === 'repair' && canRepair && formBase !== undefined
    && formBase.jobId === latestResult.jobId && formBase.version === latestResult.deliveryVersion
  const canSubmitForm = form === 'feedback' ? feedbackFormCurrent : repairFormCurrent
  const finishAction = (): AbortController => {
    actionController.current?.abort()
    const request = new AbortController()
    actionController.current = request
    setBusy(true)
    setActionError(undefined)
    setActionNotice(undefined)
    return request
  }
  const reportActionError = (error: unknown): void => {
    if (error instanceof RemakeActionError) {
      setActionError({ kind: error.kind, ...(error.detail === undefined ? {} : { detail: error.detail }) })
      if (error.kind === 'conflict') setViewRetry(value => value + 1)
    }
    else if (error instanceof DOMException && error.name === 'AbortError') return
    else setActionError({ kind: 'failed' })
  }
  const submitFeedback = async (event: SubmitEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault()
    if (!canSubmitForm) {
      setActionError({ kind: 'conflict' })
      return
    }
    const details = feedback.trim()
    if (details === '') { setActionError({ kind: 'failed', detail: t('feedbackRequired') }); return }
    if (details.length > 2000) { setActionError({ kind: 'failed', detail: t('feedbackTooLong') }); return }
    const request = finishAction()
    try {
      if (form === 'repair') {
        if (latestResult === undefined || latestResult.deliveryVersion === undefined || latestResult.deliveryVersion < 1) {
          setActionError({ kind: 'unavailable' })
          return
        }
        const prior = repairAttempt.current
        const attempt = prior?.baseJobId === latestResult.jobId && prior.baseVersion === latestResult.deliveryVersion
          && prior.feedback === details ? prior : {
            jobId: randomUUID(), baseJobId: latestResult.jobId, baseVersion: latestResult.deliveryVersion, feedback: details,
          }
        repairAttempt.current = attempt
        const result = await requestRemakeRepair({
          baseJobId: attempt.baseJobId, jobId: attempt.jobId, deliveryVersion: attempt.baseVersion, feedback: details,
        }, request.signal)
        const nextRecord: RemakeStatusRecord = {
          jobId: result.id, mode: latestResult.mode, stage: 'submitted', revision: 1,
          repair: { rootJobId, baseJobId: latestResult.jobId, baseVersion: latestResult.deliveryVersion, feedback: details },
        }
        if (result.stage === 'pending') setLocalRound({ record: nextRecord })
        repairAttempt.current = undefined
        setForm(null)
        if (result.stage === 'pending') setActionNotice('repairSubmitted')
      } else {
        if (record.repair === undefined || record.revision === undefined) {
          setActionError({ kind: 'unavailable' })
          return
        }
        const result = await appendRemakeFeedback(jobId, record.revision, details, request.signal)
        if (result.stage === 'pending') setLocalRound({ record: {
          ...record, stage: 'updated', revision: result.revision,
          repair: { ...record.repair, feedback: details },
        } })
        setForm(null)
        setActionNotice('feedbackSaved')
      }
    } catch (error) {
      reportActionError(error)
    } finally {
      if (actionController.current === request) setBusy(false)
    }
  }
  const withdraw = async (): Promise<void> => {
    if (!canCancel) return
    const request = finishAction()
    try {
      await cancelRemake(jobId, revision, request.signal)
      const cancelledRecord: RemakeStatusRecord = {
        jobId, mode: record.mode, stage: 'cancelled',
        ...(revision === undefined ? {} : { revision }),
        ...(record.repair === undefined ? {} : { repair: record.repair }),
      }
      setLocalRound({ record: cancelledRecord })
      repairAttempt.current = undefined
      setForm(null)
      setSaved(false)
    } catch (error) {
      reportActionError(error)
    } finally {
      if (actionController.current === request) setBusy(false)
    }
  }
  const handleWithdraw = useCallback((): void => { void withdraw() }, [withdraw])

  return <section ref={card} tabIndex={-1} className={css.card} data-video-remake-status data-stage={stage}
    data-root-job-id={rootJobId} data-current-job-id={jobId}>
    <header>
      <div className={css.statusTitle}>
        <strong>{t('title')} · <span>{t(mode)}</span></strong>
        {(root.revision !== undefined || deliveryVersion !== undefined) && <span title={rootJobId}>{t('orderNumber', { number: rootJobId.slice(0, 8) })}</span>}
      </div>
      <Tag tone={statusTone}>{t(progress)}</Tag>
    </header>
    {deliveryVersion !== undefined && <p className={css.deliveryVersion}>{t('latestDelivery', { version: deliveryVersion })}</p>}
    {!rejected && !cancelled && <div className={css.stepper} role="list">
      <div className={css.step} role="listitem" data-done="true" aria-current={awaiting ? 'step' : undefined}>
        <StateDot state="done" appearance="step" size={14} />
        <span>{t('stepSubmitted')}</span>
      </div>
      <span className={css.stepLine} data-complete={started || delivered || undefined} aria-hidden />
      <div className={css.step} role="listitem" data-done={delivered || undefined}
        aria-current={!awaiting && !delivered ? 'step' : undefined}>
        <StateDot state={stepState}
          appearance={delivered || awaiting ? 'step' : 'dot'} size={14} />
        <span>{t(record.repair === undefined ? 'stepProcessing' : 'repairing')}</span>
      </div>
      <span className={css.stepLine} data-complete={delivered || undefined} aria-hidden />
      <div className={css.step} role="listitem" data-done={delivered || undefined} aria-current={delivered ? 'step' : undefined}>
        <StateDot state={delivered ? 'done' : 'idle'} appearance="step" size={14} />
        <span>{t('stepDelivered')}</span>
      </div>
    </div>}
    {!editing && (jobRecordView !== undefined || record.repair !== undefined) && <div className={css.statusDetails}>
      <div className={css.statusContent}>
        {!delivered && !cancelled && !rejected && record.repair === undefined && jobRecordView !== undefined
          && jobRecordView.stage !== 'staging' && jobRecordView.stage !== 'submitting' && jobRecordView.files.length > 0
          && <OrderMaterials view={jobRecordView} t={t} />}
        {record.repair !== undefined ? <div className={css.statusNotes}>
          <span>{t('feedbackLabel')}</span>
          <p>{record.repair.feedback}</p>
        </div> : jobRecordView !== undefined && jobRecordView.notes !== '' && <div className={css.statusNotes}>
          <span>{t('submittedNotes')}</span>
          <p>{jobRecordView.notes}</p>
        </div>}
      </div>
    </div>}
    {showViewError && <div className={css.statusNotice}>
      <p role="status">{t('editLoadFailed')}</p>
      <Button size="sm" variant="outline" onClick={retryView}>{t('editTryAgain')}</Button>
    </div>}
    {!editing && form === null && (canCancel || canRepair || canChangeFeedback) && <div className={css.statusActions}>
      {canEdit && <span className={css.editHint}>{t('beforeStart')}</span>}
      {canRepair && <Button variant="primary" size="sm" onClick={startRepair}>{t('repairAction')}</Button>}
      {canChangeFeedback && <Button variant="outline" size="sm" onClick={startFeedback}>{t('editFeedback')}</Button>}
      {canCancel && <Button variant="outline" size="sm" disabled={busy} onClick={handleWithdraw}>
        {record.repair === undefined ? t('cancelJob') : t('withdrawRepair')}
      </Button>}
      {canEdit && <Button ref={editButton} variant="primary" size="sm" disabled={busy} onClick={startEditing}>
        {t('editOrder')}
      </Button>}
    </div>}
    {editing && task !== undefined ? <RemakeEditor view={task} recordRevision={revision ?? 0}
      started={started || delivered || rejected || cancelled} {...{ readOnly, t }} onView={rememberView} onCancel={closeEditor}
      onSaved={handleSaved} /> : null}
    {form !== null && <form className={css.repairForm} aria-label={t(form === 'repair' ? 'repairAction' : 'editFeedback')}
      onSubmit={(event) => { void submitFeedback(event) }}>
      <label htmlFor={`remake-feedback-${rootJobId}`}>{t('feedbackLabel')}</label>
      <textarea id={`remake-feedback-${rootJobId}`} className={css.editInput} rows={4} maxLength={2000} required
        disabled={busy || !canSubmitForm}
        aria-describedby={`remake-feedback-hint-${rootJobId} remake-feedback-count-${rootJobId}`}
        value={feedback} onChange={(event) => { setFeedback(event.currentTarget.value); setActionError(undefined) }} />
      <p id={`remake-feedback-hint-${rootJobId}`} className={css.feedbackHint}>{t('feedbackHint')}</p>
      <span id={`remake-feedback-count-${rootJobId}`} className={css.feedbackCount}>{t('feedbackCount', { n: feedback.length })}</span>
      {!canSubmitForm && <p role="alert">{t(form === 'feedback' ? 'editLocked' : 'actionConflict')}</p>}
      {actionError !== undefined && <p role="alert">{actionErrorText(actionError, t)}</p>}
      <div className={css.statusActions}>
        <Button type="submit" variant="primary" size="sm" disabled={busy || !canSubmitForm || feedback.trim() === '' || feedback.length > 2000}>
          {form === 'repair' ? t('submitRepair') : t('saveFeedback')}
        </Button>
        <Button type="button" variant="outline" size="sm" disabled={busy} onClick={closeAction}>
          {t('closeAction')}
        </Button>
      </div>
    </form>}
    {actionError !== undefined && form === null && <p role="alert">{actionErrorText(actionError, t)}</p>}
    {saved && !editing && <p role="status">{t('editSaved')}</p>}
    {actionNotice !== undefined && awaiting && <p role="status">{t(actionNotice)}</p>}
    {visibleReplies.length > 0 && <div className={css.replyList}>
      {visibleReplies.map(reply => <div key={`${reply.jobId}/${reply.replyId}`} className={css.replyBubble}>
        <div className={css.replyBody}>
          <span className={css.replyAuthor}>{reply.sender ?? t('operatorReply')}</span>
          <span>{reply.message}</span>
        </div>
        <time className={css.replyTime} dateTime={reply.repliedAt}>{formatClock(reply.repliedAt)}</time>
      </div>)}
    </div>}
  </section>
}

/** Present the final video and keep the share path available if playback fails.
 * @param props - replayed delivery node, read acknowledgement and locale.
 * @returns the receipt at the point of delivery.
 */
export function RemakeDelivery({ node, t, sessionId, useDeliveries, seen, landed }:
  PropsRuntime<'conversation.chat.node', 'video-remake-delivery'> & PropsLocale<'videoRemake'> & InjectFace<NoticesHook & {
    sessionId: SessionId
    seen: (sessionId: SessionId, jobId: string) => Promise<void>
    landed: (jobId: string) => void
  }>) {
  const [feedback, setFeedback] = useState<'copied' | 'copyFailed' | undefined>()
  const header = useRef<HTMLElement>(null)
  const delivery = node.data
  const jobId = delivery.jobId
  const copyPath = useCallback((): void => {
    void writeClipboard(delivery.directory).then((ok) => { setFeedback(ok ? 'copied' : 'copyFailed') })
  }, [delivery.directory])
  const unread = useDeliveries(state => state.unread.find(job => job.sessionId === sessionId && job.jobId === jobId))
  const requested = useDeliveries(state => state.reveal?.sessionId === sessionId && state.reveal.jobId === jobId)
  useEffect(() => {
    if (!requested || header.current === null) return
    header.current.scrollIntoView({ block: 'nearest' })
    landed(jobId)
  }, [requested, landed, jobId])
  useEffect(() => {
    const target = header.current
    if (unread === undefined || target === null) return
    let visible = false
    const acknowledge = (): void => {
      if (visible && document.visibilityState !== 'hidden') void seen(sessionId, jobId)
    }
    const observer = new IntersectionObserver(([entry]) => {
      visible = entry?.isIntersecting === true && entry.intersectionRatio >= 0.5
      acknowledge()
    }, { threshold: 0.5 })
    observer.observe(target)
    document.addEventListener('visibilitychange', acknowledge)
    return () => {
      observer.disconnect()
      document.removeEventListener('visibilitychange', acknowledge)
    }
  }, [unread, sessionId, jobId, seen])
  return <section className={css.deliveryCard} data-video-remake-delivery={jobId}>
    <header ref={header} className={css.deliveryHeader}>
      <strong><IconCheckCircleOutlineRegular size={18} />{t('delivered')}</strong>
      <span className={css.deliveryFilename}>{delivery.filename}</span>
    </header>
    <VideoPreview key={jobId} className={css.deliveryVideo} src={previewUrl(jobId)} name={delivery.filename} compactFailure
      play={t('playPreview')} unavailable={t('previewUnavailable')} retry={t('retryPreview')} />
    <div className={css.deliveryPathRow}>
      <PathLabel path={delivery.directory} className={css.deliveryPath} />
      <div className={css.deliveryPathActions}>
        {feedback !== undefined && <span role="status" className={css.deliveryFeedback}>{t(feedback)}</span>}
        <Button variant="outline" size="sm" onClick={copyPath}>
          {t('copy')}
        </Button>
      </div>
    </div>
  </section>
}
