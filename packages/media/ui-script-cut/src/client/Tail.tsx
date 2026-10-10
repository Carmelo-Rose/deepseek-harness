/** Published trim result or review entry under a Turn's closing reply. */
import { useEffect, useState } from 'react'
import { Button, IconVideoPromptOutlineRegular, StateDot } from '@deepseek-ai/dsh-client-ui-primitives'
import type {} from '@deepseek-ai/dsh-client-ui-chat/client'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import { taskForClosing } from './turn.ts'
import type { View } from './wire.ts'
import type { ScriptCutKey } from './locales.ts'
import css from './Review.module.css'

/** Task access and navigation for the turn tail. */
export interface TailInjected { openReview: (id: string) => void; read: (id: string) => Promise<View>; pollIntervalMs: number }
type Props = PropsRuntime<'conversation.chat.turnTail'> & InjectFace<TailInjected> & PropsLocale<'scriptCut'>
/**
 * Show a published trim result without opening its review panel.
 * @param props - closing Turn, sidebar navigation and localized copy.
 * @returns the published result, task status, or review action.
 */
export function Tail({ openReview, read, pollIntervalMs, t, ...props }: Props) {
  const taskId = taskForClosing(props)
  if (taskId === null) return null
  const mode = props.turn.data.get('scriptCut')?.mode
  if (mode !== 'trim') return <div data-script-cut-tail>
    <Button size="sm" variant="outline" icon={<IconVideoPromptOutlineRegular size={16} />} onClick={() => { openReview(taskId) }}>{t('open')}</Button>
  </div>
  return <TailResult id={taskId} openReview={openReview} read={read} pollIntervalMs={pollIntervalMs} t={t} />
}

type TailResultProps = {
  id: string
  openReview: (id: string) => void
  read: (id: string) => Promise<View>
  pollIntervalMs: number
  t: Props['t']
}
function TailResult({ id, openReview, read, pollIntervalMs, t }: TailResultProps) {
  const [view, setView] = useState<View | null>(null)
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    let disposed = false
    let timer: ReturnType<typeof setTimeout> | undefined
    const refresh = async (): Promise<void> => {
      try {
        const next = await read(id)
        if (disposed) return
        setView(next); setFailed(false)
        if (!['ready', 'failed', 'stopped', 'interrupted'].includes(next.stage)) timer = setTimeout(() => { void refresh() }, pollIntervalMs)
      } catch (_error: unknown) {
        if (!disposed) { setFailed(true); timer = setTimeout(() => { void refresh() }, pollIntervalMs) }
      }
    }
    void refresh()
    return () => { disposed = true; if (timer !== undefined) clearTimeout(timer) }
  }, [id, read, pollIntervalMs])

  const main = view?.trim?.variants.find(item => item.id === '去停顿')
  const publishedMain = view !== null && view.currentVersion > 0 ? main : undefined
  const stage = view === null ? null : t(`stage.${view.stage}` as ScriptCutKey)
  const noResult = view !== null && view.currentVersion === 0 && ['failed', 'stopped', 'interrupted', 'ready'].includes(view.stage)
  const alert = failed || (view !== null && view.stage === 'failed')
  return <div data-script-cut-tail className={css.tailResult}>
    {(failed || view === null || view.stage !== 'ready' || publishedMain === undefined) && <span role={alert ? 'alert' : 'status'}>
      {failed ? t('failed') : noResult ? `${stage} · ${t('trim.noPublishedResult')}` : stage ?? <StateDot state="ongoing" />}
    </span>}
    {publishedMain !== undefined && <>
      <video src={publishedMain.video} controls preload="metadata" aria-label={t('trim.preview', { label: t('trim.variant.default') })} />
      <a href={publishedMain.download} download>{t('trim.download')}</a>
    </>}
    <Button size="sm" variant="outline" icon={<IconVideoPromptOutlineRegular size={16} />} onClick={() => { openReview(id) }}>{t('open.trim')}</Button>
  </div>
}
