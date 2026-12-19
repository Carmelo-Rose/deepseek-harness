/** Operator controls for a single video remake task. */
import { useCallback, useEffect, useRef, useState } from 'react'
import type { ChangeEvent, KeyboardEvent } from 'react'
import {
  Button, IconChevronDownOutlineRegular, IconCopyOutlineRegular, IconImageOutlineRegular,
  IconUserOutlineRegular, ImageLightbox, Input, Tag, writeClipboard,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { ObservableSnapshot } from '@deepseek-ai/dsh-client-store'
import type {} from './operator-definition.ts'
import { matchesOperatorFilter, type OperatorFilter } from './operator-workspace.ts'
import { VideoPreview } from './VideoPreview.tsx'
import { OperatorFolderAction } from './OperatorFolderAction.tsx'
import css from './operator-card.module.css'

const roleLabel = { source: 'source', product: 'productImage', person: 'personImage' } as const
type DeliveryFeedback = 'delivering' | 'awaitingUpdate' | 'taskUnavailable' | 'deliveryFailed'
type ReplyFeedback = 'replySent' | 'replyUnavailable' | 'replyFailed'
type RejectionFeedback = 'rejecting' | 'rejectAccepted' | 'rejectFailed'
type OperatorStatus = 'rejected' | 'delivered' | 'waiting' | 'prepared' | 'ready' | 'started' | 'repairing' | 'awaitingStart' | 'awaitingRepair'

function formatClock(iso: string): string {
  return new Date(iso).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
}

function TenantHeading({ taskUrl, submitter, tenantName, label }: {
  readonly taskUrl: string | undefined
  readonly submitter: string
  readonly tenantName: string | undefined
  readonly label: string
}) {
  const [displayName, setDisplayName] = useState<string>()
  useEffect(() => {
    if (taskUrl === undefined || (tenantName !== undefined && tenantName !== submitter)) return
    const request = new AbortController()
    void fetch(taskUrl, { signal: request.signal }).then(async (response) => {
      if (!response.ok) return
      const job: unknown = await response.json()
      if (!request.signal.aborted && typeof job === 'object' && job !== null && 'tenantDisplayName' in job
        && typeof job.tenantDisplayName === 'string' && job.tenantDisplayName.trim() !== '') {
        setDisplayName(job.tenantDisplayName)
      }
    }).catch(() => { /* The saved account label remains visible if lookup fails. */ })
    return () => { request.abort() }
  }, [taskUrl, submitter, tenantName])
  const tenant = displayName ?? tenantName ?? submitter
  return <span className={css.identity}>
    <span className={css.meta}>{label}</span>
    <strong className={css.tenantName}>{tenant}</strong>
    {tenant !== submitter && <span className={css.meta}>{submitter}</span>}
  </span>
}

function ImageTile({ src, role, name, previewLabel, index, onOpen }: {
  src: string
  role: 'product' | 'person'
  name: string
  previewLabel: string
  index: number
  onOpen: (index: number) => void
}) {
  const [broken, setBroken] = useState(false)
  const Fallback = role === 'person' ? IconUserOutlineRegular : IconImageOutlineRegular
  return <button type="button" className={css.thumbButton} aria-label={previewLabel} onClick={() => { onOpen(index) }}>
    {broken
      ? <span className={css.thumbFallback}><Fallback size={20} aria-hidden /></span>
      : <img src={src} alt={name} loading="lazy" onError={() => { setBroken(true) }} />}
  </button>
}

function MediaName({ waiting, url, name }: { waiting: boolean; url: string; name: string }) {
  return waiting
    ? <span className={css.mediaLabel}>{name}</span>
    : <a className={css.mediaLink} href={url} target="_blank" rel="noreferrer">{name}</a>
}

/** Review the request, lock its revision, and deliver the finished video.
 * @param props - replayed task state, active session filter, and locale.
 * @returns a task card hidden only when filtered out by the daily footer bar.
 */
export function OperatorCard({ node, t, useFilter }: PropsRuntime<'conversation.chat.node', 'video-remake-operator'>
  & PropsLocale<'videoRemakeOperator'>
  & InjectFace<{ hooks: { filter: ObservableSnapshot<OperatorFilter> } }>) {
  const { task, delivery, rejected, replies } = node.data
  const filter = useFilter(value => value)
  const [copyFeedback, setCopyFeedback] = useState<'copied' | 'copyFailed'>()
  const [startedRevision, setStartedRevision] = useState<number>()
  const [startBusy, setStartBusy] = useState(false)
  const [startFeedback, setStartFeedback] = useState<{ revision: number; kind: 'startFailed' | 'startChanged' }>()
  const [eraseBackend, setEraseBackend] = useState<'server' | 'local'>('server')
  const [deliveryFeedback, setDeliveryFeedback] = useState<DeliveryFeedback>()
  const [confirmReject, setConfirmReject] = useState(false)
  const [rejectionFeedback, setRejectionFeedback] = useState<RejectionFeedback>()
  const [replyOpen, setReplyOpen] = useState(false)
  const [replyDraft, setReplyDraft] = useState('')
  const [replyBusy, setReplyBusy] = useState(false)
  const [replyFeedback, setReplyFeedback] = useState<ReplyFeedback>()
  const [lightbox, setLightbox] = useState<{ index: number; revision: number | undefined }>()
  const lightboxIndex = lightbox !== undefined && lightbox.revision === task.revision ? lightbox.index : null
  const cancelled = node.data.cancelled === true
  const settled = delivery !== undefined || rejected === true || cancelled
  const [probedJob, setProbedJob] = useState<{ revision: number | undefined; prepared: boolean; started: boolean }>()
  useEffect(() => {
    if (settled || task.stage === 'waiting') return
    const request = new AbortController()
    let timer: ReturnType<typeof setTimeout> | undefined
    const refresh = async (): Promise<void> => {
      try {
        const response = await fetch(`api/video-remake/jobs/${encodeURIComponent(task.jobId)}`, { signal: request.signal })
        if (response.ok) {
          const result: unknown = await response.json()
          if (!request.signal.aborted && typeof result === 'object' && result !== null
            && 'deliveryPrepared' in result && typeof result.deliveryPrepared === 'boolean'
            && (task.revision === undefined || ('revision' in result && result.revision === task.revision))) {
            const stage = 'stage' in result ? result.stage : undefined
            setProbedJob({
              revision: task.revision, prepared: result.deliveryPrepared,
              started: stage === 'claimed' || stage === 'delivering' || stage === 'delivered',
            })
          }
        }
      } catch (error) {
        if (!request.signal.aborted) console.warn('video-remake: could not refresh delivery status', error)
      } finally {
        if (!request.signal.aborted) timer = setTimeout(() => { void refresh() }, 15_000)
      }
    }
    void refresh()
    return () => { request.abort(); clearTimeout(timer) }
  }, [settled, task.jobId, task.stage, task.revision])
  const [toggleState, setToggleState] = useState({ settled, open: !settled })
  const expanded = toggleState.settled === settled ? toggleState.open : !settled
  const pending = useRef<AbortController | undefined>(undefined)
  const replyRequest = useRef<AbortController | undefined>(undefined)
  useEffect(() => () => {
    pending.current?.abort()
    replyRequest.current?.abort()
  }, [])

  const endpoint = `api/video-remake/jobs/${encodeURIComponent(task.jobId)}`
  const waiting = task.stage === 'waiting'
  const revision = task.revision
  const probe = probedJob !== undefined && probedJob.revision === revision ? probedJob : undefined
  const started = task.started === true || (revision !== undefined && (startedRevision === revision || probe?.started === true))
  const canDeliver = !waiting && (revision === undefined || started)
  let status: OperatorStatus
  if (rejected === true) status = 'rejected'
  else if (delivery !== undefined) status = 'delivered'
  else if (waiting) status = 'waiting'
  else if (canDeliver && probe?.prepared === true) status = 'prepared'
  else if (revision === undefined) status = 'ready'
  else if (started) status = task.repair === undefined ? 'started' : 'repairing'
  else status = task.repair === undefined ? 'awaitingStart' : 'awaitingRepair'
  let shownStatus: OperatorStatus | 'cancelled' | 'withdrawn' = status
  if (cancelled) shownStatus = task.repair === undefined ? 'cancelled' : 'withdrawn'
  let statusTone: 'success' | 'warning' | 'neutral'
  if (shownStatus === 'delivered' || shownStatus === 'prepared') statusTone = 'success'
  else if (shownStatus === 'ready' || shownStatus === 'awaitingStart' || shownStatus === 'awaitingRepair') statusTone = 'warning'
  else statusTone = 'neutral'
  const deliveryBusy = deliveryFeedback === 'delivering' || deliveryFeedback === 'awaitingUpdate'
  const rejectionBusy = rejectionFeedback === 'rejecting' || rejectionFeedback === 'rejectAccepted'

  const indexedFiles = task.files.map((file, index) => ({
    file,
    label: task.repair !== undefined && index === task.files.length - 1 && file.role === 'source'
      ? 'repairBaseVideo' as const : roleLabel[file.role],
    url: `${endpoint}/files/${index}?inline=1${revision === undefined ? '' : `&revision=${revision}`}`,
  }))
  const videos = indexedFiles.filter(entry => entry.file.role === 'source')
  const images = indexedFiles.filter((entry): entry is typeof entry & { file: { role: 'product' | 'person' } } =>
    entry.file.role === 'product' || entry.file.role === 'person')

  const submitDelivery = async (): Promise<void> => {
    if (pending.current !== undefined || settled || !canDeliver || confirmReject || rejectionBusy) return
    const request = new AbortController()
    pending.current = request
    setDeliveryFeedback('delivering')
    try {
      if (revision === undefined) {
        const claim = await fetch(endpoint + '/claim', { method: 'POST', signal: request.signal })
        if (!claim.ok) { setDeliveryFeedback('deliveryFailed'); return }
      }
      const response = await fetch(`${endpoint}/deliver`, {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({}), signal: request.signal,
      })
      let feedback: DeliveryFeedback
      if (response.ok) feedback = 'awaitingUpdate'
      else if (response.status === 404) feedback = 'taskUnavailable'
      else feedback = 'deliveryFailed'
      setDeliveryFeedback(feedback)
    } catch {
      if (!request.signal.aborted) setDeliveryFeedback('deliveryFailed')
    } finally {
      pending.current = undefined
    }
  }

  const rejectTask = async (): Promise<void> => {
    if (pending.current !== undefined || settled || deliveryBusy || rejectionBusy || replyRequest.current !== undefined) return
    const request = new AbortController()
    pending.current = request
    setConfirmReject(false)
    setRejectionFeedback('rejecting')
    try {
      const response = await fetch(endpoint + '/reject', {
        method: 'POST', signal: request.signal,
        ...(revision === undefined ? {} : {
          headers: { 'content-type': 'application/json' }, body: JSON.stringify({ revision }),
        }),
      })
      setRejectionFeedback(response.ok ? 'rejectAccepted' : 'rejectFailed')
    } catch {
      if (!request.signal.aborted) setRejectionFeedback('rejectFailed')
    } finally {
      pending.current = undefined
    }
  }

  const submitReply = async (): Promise<void> => {
    const message = replyDraft.trim()
    if (replyBusy || message === '') return
    const request = new AbortController()
    replyRequest.current = request
    setReplyBusy(true)
    setReplyFeedback(undefined)
    try {
      const response = await fetch(`${endpoint}/reply`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ message }),
        signal: request.signal,
      })
      if (response.ok) {
        setReplyDraft('')
        setReplyOpen(false)
        setReplyFeedback('replySent')
      } else {
        setReplyFeedback(response.status === 404 || response.status === 501 ? 'replyUnavailable' : 'replyFailed')
      }
    } catch {
      if (!request.signal.aborted) setReplyFeedback('replyFailed')
    } finally {
      replyRequest.current = undefined
      setReplyBusy(false)
    }
  }

  const copyTask = async (): Promise<void> => {
    const text = t(task.tenantName === undefined ? 'prompt' : 'tenantPrompt', {
      jobId: task.jobId, mode: t(task.mode), manifest: task.requestManifest ?? `${task.workDirectory}\\request.json`,
      deliveryManifest: task.deliveryManifest ?? `${task.workDirectory}\\delivery.json`,
      tenant: task.tenantName ?? '', delivery: task.deliveryDirectory,
    })
    const backendInstruction = t(eraseBackend === 'server' ? 'eraseServerPrompt' : 'eraseLocalPrompt')
    const repairInstruction = task.repair === undefined ? '' : '\n\n' + t('repairPrompt') + '\n\n' + t('repairRequestData', {
      requestData: JSON.stringify({
        rootJobId: task.repair.rootJobId,
        baseJobId: task.repair.baseJobId,
        baseVersion: task.repair.baseVersion,
        feedback: task.repair.feedback,
      }, null, 2),
    })
    const copied = await writeClipboard(text + repairInstruction + '\n\n' + backendInstruction)
    setCopyFeedback(copied ? 'copied' : 'copyFailed')
  }

  const startTask = async (): Promise<void> => {
    if (revision === undefined || waiting || started || settled || pending.current !== undefined || confirmReject) return
    const request = new AbortController()
    pending.current = request
    setStartBusy(true)
    setStartFeedback(undefined)
    try {
      const response = await fetch(endpoint + '/claim', {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ revision }), signal: request.signal,
      })
      if (!response.ok) {
        setStartFeedback({ revision, kind: response.status === 409 ? 'startChanged' : 'startFailed' })
        return
      }
      const result: unknown = await response.json()
      if (typeof result !== 'object' || result === null || !('revision' in result) || result.revision !== revision
        || !('stage' in result) || result.stage !== 'claimed') {
        setStartFeedback({ revision, kind: 'startFailed' })
        return
      }
      if (request.signal.aborted) return
      setStartedRevision(revision)
      await copyTask()
    } catch {
      if (!request.signal.aborted) setStartFeedback({ revision, kind: 'startFailed' })
    } finally {
      pending.current = undefined
      if (!request.signal.aborted) setStartBusy(false)
    }
  }

  const handleStart = useCallback((): void => { void startTask() }, [startTask])
  const handleDeliver = useCallback((): void => { void submitDelivery() }, [submitDelivery])
  const chooseServerBackend = useCallback((): void => {
    setEraseBackend('server')
    setCopyFeedback(undefined)
  }, [])
  const chooseLocalBackend = useCallback((): void => {
    setEraseBackend('local')
    setCopyFeedback(undefined)
  }, [])
  const handleCopy = useCallback((): void => { void copyTask() }, [copyTask])
  const toggleReply = useCallback((): void => {
    setReplyOpen(open => !open)
    setReplyFeedback(undefined)
  }, [])
  const cancelReject = useCallback((): void => { setConfirmReject(false) }, [])
  const handleReject = useCallback((): void => { void rejectTask() }, [rejectTask])
  const openReject = useCallback((): void => {
    setConfirmReject(true)
    setReplyOpen(false)
    setRejectionFeedback(undefined)
  }, [])
  const changeReplyDraft = useCallback((event: ChangeEvent<HTMLInputElement>): void => {
    setReplyDraft(event.currentTarget.value)
  }, [])
  const submitReplyOnEnter = useCallback((event: KeyboardEvent<HTMLInputElement>): void => {
    if (event.key === 'Enter' && !event.nativeEvent.isComposing) void submitReply()
  }, [submitReply])
  const handleReply = useCallback((): void => { void submitReply() }, [submitReply])
  const closeReply = useCallback((): void => { setReplyOpen(false) }, [])
  const openImage = useCallback((index: number): void => {
    setLightbox({ index, revision })
  }, [revision])
  const closeLightbox = useCallback((): void => { setLightbox(undefined) }, [])
  const prevImage = useCallback((): void => {
    if (lightboxIndex === null) return
    setLightbox({ index: (lightboxIndex - 1 + images.length) % images.length, revision })
  }, [images.length, lightboxIndex, revision])
  const nextImage = useCallback((): void => {
    if (lightboxIndex === null) return
    setLightbox({ index: (lightboxIndex + 1) % images.length, revision })
  }, [images.length, lightboxIndex, revision])
  const selectThumbnail = useCallback((index: number): void => {
    setLightbox({ index, revision })
  }, [revision])
  const currentLightbox = lightboxIndex !== null && !waiting ? images[lightboxIndex] : undefined
  if (!matchesOperatorFilter(filter, delivery !== undefined, rejected, cancelled)) return null
  let startLabel: 'startingTask' | 'startTask' | 'startRepair'
  if (startBusy) startLabel = 'startingTask'
  else if (task.repair === undefined) startLabel = 'startTask'
  else startLabel = 'startRepair'
  const deliverLabel = status === 'prepared' ? 'deliverPrepared' : 'deliver'

  return <section className={css.card} aria-label={t('task')} data-video-remake-operator={task.jobId} data-stage={shownStatus}
    data-pending={settled ? undefined : ''}>
    <details key={settled ? 'settled' : 'active'} open={expanded}>
      <summary className={css.summary} onClick={(event) => {
        event.preventDefault()
        setToggleState({ settled, open: !expanded })
      }}>
        <span className={css.heading}>
          <span className={css.titleRow}>
            <TenantHeading key={task.jobId} taskUrl={waiting ? undefined : endpoint}
              submitter={task.submitter} tenantName={task.tenantName} label={t('tenantLabel')} />
            <Tag tone="neutral">{t(task.mode)}</Tag>
            <time className={css.meta} dateTime={task.submittedAt}>{formatClock(task.submittedAt)}</time>
          </span>
          {delivery !== undefined && !expanded && <span className={css.collapsedFile}>{delivery.filename}</span>}
        </span>
        <span className={css.summaryEnd}>
          <span data-stage={shownStatus}><Tag tone={statusTone}>{t(shownStatus)}</Tag></span>
          <IconChevronDownOutlineRegular size={14} className={css.chevron} aria-hidden />
        </span>
      </summary>

      <div className={css.content}>
        <div className={css.mediaGrid}>
          {videos.map(({ file, url, label }) => <div key={url} className={css.videoTile}>
            <div className={css.thumbFrame}>
              <span className={css.roleBadge}>{t(label)}</span>
              {waiting || !expanded
                ? <span className={css.thumbFallback} />
                : <VideoPreview key={url} className={css.sourcePreview} src={url} name={file.name}
                  play={t('playVideo')} unavailable={t('videoUnavailable')} retry={t('retryVideo')} />}
            </div>
            <MediaName waiting={waiting} url={url} name={file.name} />
          </div>)}

          {images.map(({ file, url }, imageIndex) => <div key={url} className={css.imageTile}>
            <div className={css.thumbFrame}>
              {waiting
                ? <span className={css.thumbFallback}><IconImageOutlineRegular size={20} aria-hidden /></span>
                : <ImageTile src={url} role={file.role} name={file.name} index={imageIndex}
                  previewLabel={t('previewImage', { name: file.name })}
                  onOpen={openImage} />}
              <span className={css.roleBadge}>{t(roleLabel[file.role])}</span>
            </div>
            <MediaName waiting={waiting} url={url} name={file.name} />
          </div>)}
        </div>

        <div className={css.controls}>
          {!settled && <div className={css.primaryAction}>
            {revision !== undefined && !started
              ? <Button variant="primary" disabled={waiting || startBusy || confirmReject || rejectionBusy}
                onClick={handleStart}>{t(startLabel)}</Button>
              : <Button variant="primary" disabled={!canDeliver || startBusy || deliveryBusy || confirmReject || rejectionBusy}
                onClick={handleDeliver}>{t(deliverLabel)}</Button>}
            {!started && startFeedback !== undefined && startFeedback.revision === revision
              && <span role="status" className={css.meta}>{t(startFeedback.kind)}</span>}
            {deliveryFeedback !== undefined && <span role="status" className={css.meta}>{t(deliveryFeedback)}</span>}
          </div>}
          {task.repair !== undefined && <div className={css.repairDetails}>
            <span className={css.repairTitle}>{t('repairDetails')}</span>
            <p>{t('repairTarget', { rootJobId: task.repair.rootJobId, baseJobId: task.repair.baseJobId,
              baseVersion: task.repair.baseVersion })}</p>
            <p className={css.notes}>{task.repair.feedback}</p>
          </div>}
          {task.notes !== '' && <div className={css.noteGroup}>
            <span>{t('notesLabel')}</span>
            <p className={css.notes}>{task.notes}</p>
          </div>}
          <div className={css.paths} key={revision ?? 'legacy'}>
            <OperatorFolderAction endpoint={endpoint} revision={revision} kind="materials"
              label={t('workDirectory')} path={task.workDirectory} disabled={waiting} t={t} />
            {(delivery !== undefined || task.deliveryDirectory !== task.workDirectory) && <OperatorFolderAction
              endpoint={endpoint} revision={revision} kind="delivery" label={t('deliveryDirectory')}
              path={delivery?.directory ?? task.deliveryDirectory} disabled={waiting && delivery === undefined} t={t} />}
            {waiting && !settled && <div className={css.waitingHint}>{t('waitingHint')}</div>}
          </div>
          {rejected !== true && !cancelled && <div className={css.tools}>
            <div className={css.actions}>
              <span className={css.meta}>{t('eraseBackend')}</span>
              <Button variant={eraseBackend === 'server' ? 'primary' : 'outline'} size="sm" disabled={startBusy}
                aria-pressed={eraseBackend === 'server'} onClick={chooseServerBackend}>
                {t('eraseServer')}
              </Button>
              <Button variant={eraseBackend === 'local' ? 'primary' : 'outline'} size="sm" disabled={startBusy}
                aria-pressed={eraseBackend === 'local'} onClick={chooseLocalBackend}>
                {t('eraseLocal')}
              </Button>
            </div>
            {(revision === undefined || started) && <div className={css.actions}>
              <Button variant="outline" size="sm" disabled={waiting || startBusy}
                icon={<IconCopyOutlineRegular size={16} />} onClick={handleCopy}>
                {t(copyFeedback === 'copyFailed' ? 'retryCopyTask' : 'copyTask')}
              </Button>
              {copyFeedback !== undefined && <span role="status" className={css.meta}>{t(copyFeedback)}</span>}
            </div>}
          </div>}
          {rejected !== true && !cancelled && <div className={css.footer}>
            <Button variant="ghost" size="sm" disabled={waiting || rejectionBusy || confirmReject}
              onClick={toggleReply}>{t('reply')}</Button>
            {!settled && (confirmReject
              ? <div className={css.actions}>
                <span className={css.meta}>{t('rejectHint')}</span>
                <Button variant="ghost" size="sm" onClick={cancelReject}>{t('cancelReply')}</Button>
                <Button variant="outline" size="sm" disabled={replyBusy}
                  onClick={handleReject}>{t('confirmReject')}</Button>
              </div>
              : <Button variant="ghost" size="sm" disabled={startBusy || deliveryBusy || rejectionBusy || replyBusy}
                onClick={openReject}>{t('reject')}</Button>)}
            {replyFeedback !== undefined && <span role="status" className={css.meta}>{t(replyFeedback)}</span>}
            {rejectionFeedback !== undefined && <span role="status" className={css.meta}>{t(rejectionFeedback)}</span>}
          </div>}
        </div>
      </div>

      {delivery !== undefined && <p className={css.resultFile}>{delivery.filename}</p>}
      {delivery?.deliveryVersion !== undefined && <p className={css.resultFile}>
        {t('deliveredVersion', { version: delivery.deliveryVersion })}
      </p>}
      <div className={css.conversation}>
        {replies.length > 0 && <div className={css.replies}>
          {replies.map(reply => <div key={reply.replyId} className={css.replyItem}>
            <span>{reply.message}</span>
            <time className={css.meta} dateTime={reply.repliedAt}>{formatClock(reply.repliedAt)}</time>
          </div>)}
        </div>}

        {replyOpen && rejected !== true && !cancelled && <div className={css.replyForm}>
          <Input aria-label={t('reply')} placeholder={t('replyPlaceholder')} value={replyDraft} disabled={replyBusy}
            className={css.replyInput}
            onChange={changeReplyDraft}
            onKeyDown={submitReplyOnEnter} />
          <Button variant="primary" size="sm" disabled={replyBusy || replyDraft.trim() === ''}
            onClick={handleReply}>{t(replyBusy ? 'sendingReply' : 'sendReply')}</Button>
          <Button variant="ghost" size="sm" disabled={replyBusy} onClick={closeReply}>{t('cancelReply')}</Button>
        </div>}

      </div>
    </details>

    {currentLightbox !== undefined && lightboxIndex !== null && <ImageLightbox
      src={currentLightbox.url}
      alt={currentLightbox.file.name}
      onClose={closeLightbox}
      onPrev={prevImage}
      onNext={nextImage}
      {...(images.length > 1 ? { thumbnails: images.map(item => ({ src: item.url, label: item.file.name })) } : {})}
      thumbnailIndex={lightboxIndex}
      onSelectThumbnail={selectThumbnail}
      labels={{
        dialog: t('lightboxDialog'),
        title: `${t(roleLabel[currentLightbox.file.role])} · ${currentLightbox.file.name}`,
        close: t('lightboxClose'),
        prev: t('lightboxPrev'),
        next: t('lightboxNext'),
        failed: t('lightboxFailed'),
        position: t('lightboxPosition', { current: lightboxIndex + 1, total: images.length }),
      }}
    />}
  </section>
}
