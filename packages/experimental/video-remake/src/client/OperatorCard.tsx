/** Operator controls for a single ready or delivered video remake task. */
import { useEffect, useRef, useState } from 'react'
import { Button, writeClipboard } from '@deepseek-ai/dsh-client-ui-primitives'
import type { PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type {} from './operator-definition.ts'
import css from './operator-card.module.css'

const roleLabel = { source: 'source', product: 'productImage', person: 'personImage' } as const
type DeliveryFeedback = 'delivering' | 'awaitingUpdate' | 'taskUnavailable' | 'deliveryFailed'

/** Show the received files, local handoff prompt, and explicit final delivery action.
 * @param props - replayed task state and locale.
 * @returns a task card whose delivered status follows the saved conversation record.
 */
export function OperatorCard({ node, t }: PropsRuntime<'conversation.chat.node', 'video-remake-operator'> & PropsLocale<'videoRemakeOperator'>) {
  const { task, delivery } = node.data
  const [copyFeedback, setCopyFeedback] = useState<'copied' | 'copyFailed'>()
  const [deliveryFeedback, setDeliveryFeedback] = useState<DeliveryFeedback>()
  const pending = useRef<AbortController>()
  useEffect(() => () => { pending.current?.abort() }, [])
  const endpoint = `api/video-remake/jobs/${encodeURIComponent(task.jobId)}`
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
  const copyTask = (): void => {
    const text = t(task.tenantName === undefined ? 'prompt' : 'tenantPrompt', {
      jobId: task.jobId, mode: t(task.mode), manifest: task.requestManifest ?? `${task.workDirectory}\\request.json`,
      deliveryManifest: task.deliveryManifest ?? `${task.workDirectory}\\delivery.json`,
      tenant: task.tenantName ?? '', delivery: task.deliveryDirectory,
    })
    void writeClipboard(text).then((ok) => { setCopyFeedback(ok ? 'copied' : 'copyFailed') })
  }
  const busy = deliveryFeedback === 'delivering'
  const status = delivery === undefined ? task.stage : 'delivered'
  return <section className={css.card} aria-label={t('task')} data-video-remake-operator={task.jobId}>
    <details key={delivery === undefined ? 'active' : 'delivered'} open={delivery === undefined ? true : undefined}>
      <summary className={css.summary}>
        <span className={css.heading}><strong>{t(task.mode)}</strong><span className={css.meta}>{task.submitter} · <time dateTime={task.submittedAt}>{new Date(task.submittedAt).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })}</time></span></span>
        <span className={css.status} data-stage={status}>{t(status)}</span>
      </summary>
      <div className={css.content}>
        <ul className={css.files}>
          {task.files.map((file, index) => <li key={`${file.role}/${index}`}>
            <span>{t(roleLabel[file.role])}</span>
            {task.stage === 'waiting' ? <span>{file.name}</span>
              : <a href={`${endpoint}/files/${index}?inline=1`} target="_blank" rel="noreferrer">{file.name}</a>}
          </li>)}
        </ul>
        {task.notes !== '' && <p className={css.notes}>{task.notes}</p>}
        <div className={css.handoff}>
          <div className={css.path}><span>{t('workDirectory')}</span><code>{task.workDirectory}</code></div>
          <div className={css.actions}>
            <Button variant="outline" size="sm" disabled={task.stage === 'waiting'} onClick={copyTask}>{t('copyTask')}</Button>
            {copyFeedback !== undefined && <span role="status" className={css.meta}>{t(copyFeedback)}</span>}
          </div>
        </div>
        {delivery === undefined ? <div className={css.delivery}>
          <div className={css.path}><span>{t(task.stage === 'waiting' ? 'waitingHint' : 'deliveryHint')}</span><code>{task.deliveryDirectory}</code></div>
          <div className={css.actions}>
            <Button variant="outline" size="sm" disabled={task.stage === 'waiting' || busy || deliveryFeedback === 'awaitingUpdate'}
              onClick={() => { void submitDelivery() }}>{t('deliver')}</Button>
          </div>
          {deliveryFeedback !== undefined && <span role="status" className={css.meta}>{t(deliveryFeedback)}</span>}
        </div> : <div className={css.delivery}>
          <strong>{delivery.filename}</strong><code>{delivery.directory}</code>
        </div>}
      </div>
    </details>
  </section>
}
