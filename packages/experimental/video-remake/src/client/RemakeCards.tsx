/** Session status and final path presentation for a video remake. */
import { useEffect, useRef, useState } from 'react'
import { Button, IconCheckCircleOutlineRegular, IconPlayOutlineRegular, writeClipboard } from '@deepseek-ai/dsh-client-ui-primitives'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type {} from './definition.ts'
import type { NoticesHook } from './DeliveryNotices.tsx'
import { previewUrl } from './delivery-notices.ts'
import css from './remake.module.css'

/** Present one submitted task and its settled status.
 * @param props - replayed session node and locale.
 * @returns the task's compact status card.
 */
export function RemakeStatus({ node, t }: PropsRuntime<'conversation.chat.node', 'video-remake-status'> & PropsLocale<'videoRemake'>) {
  const stage = node.data.stage
  return <section className={css.card} data-video-remake-status>
    <header><strong>{t(node.data.mode)}</strong><span>{t(stage === 'submitted' ? 'processing' : 'processed')}</span></header>
    {stage === 'submitted' && <p>{t('processingHint')}</p>}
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
  const [preview, setPreview] = useState<'closed' | 'playing' | 'unavailable'>('closed')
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
  if (delivery.stage !== 'delivered') return null
  return <section className={css.deliveryCard} data-video-remake-delivery>
    <header ref={header} className={css.deliveryHeader}>
      <strong><IconCheckCircleOutlineRegular size={18} />{t('delivered')}</strong>
      <span>{delivery.filename}</span>
    </header>
    {preview === 'playing'
      ? <video className={css.deliveryVideo} src={previewUrl(jobId)} aria-label={delivery.filename}
          controls controlsList="nodownload" playsInline autoPlay onError={() => { setPreview('unavailable') }} />
      : <div className={css.previewArea}>
          {preview === 'unavailable' && <p role="status">{t('previewUnavailable')}</p>}
          <Button size="sm" variant="primary" onClick={() => { setPreview('playing') }}>
            <IconPlayOutlineRegular size={16} />{t(preview === 'unavailable' ? 'retryPreview' : 'playPreview')}
          </Button>
        </div>}
    <p><code>{delivery.directory}</code></p>
    <div className={css.actions}>
      {feedback !== undefined && <span role="status">{t(feedback)}</span>}
      <Button variant="outline" size="sm" onClick={() => { void writeClipboard(delivery.directory).then((ok) => { setFeedback(ok ? 'copied' : 'copyFailed') }) }}>
        {t('copy')}
      </Button>
    </div>
  </section>
}
