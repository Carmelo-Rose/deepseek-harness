/** Operator controls for a single waiting, ready, or delivered video remake task. */
import { useEffect, useRef, useState } from 'react'
import {
  Button, IconCheckOutlineRegular, IconChevronDownOutlineRegular, IconCopyOutlineRegular,
  IconImageOutlineRegular, IconUserOutlineRegular, ImageLightbox, Input, PathLabel, Tag, Tooltip,
  useClipboardCopy, writeClipboard,
} from '@deepseek-ai/dsh-client-ui-primitives'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type { ObservableSnapshot } from '@deepseek-ai/dsh-client-store'
import type {} from './operator-definition.ts'
import { matchesOperatorFilter, type OperatorFilter } from './operator-workspace.ts'
import css from './operator-card.module.css'

const roleLabel = { source: 'source', product: 'productImage', person: 'personImage' } as const
type DeliveryFeedback = 'delivering' | 'awaitingUpdate' | 'taskUnavailable' | 'deliveryFailed'
type ReplyFeedback = 'replySent' | 'replyUnavailable' | 'replyFailed'

function formatClock(iso: string): string {
  return new Date(iso).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
}

function ImageTile({ src, role, name, previewLabel, onOpen }: {
  src: string
  role: 'product' | 'person'
  name: string
  previewLabel: string
  onOpen: () => void
}) {
  const [broken, setBroken] = useState(false)
  const Fallback = role === 'person' ? IconUserOutlineRegular : IconImageOutlineRegular
  return <button type="button" className={css.thumbButton} aria-label={previewLabel} onClick={onOpen}>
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

function PathStrip({ label, path, copyLabel, copiedLabel }: {
  label: string
  path: string
  copyLabel: string
  copiedLabel: string
}) {
  const { copied, onCopy } = useClipboardCopy(path)
  return <div className={css.pathRow}>
    <span className={css.pathKind}>{label}</span>
    <PathLabel path={path} className={css.pathText} />
    <Tooltip label={copied ? copiedLabel : copyLabel} portal side="top">
      <Button variant="ghost" size="sm" className={css.copyBtn} aria-label={copyLabel} onClick={onCopy}
        icon={copied ? <IconCheckOutlineRegular size={14} /> : <IconCopyOutlineRegular size={14} />} />
    </Tooltip>
  </div>
}

/** Show received files with previews, compact path copy, optional reply, and delivery action.
 * @param props - replayed task state, active session filter, and locale.
 * @returns a task card hidden only when filtered out by the daily footer bar.
 */
export function OperatorCard({ node, t, useFilter }: PropsRuntime<'conversation.chat.node', 'video-remake-operator'>
  & PropsLocale<'videoRemakeOperator'>
  & InjectFace<{ hooks: { filter: ObservableSnapshot<OperatorFilter> } }>) {
  const { task, delivery, replies } = node.data
  const filter = useFilter(value => value)
  const [copyFeedback, setCopyFeedback] = useState<'copied' | 'copyFailed'>()
  const [deliveryFeedback, setDeliveryFeedback] = useState<DeliveryFeedback>()
  const [replyOpen, setReplyOpen] = useState(false)
  const [replyDraft, setReplyDraft] = useState('')
  const [replyBusy, setReplyBusy] = useState(false)
  const [replyFeedback, setReplyFeedback] = useState<ReplyFeedback>()
  const [playingSource, setPlayingSource] = useState<number | null>(null)
  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null)
  const settled = delivery !== undefined
  const [toggleState, setToggleState] = useState({ settled, open: !settled })
  const expanded = toggleState.settled === settled ? toggleState.open : !settled
  const pending = useRef<AbortController>()
  const replyRequest = useRef<AbortController>()
  useEffect(() => () => {
    pending.current?.abort()
    replyRequest.current?.abort()
  }, [])
  if (!matchesOperatorFilter(filter, delivery !== undefined)) return null

  const endpoint = `api/video-remake/jobs/${encodeURIComponent(task.jobId)}`
  const waiting = task.stage === 'waiting'
  const status = delivery === undefined ? task.stage : 'delivered'
  const statusTone = status === 'delivered' ? 'success' : status === 'ready' ? 'warning' : 'neutral'

  const indexedFiles = task.files.map((file, index) => ({
    file, index, url: `${endpoint}/files/${index}?inline=1`,
  }))
  const videos = indexedFiles.filter(entry => entry.file.role === 'source')
  const images = indexedFiles.filter((entry): entry is typeof entry & { file: { role: 'product' | 'person' } } =>
    entry.file.role === 'product' || entry.file.role === 'person')

  const submitDelivery = async (): Promise<void> => {
    if (pending.current !== undefined || delivery !== undefined) return
    const request = new AbortController()
    pending.current = request
    setDeliveryFeedback('delivering')
    try {
      const claim = await fetch(`${endpoint}/claim`, { method: 'POST', signal: request.signal })
      if (!claim.ok) { setDeliveryFeedback('deliveryFailed'); return }
      const response = await fetch(`${endpoint}/deliver`, {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({}), signal: request.signal,
      })
      setDeliveryFeedback(response.ok ? 'awaitingUpdate'
        : response.status === 404 ? 'taskUnavailable' : 'deliveryFailed')
    } catch {
      if (!request.signal.aborted) setDeliveryFeedback('deliveryFailed')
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

  const copyTask = (): void => {
    const text = t(task.tenantName === undefined ? 'prompt' : 'tenantPrompt', {
      jobId: task.jobId, mode: t(task.mode), manifest: task.requestManifest ?? `${task.workDirectory}\\request.json`,
      deliveryManifest: task.deliveryManifest ?? `${task.workDirectory}\\delivery.json`,
      tenant: task.tenantName ?? '', delivery: task.deliveryDirectory,
    })
    void writeClipboard(text).then((ok) => { setCopyFeedback(ok ? 'copied' : 'copyFailed') })
  }

  const currentLightbox = lightboxIndex !== null && !waiting ? images[lightboxIndex] : undefined
  const activeVideo = playingSource !== null && !waiting ? videos.find(item => item.index === playingSource) : undefined

  return <section className={css.card} aria-label={t('task')} data-video-remake-operator={task.jobId} data-stage={status}>
    <details key={settled ? 'delivered' : 'active'} open={expanded}>
      <summary className={css.summary} onClick={(event) => {
        event.preventDefault()
        setToggleState({ settled, open: !expanded })
      }}>
        <span className={css.heading}>
          <span className={css.titleRow}>
            <strong>{task.submitter}</strong>
            <Tag tone="neutral">{t(task.mode)}</Tag>
            <time className={css.meta} dateTime={task.submittedAt}>{formatClock(task.submittedAt)}</time>
          </span>
          {delivery !== undefined && !expanded && <span className={css.collapsedFile}>{delivery.filename}</span>}
        </span>
        <span className={css.summaryEnd}>
          <span data-stage={status}><Tag tone={statusTone}>{t(status)}</Tag></span>
          <IconChevronDownOutlineRegular size={14} className={css.chevron} aria-hidden />
        </span>
      </summary>

      <div className={css.content}>
        {task.notes !== '' && <p className={css.notes}>{task.notes}</p>}

        <div className={css.mediaGrid}>
          {videos.map(({ file, index, url }) => <div key={`${file.role}/${index}`} className={css.videoTile}>
            <div className={css.tileHead}>
              <Tag tone="info">{t(roleLabel[file.role])}</Tag>
              <Button size="sm" variant="outline" disabled={waiting}
                onClick={() => { setPlayingSource(current => current === index ? null : index) }}>
                {t(playingSource === index ? 'closeVideo' : 'playVideo')}
              </Button>
            </div>
            <MediaName waiting={waiting} url={url} name={file.name} />
          </div>)}

          {images.map(({ file, index, url }, imageIndex) => <div key={`${file.role}/${index}`} className={css.imageTile}>
            <div className={css.thumbFrame}>
              {waiting
                ? <span className={css.thumbFallback}><IconImageOutlineRegular size={20} aria-hidden /></span>
                : <ImageTile src={url} role={file.role} name={file.name}
                  previewLabel={t('previewImage', { name: file.name })}
                  onOpen={() => { setLightboxIndex(imageIndex) }} />}
              <span className={css.roleBadge}>{t(roleLabel[file.role])}</span>
            </div>
            <MediaName waiting={waiting} url={url} name={file.name} />
          </div>)}
        </div>

        {activeVideo !== undefined && <video className={css.inlineVideo} src={activeVideo.url} controls playsInline />}

        <div className={css.paths}>
          <PathStrip label={t('workDirectory')} path={task.workDirectory} copyLabel={t('copyPath')} copiedLabel={t('pathCopied')} />
          {delivery === undefined
            ? (waiting
              ? <div className={css.waitingHint}>{t('waitingHint')}</div>
              : task.deliveryDirectory !== task.workDirectory && <PathStrip
                label={t('deliveryDirectory')} path={task.deliveryDirectory} copyLabel={t('copyPath')} copiedLabel={t('pathCopied')} />)
            : <PathStrip label={delivery.filename} path={delivery.directory} copyLabel={t('copyPath')} copiedLabel={t('pathCopied')} />}
        </div>

        {replies.length > 0 && <div className={css.replies}>
          {replies.map(reply => <div key={reply.replyId} className={css.replyItem}>
            <span>{reply.message}</span>
            <time className={css.meta} dateTime={reply.repliedAt}>{formatClock(reply.repliedAt)}</time>
          </div>)}
        </div>}

        {replyOpen && <div className={css.replyForm}>
          <Input aria-label={t('reply')} placeholder={t('replyPlaceholder')} value={replyDraft} disabled={replyBusy}
            className={css.replyInput}
            onChange={(event) => { setReplyDraft(event.currentTarget.value) }}
            onKeyDown={(event) => { if (event.key === 'Enter' && !event.nativeEvent.isComposing) void submitReply() }} />
          <Button variant="primary" size="sm" disabled={replyBusy || replyDraft.trim() === ''}
            onClick={() => { void submitReply() }}>{t(replyBusy ? 'sendingReply' : 'sendReply')}</Button>
          <Button variant="ghost" size="sm" disabled={replyBusy} onClick={() => { setReplyOpen(false) }}>{t('cancelReply')}</Button>
        </div>}

        <div className={css.footer}>
          <div className={css.actions}>
            <Button variant="outline" size="sm" disabled={waiting}
              icon={<IconCopyOutlineRegular size={16} />} onClick={copyTask}>{t('copyTask')}</Button>
            <Button variant="ghost" size="sm" disabled={waiting}
              onClick={() => { setReplyOpen(open => !open); setReplyFeedback(undefined) }}>{t('reply')}</Button>
            {copyFeedback !== undefined && <span role="status" className={css.meta}>{t(copyFeedback)}</span>}
            {replyFeedback !== undefined && <span role="status" className={css.meta}>{t(replyFeedback)}</span>}
          </div>
          {delivery === undefined && <div className={css.actions}>
            {deliveryFeedback !== undefined && <span role="status" className={css.meta}>{t(deliveryFeedback)}</span>}
            <Button variant="primary" size="sm"
              disabled={waiting || deliveryFeedback === 'delivering' || deliveryFeedback === 'awaitingUpdate'}
              onClick={() => { void submitDelivery() }}>{t('deliver')}</Button>
          </div>}
        </div>
      </div>
    </details>

    {currentLightbox !== undefined && lightboxIndex !== null && <ImageLightbox
      src={currentLightbox.url}
      alt={currentLightbox.file.name}
      onClose={() => { setLightboxIndex(null) }}
      onPrev={() => { setLightboxIndex((lightboxIndex - 1 + images.length) % images.length) }}
      onNext={() => { setLightboxIndex((lightboxIndex + 1) % images.length) }}
      {...(images.length > 1 ? { thumbnails: images.map(item => ({ src: item.url, label: item.file.name })) } : {})}
      thumbnailIndex={lightboxIndex}
      onSelectThumbnail={setLightboxIndex}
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
