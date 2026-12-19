/** Running Turn clock isolated from the transcript's render cycle. */
import { memo, useEffect, useState } from 'react'
import { TextShimmer } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { ChatViewSlotProps } from '../contract/slots.ts'
import { formatRunDuration, LIVE_RUN_CLOCK_INTERVAL_MS } from './message-chrome.ts'
import { RunningWhaleTail } from './RunningWhaleTail.tsx'
import a11yCss from './accessibility.module.css'
import css from './ChatView.module.css'

/** Silence after a model request is sent before the clock explains the wait. */
export const SLOW_MODEL_RESPONSE_MS = 20_000

interface RunningStatusProps {
  readonly startTime: number | undefined
  /** Host time the open model request was sent, while nothing has streamed back yet. */
  readonly awaitingModelSince?: number | undefined
  /** Freeze the shown duration while the Client cannot observe the Session. */
  readonly paused: boolean
  /** Keep the slot without showing or announcing the status: the Session stopped before its Turn closed. */
  readonly holding?: boolean
  readonly t: ChatViewSlotProps['t']
}

/**
 * Show live elapsed time after the current Turn's content without announcing ticks.
 * A model request with no response for {@link SLOW_MODEL_RESPONSE_MS} shows an explicit waiting label.
 * @param props - Current Turn start time, open model-request time, pause and holding states, and localized copy.
 * @returns the blue running indicator; mount while the Session is running, or holding its slot hidden until the
 * Turn's actions row replaces it.
 */
export const RunningStatus = memo(function RunningStatus({
  startTime, awaitingModelSince, paused, holding = false, t,
}: RunningStatusProps) {
  const [now, setNow] = useState(Date.now)
  const clockStart = startTime ?? awaitingModelSince
  useEffect(() => {
    if (clockStart === undefined || paused || holding) return
    setNow(Date.now())
    const timer = setInterval(() => { setNow(Date.now()) }, LIVE_RUN_CLOCK_INTERVAL_MS)
    return () => { clearInterval(timer) }
  }, [clockStart, paused, holding])
  const duration = (since: number): string =>
    formatRunDuration(Math.max(1000, now - since), t).map(part => part.text).join('')
  const slow = awaitingModelSince !== undefined && now - awaitingModelSince >= SLOW_MODEL_RESPONSE_MS
  let label: string
  if (slow) label = t('chat.modelSlow', { duration: duration(awaitingModelSince) })
  else if (startTime === undefined) label = t('chat.deepDiving')
  else label = t('chat.deepDivingFor', { duration: duration(startTime) })
  return (
    <div className={css.running} data-chat-running data-model-slow={slow || undefined} data-holding={holding ? '' : undefined} aria-hidden={holding || undefined}>
      {!holding && (
        <span className={a11yCss.visuallyHidden} role="status" aria-live="polite" aria-atomic="true">{slow ? t('chat.modelSlowStatus') : t('chat.deepDiving')}</span>
      )}
      <span className={css.runningDivider} aria-hidden="true" />
      <span className={css.runningContent}>
        <RunningWhaleTail />
        <TextShimmer active={!holding} className={css.runningText}>{label}</TextShimmer>
      </span>
    </div>
  )
})
