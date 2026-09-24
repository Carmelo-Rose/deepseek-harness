import { useState } from 'react'
import {
  IconDownloadOutlineRegular, IconInspectOutlineRegular, IconSparkleRegular, StateDot,
} from '@deepseek-ai/dsh-client-ui-primitives'
import type { InjectFace, PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
import type { ToolCallViewProps } from '@deepseek-ai/dsh-client-ui-tool/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { videoOf } from './meta.ts'
import css from './GenerateVideoRow.module.css'

interface GenerateVideoFace {
  sessionId: SessionId
}

/** Props for one keyed generate_video tool call. */
export type GenerateVideoRowProps = ToolCallViewProps
  & InjectFace<GenerateVideoFace>
  & PropsLocale<'generateVideo'>

function promptText(argsRaw: string): string {
  try {
    const parsed = JSON.parse(argsRaw) as { prompt?: unknown }
    if (typeof parsed.prompt === 'string' && parsed.prompt !== '') return parsed.prompt
  } catch {
    // A streaming partial remains useful as its raw first line.
  }
  return argsRaw.split('\n')[0] ?? ''
}

/** Render pending, failed, stopped, and playable states for one video call. */
export function GenerateVideoRow({ toolName, block, inspect, sessionId, t }: GenerateVideoRowProps) {
  const [playbackFailed, setPlaybackFailed] = useState(false)
  const running = !('kind' in block)
  const stopped = !running && block.error?.code === 'interrupted'
  const video = videoOf(block)
  const failed = !running && !stopped && (block.isError || video === null)
  const callArgsRaw = 'call' in block ? block.call?.argsRaw : undefined
  const argsRaw = ('argsRaw' in block ? block.argsRaw : callArgsRaw) || ''
  const prompt = promptText(argsRaw)
  const title = prompt.split('\n')[0] || t('title')
  const state = running ? 'running' : stopped ? 'stopped' : failed ? 'error' : 'ready'
  const status = t(state)
  const source = video === null ? undefined : `/api/session-attachment?sessionId=${encodeURIComponent(sessionId)}&attachmentId=${encodeURIComponent(video.file.attachmentId)}`
  return (
    <article className={css.card} data-tool={toolName} data-state={state}>
      <header className={css.header}>
        <span className={css.icon}>
          {failed ? <StateDot state="error" /> : stopped ? <StateDot state="warning" /> : <IconSparkleRegular size={14} />}
        </span>
        <span className={css.title} title={title}>{title}</span>
        <span className={css.status} role="status">{status}</span>
        {inspect !== undefined && (
          <button type="button" className={css.inspect} aria-label={t('inspect')} onClick={inspect}>
            <IconInspectOutlineRegular />
          </button>
        )}
      </header>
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
      {(failed || stopped) && <p className={css.feedback}>{t(stopped ? 'stoppedHint' : 'errorHint')}</p>}
      {video !== null && source !== undefined && (
        <div className={css.result}>
          <div className={css.player} data-orientation={video.aspectRatio}>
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
            <span className={css.meta}>{t('meta', {
              duration: video.duration,
              resolution: video.resolution,
              orientation: t(video.aspectRatio),
            })}</span>
            <a className={css.download} href={source} download={video.file.name}>
              <IconDownloadOutlineRegular size={14} />
              <span>{t('download')}</span>
            </a>
          </div>
        </div>
      )}
    </article>
  )
}
