/** Session status and final path presentation for a video remake. */
import { useState } from 'react'
import { Button, writeClipboard } from '@deepseek-ai/dsh-client-ui-primitives'
import type { PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type {} from './definition.ts'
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

/** Present the final filename and selectable delivery directory.
 * @param props - replayed delivery node and locale.
 * @returns the share-path notice at the point of delivery.
 */
export function RemakeDelivery({ node, t }: PropsRuntime<'conversation.chat.node', 'video-remake-delivery'> & PropsLocale<'videoRemake'>) {
  const [feedback, setFeedback] = useState<'copied' | 'copyFailed' | undefined>()
  const delivery = node.data
  if (delivery.stage !== 'delivered') return null
  return <section className={css.card} data-video-remake-delivery>
    <header><strong>{delivery.filename}</strong><span>{t('processed')}</span></header>
    <p><code>{delivery.directory}</code></p>
    <div className={css.actions}>
      {feedback !== undefined && <span role="status">{t(feedback)}</span>}
      <Button variant="outline" size="sm" onClick={() => { void writeClipboard(delivery.directory).then((ok) => { setFeedback(ok ? 'copied' : 'copyFailed') }) }}>
        {t('copy')}
      </Button>
    </div>
  </section>
}
