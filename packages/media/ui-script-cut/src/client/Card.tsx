/** Tool-result entry that opens a persisted pick task or plays a delivered trim. */
import { useCallback, useEffect, useRef, useState } from 'react'
import { Button, DisclosureRow, IconVideoPromptOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { ToolCallViewProps } from '@deepseek-ai/dsh-client-ui-tool/client'
import type { InjectFace, PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { View } from './wire.ts'
import type { ScriptCutKey } from './locales.ts'
import { TrimFailure, TrimResult } from './TrimResult.tsx'
import { z } from 'zod'

/** Task operations projected for a tool-result card. */
export interface CardInjected {
  openReview: (id: string) => void
  read: (id: string, version?: number) => Promise<View>
  send: (message: string, steer?: boolean, jobId?: string) => Promise<void>
  pollIntervalMs: number
}
type Props = ToolCallViewProps & InjectFace<CardInjected> & PropsLocale<'scriptCut'>
const resultMeta = z.object({ taskId: z.uuid(), action: z.string(), mode: z.enum(['pick', 'trim']).optional() })
const callArgs = z.object({ action: z.string().optional(), mode: z.enum(['pick', 'trim']).optional(), taskId: z.uuid().optional() })
const terminal = new Set(['ready', 'failed', 'stopped', 'interrupted'])
const knownStages = new Set(['created', 'indexing', 'timing', 'selecting', 'rendering', 'checking', 'reviewing', 'ready', 'failed', 'stopped', 'interrupted'])

/**
 * Localized stage sentence, or the generic progress line.
 * @param stage - persisted task stage.
 * @param t - localized copy.
 * @returns the progress sentence.
 */
function stageLabel(stage: string | undefined, t: Props['t']): string {
  if (stage !== undefined && knownStages.has(stage)) return t(`stage.${stage}` as ScriptCutKey)
  return t('progress')
}

/**
 * First nonempty line of tool text.
 * @param text - joined tool result text.
 * @returns one line, or an empty string.
 */
function firstLine(text: string): string {
  return text.split('\n').map(part => part.trim()).find(part => part !== '') ?? ''
}

/**
 * Read mode and task identity from a settled result or in-progress arguments.
 * @param props - tool view props.
 * @returns the logged action, when the arguments are complete enough to classify.
 */
function loggedCall(props: Props): { taskId?: string | undefined; action?: string | undefined; mode?: 'pick' | 'trim' | undefined } | undefined {
  if (props.phase === 'result') {
    const parsed = resultMeta.safeParse(props.block.meta)
    return parsed.success ? parsed.data : undefined
  }
  if (props.phase !== 'start') return undefined
  let raw: unknown
  try {
    raw = JSON.parse(props.block.argsRaw)
  } catch (error: unknown) {
    // Incomplete tool arguments are not a trim request yet.
    void error
    return undefined
  }
  const parsed = callArgs.safeParse(raw)
  return parsed.success ? parsed.data : undefined
}

/**
 * Render pick progress, or a trim result card with progress and failure.
 * @param props - logged tool data, task reader and sidebar navigation.
 * @returns task status, a trim result, or a generic expandable result for unsupported data.
 */
export function Card(props: Props) {
  const logged = loggedCall(props)
  const mode = logged?.mode ?? (logged?.action === 'trim' ? 'trim' : undefined)
  if (mode === 'trim') return <TrimCard {...props} taskId={logged?.taskId} action={logged?.action} />
  return <PickCard {...props} taskId={logged?.taskId} action={logged?.action} mode={mode} />
}

/** Pick-task row: collapsed tool text, stage, and the review opener. */
function PickCard(props: Props & { taskId: string | undefined; action: string | undefined; mode: 'pick' | 'trim' | undefined }) {
  const { openReview, read, pollIntervalMs, t, taskId, action, mode } = props
  const [view, setView] = useState<View | null>(null)
  const [expanded, setExpanded] = useState(false)
  const startedHere = useRef(props.phase !== 'result')
  useEffect(() => {
    if (props.phase !== 'result') { startedHere.current = true; return }
    if (taskId !== undefined && startedHere.current && (action === 'create' || action === 'publish')) {
      startedHere.current = false
      openReview(taskId)
    }
  }, [props.phase, taskId, action, openReview])
  useEffect(() => {
    if (taskId === undefined) return
    let disposed = false
    let timer: ReturnType<typeof setTimeout> | undefined
    const refresh = async (): Promise<void> => {
      try {
        const next = await read(taskId)
        if (disposed) return
        setView(next)
        if (!terminal.has(next.stage)) timer = setTimeout(() => { void refresh() }, pollIntervalMs)
      } catch (error: unknown) {
        // Persisted tool text remains available when the task query is unavailable.
        void error
      }
    }
    void refresh()
    return () => { disposed = true; if (timer !== undefined) clearTimeout(timer) }
  }, [taskId, read, pollIntervalMs])
  const text = props.phase === 'result' ? props.block.content.map(item => item.type === 'text' ? item.text : '').join('\n') : ''
  const shown = view?.mode ?? mode
  const toggleExpanded = useCallback((): void => { setExpanded(!expanded) }, [expanded])
  const openTask = useCallback((): void => {
    if (taskId !== undefined) openReview(taskId)
  }, [openReview, taskId])
  return <div data-tool="script_cut" data-mode={shown}>
    <DisclosureRow title={t(shown === 'trim' ? 'label.trim' : 'label')}
      icon={<IconVideoPromptOutlineRegular size={14} />} running={props.phase !== 'result'}
      open={expanded} expandable={text !== ''} onToggle={toggleExpanded}>
      <pre>{text}</pre>
    </DisclosureRow>
    {view !== null && <span role="status">{stageLabel(view.stage, t)}</span>}
    {taskId !== undefined && <Button size="sm" onClick={openTask}>{t(shown === 'trim' ? 'open.trim' : 'open')}</Button>}
  </div>
}

/** Trim-task row: progress, one delivered cut, or one failure reason. */
function TrimCard(props: Props & { taskId: string | undefined; action: string | undefined }) {
  const { read, send, pollIntervalMs, t, taskId, action } = props
  const [view, setView] = useState<View | null>(null)
  const [version, setVersion] = useState<number | undefined>()
  const [sending, setSending] = useState(false)
  // Both card rows poll the same task shape on a timer, but the trim row reads a version and the review row does not;
  // each owns its effect and dependency list.
  /* jscpd:ignore-start */
  useEffect(() => {
    if (taskId === undefined) return
    let disposed = false
    let timer: ReturnType<typeof setTimeout> | undefined
    const refresh = async (): Promise<void> => {
      try {
        const next = await read(taskId, version)
        if (disposed) return
        setView(next)
        if (!terminal.has(next.stage)) timer = setTimeout(() => { void refresh() }, pollIntervalMs)
      } catch (error: unknown) {
        // A later refresh retries when the task query is unavailable.
        void error
      }
    }
    void refresh()
    return () => { disposed = true; if (timer !== undefined) clearTimeout(timer) }
  }, [taskId, version, read, pollIntervalMs])
  /* jscpd:ignore-end */
  const text = props.phase === 'result' ? props.block.content.map(item => item.type === 'text' ? item.text : '').join('\n') : ''
  const toolFailed = props.phase === 'result' && props.block.isError
  const stage = view?.stage
  const failed = toolFailed || (stage !== undefined && terminal.has(stage) && stage !== 'ready')
  const ready = stage === 'ready' && (view?.trim?.variants.length ?? 0) > 0
  const surface = action === 'publish' || action === 'restore'
  const tracksJob = surface || action === 'trim' || action === 'stop'
  const retry = useCallback((): void => {
    if (taskId === undefined) return
    setSending(true)
    void send(t('request.retry.trim', { id: taskId })).catch((error: unknown) => {
      // Admission failure keeps the reason on screen.
      void error
    }).finally(() => { setSending(false) })
  }, [send, t, taskId])
  if (taskId === undefined || props.phase !== 'result') {
    return <div data-tool="script_cut" data-mode="trim"><p role="status" data-script-cut-progress>{stageLabel(stage, t)}</p></div>
  }
  if (toolFailed) {
    return <div data-tool="script_cut" data-mode="trim"><TrimFailure reason={firstLine(text) || stageLabel(stage, t)} sending={sending} onRetry={retry} t={t} /></div>
  }
  if (view === null) {
    if (!tracksJob) return null
    return <div data-tool="script_cut" data-mode="trim"><p role="status" data-script-cut-progress>{t('progress')}</p></div>
  }
  if ((surface && (ready || failed)) || (tracksJob && failed)) {
    return <div data-tool="script_cut" data-mode="trim">
      <TrimResult view={view} t={t} version={version} onVersion={setVersion} sending={sending} showRetry={failed} onRetry={retry} />
    </div>
  }
  if (tracksJob && !ready) return <div data-tool="script_cut" data-mode="trim"><p role="status" data-script-cut-progress>{stageLabel(stage, t)}</p></div>
  return null
}
