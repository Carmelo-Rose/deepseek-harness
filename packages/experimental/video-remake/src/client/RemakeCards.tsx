/** Session status, operator replies, and final delivery presentation for a video remake. */
import { useCallback, useEffect, useRef, useState } from 'react'
import {
  Button, IconCheckCircleOutlineRegular, PathLabel, StateDot, Tag, writeClipboard,
} from '@deepseek-ai/dsh-client-ui-primitives'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type {} from './definition.ts'
import type { NoticesHook } from './DeliveryNotices.tsx'
import { previewUrl } from './delivery-notices.ts'
import { RemakeEditor } from './RemakeEditor.tsx'
import { loadRemakeEdit } from './submit.ts'
import type { RemakeEditView } from './submit.ts'
import { VideoPreview } from './VideoPreview.tsx'
import css from './remake.module.css'

const editStageOrder: Record<RemakeEditView['stage'], number> = {
  staging: 0, submitting: 1, pending: 2, claimed: 3, delivering: 4, delivered: 5, rejected: 5,
}
const submissionRetryDelays = [250, 500, 1_000, 2_000] as const

function formatClock(iso: string): string {
  return new Date(iso).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
}

/** Present one submitted task, its three-step progress, and any operator replies.
 * @param props - replayed session node and locale.
 * @returns the task's compact status card.
 */
