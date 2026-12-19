import { useCallback, useState } from 'react'
import {
  Button, IconDownloadOutlineRegular, IconInspectOutlineRegular, IconSparkleRegular, StateDot, Tooltip,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { InjectFace, PropsLocale, PropsStore } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { ToolCallViewProps } from '@deepseek-ai/dsh-client-ui-tool/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { HatRemakeCheckpoint } from '@deepseek-ai/dsh-tool-generate-video/types'
import { logUiAction, type UiActionRecorder } from '@deepseek-ai/dsh-ui-action-log/src/record.ts'
import { isHatRemake, videoOf } from './meta.ts'
import { videoDraftOf, type createVideoStore } from './settings.ts'
import css from './GenerateVideoRow.module.css'

interface GenerateVideoFace {
  sessionId: SessionId
  activate: () => void
  cancel?: (() => Promise<void>) | undefined
  remake?: HatRemakeCheckpoint | undefined
  recordUiAction?: UiActionRecorder | undefined
}

/** Props for one keyed generate_video tool call. */
export type GenerateVideoRowProps = Pick<ToolCallViewProps, 'toolName' | 'block' | 'inspect' | 'inputActions'>
  & InjectFace<GenerateVideoFace>
  & Pick<PropsStore<ReturnType<typeof createVideoStore>>, 'actions'>
  & PropsLocale<'generateVideo'>

function promptText(argsRaw: string): string {
  try {
    const parsed: unknown = JSON.parse(argsRaw)
    if (typeof parsed === 'object' && parsed !== null && 'prompt' in parsed
      && typeof parsed.prompt === 'string') return parsed.prompt
  } catch (error) {
    // A streaming partial remains useful as its raw first line.
    if (!(error instanceof SyntaxError)) throw error
  }
  return argsRaw.split('\n')[0] ?? ''
}

/** Render pending, failed, stopped, and playable states for one video call. */
export function GenerateVideoRow({
  toolName, block, inspect, sessionId, inputActions, actions, activate, cancel, remake, recordUiAction, t,
}: GenerateVideoRowProps) {
  const [playbackFailed, setPlaybackFailed] = useState(false)
  const [stopError, setStopError] = useState(false)
  const running = !('kind' in block)
  const stopped = !running && block.error?.code === 'interrupted'
  const video = videoOf(block)
  const hatRemake = remake !== undefined || isHatRemake(block)
  const failed = !running && !stopped && (block.isError || video === null)
  let argsRaw: string
  if (running) argsRaw = block.phase === 'start' ? block.argsRaw : ''
  else argsRaw = block.call?.argsRaw ?? ''
  const prompt = promptText(argsRaw)
  const reusable = videoDraftOf(argsRaw)
  const title = prompt.split('\n')[0] || t('title')
  let state: 'running' | 'stopped' | 'error' | 'ready'
  if (running) state = 'running'
  else if (stopped) state = 'stopped'
  else if (failed) state = 'error'
  else state = 'ready'
  const status = t(state)
  const source = video === null ? undefined : `/api/session-attachment?sessionId=${encodeURIComponent(sessionId)}&attachmentId=${encodeURIComponent(video.file.attachmentId)}`
  let stateIcon = <IconSparkleRegular size={14} />
  if (failed) stateIcon = <StateDot state="error" />
  else if (stopped) stateIcon = <StateDot state="warning" />
  const stop = useCallback(() => {
    if (cancel === undefined) return
    setStopError(false)
    void cancel().catch(() => { setStopError(true) })
  }, [cancel])
  const editAgain = useCallback(() => {
    if (reusable === null) return
    logUiAction(recordUiAction, 'generate-video', 'edit')
    actions.restore(video === null || video.model === null ? reusable : { ...reusable,
      model: video.model,
      aspectRatio: video.aspectRatio, resolution: video.resolution, duration: video.duration,
    })
    inputActions.setDraft(reusable.prompt)
    activate()
  }, [actions, activate, inputActions, recordUiAction, reusable, video])
  return (
    <article className={css.card} data-tool={toolName} data-video-card data-state={state} aria-label={t('title')}>
      <header className={css.header}>
        <span className={css.icon}>
          {stateIcon}
        </span>
        <span className={css.title} title={title}>{title}</span>
        <span className={css.status} role="status">{status}</span>
        {inspect !== undefined && (
          <Tooltip label={t('inspect')} portal side="top">
            <button type="button" className={css.inspect} aria-label={t('inspect')} onClick={inspect}>
              <IconInspectOutlineRegular />
            </button>
          </Tooltip>
        )}
      </header>
      {hatRemake && <p className={css.remakeNotice} role="note">{t('remake.notice')}</p>}
      {prompt !== '' && (
        <details className={css.prompt}>
          <summary>{t('details')}</summary>
          <p>{prompt}</p>
        </details>
      )}
      {running && (
        <div className={css.waiting}>
          <span className={css.spinner} aria-hidden />
          <p>{t('waiting')}</p>
        </div>
      )}
      {running && cancel !== undefined && <Button size="sm" variant="outline" onClick={stop}>{t('stop')}</Button>}
      {stopError && <p className={css.feedback} role="alert">{t('stopFailed')}</p>}
      {(failed || stopped) && <p className={css.feedback}>{t(stopped ? 'stoppedHint' : 'errorHint')}</p>}
      {failed && 'kind' in block && block.error?.reason !== undefined && <details className={css.prompt}>
        <summary>{t('errorDetails')}</summary><p>{block.error.reason}</p>
      </details>}
      {!running && !hatRemake && reusable !== null && (
        <div className={css.actions}>
          <Button size="sm" variant="outline" onClick={editAgain}>{t('editAgain')}</Button>
          <span className={css.meta}>{t('editHint')}</span>
        </div>
      )}
      {video !== null && source !== undefined && (
        <div className={css.result}>
          <div className={css.player} data-orientation={video.aspectRatio} style={{ aspectRatio: video.aspectRatio.replace(':', ' / ') }}>
            <video
              controls
              playsInline
              preload="metadata"
              src={source}
              onError={() => { setPlaybackFailed(true) }}
            />
          </div>
          {playbackFailed && <p className={css.feedback}>{t('playbackError')}</p>}
          <div className={css.resultFooter}>
            <span className={css.meta}>{video.model ?? t('models.unknown')} · {t('meta', {
              duration: video.duration,
              resolution: video.resolution,
              orientation: video.aspectRatio,
            })}</span>
            <a className={css.download} href={source} download={video.file.name} onClick={() => {
              logUiAction(recordUiAction, 'generate-video', 'download')
            }}>
              <IconDownloadOutlineRegular size={14} />
              <span>{t('download')}</span>
            </a>
          </div>
        </div>
      )}
    </article>
  )
}
