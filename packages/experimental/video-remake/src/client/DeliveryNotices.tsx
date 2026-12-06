/** Sidebar and short notice surfaces for the submitter's delivery receipts. */
import { Toast } from '@deepseek-ai/dsh-client-ui-primitives'
import type { ObservableSnapshot } from '@deepseek-ai/dsh-client-store'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type { DeliveryNoticesSnapshot, DeliveryReceipt } from './delivery-notices.ts'
import css from './remake.module.css'

/** Shared snapshot provided to the registered delivery surfaces. */
export type NoticesHook = { hooks: { deliveries: ObservableSnapshot<DeliveryNoticesSnapshot> } }
type NoticeLocale = PropsLocale<'videoRemake'>

/** Show unread delivery beside the original conversation, independently of model activity.
 * @param props - conversation identity, unread snapshot and locale.
 * @returns the unread marker when this conversation has an unseen delivery.
 */
export function DeliveryUnread({ sessionId, t, useDeliveries }: PropsRuntime<'sidebar.session.row.trailing'>
  & NoticeLocale & InjectFace<NoticesHook>) {
  const unread = useDeliveries(state => state.unread.some(job => job.sessionId === sessionId))
  return unread ? <span className={css.unreadDelivery} role="img" aria-label={t('unreadDelivery')} data-video-remake-unread /> : null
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
  return job === undefined ? null : <Toast key={job.jobId} live="status" tone="success" holdMs={6_000}
    text={t('delivered')} actions={[{ label: t('viewDelivery'), onClick: () => { reveal(job) } }]}
    onDone={() => { dismiss(job.jobId) }} />
}