export function RemakeStatus({ node, t, useAccess }: PropsRuntime<'conversation.chat.node', 'video-remake-status'> & PropsLocale<'videoRemake'>) {
  const { record, replies } = node.data
  const { jobId, revision, stage } = record
  const [view, setView] = useState<RemakeEditView>()
  const [retry, setRetry] = useState(0)
  const [loadError, setLoadError] = useState<{ jobId: string; revision: number; retry: number }>()
  const [editing, setEditing] = useState(false)
  const [saved, setSaved] = useState(false)
  const returnFocus = useRef(false)
  const editButton = useRef<HTMLButtonElement>(null)
  const card = useRef<HTMLElement>(null)
  const task = view?.jobId === jobId ? view : undefined
  const current = task !== undefined && (task.revision ?? 0) >= (revision ?? 0) ? task : undefined
  const delivered = stage === 'delivered' || current?.stage === 'delivered'
  const rejected = stage === 'rejected' || current?.stage === 'rejected'
  const started = stage === 'started' || current?.stage === 'claimed' || current?.stage === 'delivering'
  const awaiting = revision !== undefined && !started && !delivered && !rejected
  const readOnly = useAccess('session/prompt') === false
  const canEdit = awaiting && current?.editable === true && !readOnly
  const showLookupError = loadError?.jobId === jobId && loadError.revision === revision && loadError.retry === retry

  const rememberView = useCallback((next: RemakeEditView): void => {
    setView(previous => {
      if (previous?.jobId !== next.jobId) return next
      const incoming = next.revision ?? 0
      const stored = previous.revision ?? 0
      if (incoming !== stored) return incoming > stored ? next : previous
      return next.stage === previous.stage || editStageOrder[next.stage] > editStageOrder[previous.stage] ? next : previous
    })
  }, [])

  useEffect(() => {
    if (revision === undefined) return
    const request = new AbortController()
    let timer: ReturnType<typeof setTimeout> | undefined
    const reportError = (): void => {
      if (!request.signal.aborted) setLoadError({ jobId, revision, retry })
    }
    const lookup = async (attempt: number): Promise<void> => {
      try {
        const next = await loadRemakeEdit(jobId, request.signal)
        if (request.signal.aborted) return
        if (next === undefined) {
          setLoadError(undefined)
          return
        }
        rememberView(next)
        // A submitted record can reach this card before the Gateway advances the job to pending.
        if (next.stage === 'staging' || next.stage === 'submitting') {
          const delay = submissionRetryDelays[attempt]
          if (delay === undefined) reportError()
          else timer = setTimeout(() => { void lookup(attempt + 1) }, delay)
          return
        }
        setLoadError(undefined)
      } catch {
        reportError()
      }
    }
    void lookup(0)
    return () => {
      clearTimeout(timer)
      request.abort()
    }
  }, [jobId, revision, stage, retry, rememberView])

  useEffect(() => {
    if (editing || !returnFocus.current) return
    returnFocus.current = false
    const target = editButton.current ?? card.current
    target?.focus({ preventScroll: true })
  }, [editing])

  function closeEditor(): void {
    returnFocus.current = true
    setEditing(false)
  }

  const progress = rejected ? 'rejected' : delivered ? 'processed' : awaiting ? 'stepAwaiting'
    : started ? 'stepProcessing' : 'processing'
  const mode = current?.mode ?? record.mode
  return <section ref={card} tabIndex={-1} className={css.card} data-video-remake-status data-stage={stage}>
    <header>
      <div className={css.statusTitle}>
        <strong>{t(mode)}</strong>
        {revision !== undefined && <span title={jobId}>{t('orderNumber', { number: jobId.slice(0, 8) })}</span>}
      </div>
      <Tag tone={rejected ? 'neutral' : delivered ? 'success' : started ? 'info' : 'warning'}>{t(progress)}</Tag>
    </header>
    {!rejected && <div className={css.stepper} role="list">
      <div className={css.step} role="listitem" data-done="true" aria-current={awaiting ? 'step' : undefined}>
        <StateDot state="done" appearance="step" size={14} />
        <span>{t('stepSubmitted')}</span>
      </div>
      <span className={css.stepLine} aria-hidden />
      <div className={css.step} role="listitem" data-done={delivered || undefined}
        aria-current={!awaiting && !delivered ? 'step' : undefined}>
        <StateDot state={delivered ? 'done' : awaiting ? 'idle' : 'ongoing'}
          appearance={delivered || awaiting ? 'step' : 'dot'} size={14} />
        <span>{t('stepProcessing')}</span>
      </div>
      <span className={css.stepLine} aria-hidden />
      <div className={css.step} role="listitem" data-done={delivered || undefined} aria-current={delivered ? 'step' : undefined}>
        <StateDot state={delivered ? 'done' : 'idle'} appearance="step" size={14} />
        <span>{t('stepDelivered')}</span>
      </div>
    </div>}
    {editing && task !== undefined ? <RemakeEditor view={task} recordRevision={revision ?? 0}
      started={started || delivered || rejected} {...{ readOnly, t }} onView={rememberView} onCancel={closeEditor}
      onSaved={(next) => {
        rememberView(next)
        setSaved(true)
        closeEditor()
      }} /> : current !== undefined && current.revision != null && !rejected && <div className={css.statusDetails}>
      <div className={css.statusContent}>
        {current.notes !== '' && <div className={css.statusNotes}>
          <span>{t('submittedNotes')}</span>
          <p>{current.notes}</p>
        </div>}
        {!delivered && current.files.length > 0 && <ul className={css.statusFiles} aria-label={t('materials')}>
          {current.files.map((file, index) => <li key={`${file.role}/${index}`}>{file.name}</li>)}
        </ul>}
      </div>
      {canEdit && <Button ref={editButton} variant="primary" size="sm" onClick={() => {
        setSaved(false)
        setEditing(true)
      }}>{t('editOrder')}</Button>}
    </div>}
    {showLookupError && <div className={css.statusNotice}>
      <p role="status">{t('editLoadFailed')}</p>
      <Button size="sm" variant="outline" onClick={() => { setRetry(value => value + 1) }}>{t('editTryAgain')}</Button>
    </div>}
    {saved && !editing && <p role="status">{t('editSaved')}</p>}
    {replies.length > 0 && <div className={css.replyList}>
      {replies.map(reply => <div key={reply.replyId} className={css.replyBubble}>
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
        <Button variant="outline" size="sm" onClick={() => { void writeClipboard(delivery.directory).then((ok) => { setFeedback(ok ? 'copied' : 'copyFailed') }) }}>
          {t('copy')}
        </Button>
      </div>
    </div>
  </section>
}
