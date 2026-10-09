/** Tool-result entry that opens a persisted task and displays its current stage. */
import { useEffect, useRef, useState } from 'react'
import { Button, DisclosureRow, IconVideoPromptOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives'
import type { ToolCallViewProps } from '@deepseek-ai/dsh-client-ui-tool/client'
import type { InjectFace, PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
import type { View } from './wire.ts'
import type { ScriptCutKey } from './locales.ts'
import { z } from 'zod'

/** Task operations projected for a tool-result card. */
export interface CardInjected { openReview: (id: string) => void; read: (id: string) => Promise<View>; pollIntervalMs: number }
type Props = ToolCallViewProps & InjectFace<CardInjected> & PropsLocale<'scriptCut'>
/**
 * Render progress from task facts and preserve an explicit replay-safe Open action.
 * @param props - logged tool data, task reader and sidebar navigation.
 * @returns task status or a generic expandable result for unsupported data.
 */
export function Card(props: Props) {
  const { openReview, read, pollIntervalMs, t } = props
  const parsed = z.object({ taskId: z.uuid(), action: z.string(), mode: z.enum(['pick', 'trim']).optional() }).safeParse(props.phase === 'result' ? props.block.meta : undefined)
  const meta = parsed.success ? parsed.data : undefined
  const taskId = meta?.taskId
  const [view, setView] = useState<View | null>(null)
  const [expanded, setExpanded] = useState(false)
  const startedHere = useRef(props.phase !== 'result')
  useEffect(() => {
    if (props.phase !== 'result') { startedHere.current = true; return }
    if (taskId !== undefined && startedHere.current && (meta?.action === 'create' || meta?.action === 'publish')) {
      startedHere.current = false; openReview(taskId)
    }
  }, [props.phase, taskId, meta?.action, openReview])
  useEffect(() => {
    if (taskId === undefined) return
    let disposed = false
    let timer: ReturnType<typeof setTimeout> | undefined
    const refresh = async (): Promise<void> => {
      try {
        const next = await read(taskId)
        if (disposed) return
        setView(next)
        if (!['ready', 'failed', 'stopped', 'interrupted'].includes(next.stage)) timer = setTimeout(() => { void refresh() }, pollIntervalMs)
      } catch (_error: unknown) {
        // Persisted tool text remains available when the task query is unavailable.
      }
    }
    void refresh()
    return () => { disposed = true; if (timer !== undefined) clearTimeout(timer) }
  }, [taskId, read, pollIntervalMs])
  const text = props.phase === 'result' ? props.block.content.map(item => item.type === 'text' ? item.text : '').join('\n') : ''
  const mode = view?.mode ?? meta?.mode ?? (meta?.action === 'trim' ? 'trim' : undefined)
  return <div data-tool="script_cut" data-mode={mode}>
    <DisclosureRow title={t(mode === 'trim' ? 'label.trim' : 'label')} icon={<IconVideoPromptOutlineRegular size={14} />} running={props.phase !== 'result'} open={expanded} expandable={text !== ''} onToggle={() =>{  setExpanded(!expanded) }}>
      <pre>{text}</pre>
    </DisclosureRow>
    {view !== null && <span role="status">{t(`stage.${view.stage}` as ScriptCutKey)}</span>}
    {taskId !== undefined && <Button size="sm" onClick={() =>{  openReview(taskId) }}>{t(mode === 'trim' ? 'open.trim' : 'open')}</Button>}
  </div>
}
