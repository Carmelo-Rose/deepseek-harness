/** Sidebar and short notice surfaces for delivery and operator task alerts. */
import { useCallback } from 'react'
import { IconVideoPromptOutlineRegular, Tag, Toast } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { ObservableSnapshot } from '@deepseek-ai/dsh-client-store'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { DeliveryNoticesSnapshot, DeliveryReceipt } from './delivery-notices.ts'
import type { OperatorNoticesSnapshot } from './operator-notices.ts'
import css from './remake.module.css'

/** Shared snapshot provided to the registered delivery surfaces. */
export type NoticesHook = { hooks: { deliveries: ObservableSnapshot<DeliveryNoticesSnapshot> } }
/** Shared snapshot provided to the registered operator notice surfaces. */
export type OperatorNoticesHook = { hooks: { operator: ObservableSnapshot<OperatorNoticesSnapshot> } }
type NoticeLocale = PropsLocale<'videoRemake'>
type OperatorLocale = PropsLocale<'videoRemakeOperator'>

/** Show unread delivery beside the original conversation, independently of model activity.
 * @param props - conversation identity, unread snapshot and locale.
 * @returns the unread delivery tag when this conversation has an unseen delivery.
 */
export function DeliveryUnread({ sessionId, t, useDeliveries }: PropsRuntime<'sidebar.session.row.trailing'>
  & NoticeLocale & InjectFace<NoticesHook>) {
  const unread = useDeliveries(state => state.unread.some(job => job.sessionId === sessionId))
  return unread
    ? <span className={css.rowTag} role="img" aria-label={t('unreadDelivery')} data-video-remake-unread>
      <Tag tone="success">{t('processed')}</Tag>
    </span>
    : null
}

/** Show the count of undelivered tasks beside the operator's daily conversation.
 * @param props - conversation identity, pending snapshot and locale.
 * @returns the pending count tag when one or more jobs await delivery.
 */
export function OperatorPending({ sessionId, t, useOperator }: PropsRuntime<'sidebar.session.row.trailing'>
  & OperatorLocale & InjectFace<OperatorNoticesHook>) {
  const n = useOperator(state => state.pending.get(sessionId) ?? 0)
  return n > 0
    ? <span className={css.rowTag} role="img" aria-label={t('pendingAria', { n })} data-video-remake-pending>
      <Tag tone="warning">{t('pendingTag', { n })}</Tag>
    </span>
    : null
}

/** Deliver a polite status notice with a link to the exact receipt.
 * @param props - notice queue, workspace navigation and locale.
 * @returns a transient notice, or null when nothing new arrived.
 */
export function DeliveryToast({ t, useDeliveries, reveal, dismiss }: NoticeLocale & InjectFace<NoticesHook & {
  reveal: (job: DeliveryReceipt) => void
  dismiss: (jobId: string) => void
}>) {
  const job = useDeliveries(state => state.notices[0])
  const jobId = job?.jobId
  const finish = useCallback(() => { if (jobId !== undefined) dismiss(jobId) }, [dismiss, jobId])
  return job === undefined ? null : <Toast key={job.jobId} live="status" tone="success" holdMs={6_000}
    text={t('delivered')} actions={[{ label: t('viewDelivery'), onClick: () => { reveal(job) } }]}
    onDone={finish} />
}

/** Deliver a polite notice when a new operator task arrives while the page is open.
 * @param props - notice queue, workspace navigation and locale.
 * @returns a transient notice, or null when no new task arrived.
 */
export function OperatorToast({ t, useOperator, reveal, dismiss }: OperatorLocale & InjectFace<OperatorNoticesHook & {
  reveal: (sessionId: SessionId) => void
  dismiss: (sessionId: SessionId) => void
}>) {
  const sessionId = useOperator(state => state.notices[0])
  const finish = useCallback(() => { if (sessionId !== undefined) dismiss(sessionId) }, [dismiss, sessionId])
  return sessionId === undefined ? null : <Toast key={sessionId} live="status"
    icon={<IconVideoPromptOutlineRegular size={18} />} holdMs={6_000}
    text={t('newTask')} actions={[{ label: t('viewTask'), onClick: () => { reveal(sessionId) } }]}
    onDone={finish} />
}
