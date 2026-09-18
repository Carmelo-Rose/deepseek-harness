// video_to_prompt toolview: the generic ToolRow chrome carries the call line,
// and the two product blocks the answer splits into — 音画总结 and 逐镜分析 —
// are pinned under it as their own modules, each with its own copy action.
//
// Both modules sit outside the collapsible body on purpose. They are the
// output the user acts on next, and the migrated Mono workflow
// (`src/popup/workflow-video.js`) presents exactly this pair; requiring a
// disclosure click to reach either would hide the product behind the chrome.
// What keeps a twenty-shot table from burying the conversation is the module
// body's own max-height and scroll, not a collapsed row.
//
// The summary module paints labeled fields (画面风格 / 音频风格 / 人物与场景 /
// 可复用提示词) when those parse; copy still writes the verbatim summary
// block. When the modules are present the ToolRow expanded output is omitted
// so the bilingual vendor dump does not appear beside them.
//
// The video handoff slot rides the summary module alone: its currency is the
// reusable generation prompt, and that prompt lives in the summary half.

import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import type { Context } from '@deepseek-ai/cordis'
import {
  Button, IconCheckOutline16, IconCopyOutline16, IconSparkle16, writeClipboard,
} from '@deepseek-ai/dsh-client-ui-primitives'
import type { PropsLocale, PropsRenderSlots } from '@deepseek-ai/dsh-client-ui-slots'
import type { ToolCallViewProps } from '../../contract/slots.ts'
import { CONVERSATION_NS as NS } from '../../locale.ts'
import { toolRowModel } from '../models/tool-call-model.ts'
import { videoPromptCardModel } from '../models/video-prompt-card-model.ts'
import { ToolRow } from '../components/ToolRow.tsx'
import { VideoShotTable } from '../components/VideoShotTable.tsx'
import { VideoSummaryBody } from '../components/VideoSummaryBody.tsx'
import css from './VideoPromptRow.module.css'

type VideoPromptRowProps = ToolCallViewProps
  & PropsLocale<'conversation'>
  & PropsRenderSlots<'tool.call.videoPrompt.actions'>

/** How long a successful copy keeps the `copied` label, in ms. */
const COPIED_FEEDBACK_MS = 1500

function PromptCopyButton({ text, label, t }: {
  text: string
  /** Visible label for this module's copy action, before the copied echo. */
  label: string
  t: VideoPromptRowProps['t']
}) {
  const [copied, setCopied] = useState(false)
  const copyPending = useRef(false)
  const copyTimer = useRef<number | null>(null)
  const copyEpoch = useRef(0)

  useEffect(() => () => {
    copyEpoch.current += 1
    copyPending.current = false
    if (copyTimer.current !== null) window.clearTimeout(copyTimer.current)
  }, [])

  const onCopy = useCallback(() => {
    if (copied || copyPending.current) return
    const epoch = copyEpoch.current
    copyPending.current = true
    void writeClipboard(text).then((ok) => {
      if (epoch !== copyEpoch.current) return
      copyPending.current = false
      if (!ok) return
      setCopied(true)
      copyTimer.current = window.setTimeout(() => {
        copyTimer.current = null
        setCopied(false)
      }, COPIED_FEEDBACK_MS)
    })
  }, [copied, text])

  return (
    <Button
      variant="outline"
      size="sm"
      className={css.copyButton}
      icon={copied ? <IconCheckOutline16 size={14} /> : <IconCopyOutline16 size={14} />}
      onClick={onCopy}
    >
      {copied ? t('copied') : label}
    </Button>
  )
}

/** One pinned output module: a titled header with its actions over a scrolling body. */
function VideoPromptModule({ title, copyText, copyLabel, actions, t, children }: {
  title: string
  /** Text this module's copy button writes to the clipboard. */
  copyText: string
  copyLabel: string
  /** Extra actions rendered after the copy button (the video handoff slot). */
  actions?: ReactNode
  t: VideoPromptRowProps['t']
  children: ReactNode
}) {
  return (
    <section className={css.module}>
      <header className={css.moduleHead}>
        <span className={css.moduleTitle}>{title}</span>
        <span className={css.moduleActions}>
          <PromptCopyButton text={copyText} label={copyLabel} t={t} />
          {actions}
        </span>
      </header>
      <div className={css.moduleBody}>{children}</div>
    </section>
  )
}

/**
 * Render one `video_to_prompt` call: the generic row with a shot-count summary
 * suffix, then the two pinned output modules — the shot breakdown (as the
 * parsed table when there is one, else its text) and the summary block that
 * carries the reusable generation prompt.
 *
 * A completion whose formatting drifted past the parser leaves both blocks
 * empty; the row then falls back to a single copy action over the whole
 * answer, so the user is never left without a way to take the output.
 * @param props - Tool call lifecycle data and the conversation locale seat.
 * @returns The video-to-prompt tool row.
 */
export function VideoPromptRow({ toolName, block, inspect, t, renderSlot }: VideoPromptRowProps) {
  const model = toolRowModel(toolName, block)
  const card = model.state === 'ok' ? videoPromptCardModel(block) : null
  const output = model.state === 'ok' ? model.output : null
  const storyboard = card === null ? '' : card.storyboard
  const summary = card === null ? '' : card.summary
  const hasStoryboard = card !== null && (card.shots.length > 0 || storyboard.length > 0)
  const hasSummary = summary.length > 0
  // When the two product modules are present, hide the ToolRow expanded
  // bilingual dump — the modules already show the Chinese product view.
  const showModules = hasSummary || hasStoryboard
  // Falls back to the full answer when the vendor's formatting drifted past
  // the parser: the copy action must still hand the user something usable.
  const fallbackText = showModules ? null : output
  const suffix = card === null || card.shots.length === 0
    ? null
    : card.totalSeconds === null
      ? t('videoPrompt.summary.shots', { count: card.shots.length })
      : t('videoPrompt.summary.shotsWithDuration', {
        count: card.shots.length,
        seconds: card.totalSeconds,
      })
  return (
    <div className={css.wrap}>
      <ToolRow
        t={t}
        variant={model.variant}
        toolName={toolName}
        icon={<IconSparkle16 size={14} />}
        title={t(model.titleKey)}
        summary={model.summary}
        summarySuffix={suffix}
        bodyRaw={model.bodyRaw}
        output={showModules ? null : model.output}
        errorSummary={model.errorSummary}
        state={model.state}
        inspect={inspect}
      />
      {showModules && (
        <div className={css.modules}>
          {hasSummary && (
            <VideoPromptModule
              title={t('videoPrompt.module.summary')}
              copyText={summary}
              copyLabel={t('videoPrompt.copy.summary')}
              actions={renderSlot('tool.call.videoPrompt.actions', {
                prompt: card !== null && card.reusablePrompt.length > 0 ? card.reusablePrompt : summary,
              })}
              t={t}
            >
              <VideoSummaryBody
                display={card === null
                  ? {
                    visualStyle: '',
                    audioStyle: '',
                    anchors: '',
                    reusablePrompt: '',
                    hasLabeledFields: false,
                  }
                  : card.summaryDisplay}
                fallback={summary}
                t={t}
              />
            </VideoPromptModule>
          )}
          {card !== null && hasStoryboard && (
            <VideoPromptModule
              title={t('videoPrompt.module.storyboard')}
              copyText={storyboard.length > 0 ? storyboard : (output ?? '')}
              copyLabel={t('videoPrompt.copy.storyboard')}
              t={t}
            >
              {card.shots.length > 0
                ? <VideoShotTable card={card} t={t} />
                : <p className={css.prose}>{storyboard}</p>}
            </VideoPromptModule>
          )}
        </div>
      )}
      {fallbackText !== null && fallbackText.length > 0 && (
        <div className={css.actions}>
          <PromptCopyButton text={fallbackText} label={t('copy')} t={t} />
          {renderSlot('tool.call.videoPrompt.actions', { prompt: fallbackText })}
        </div>
      )}
    </div>
  )
}

/** Register the video-prompt-specific keyed Tool view. */
export const videoPromptToolview = {
  name: 'video-prompt-toolview',
  inject: ['slots'],
  /**
   * Register the two-module row under the model-facing tool name.
   * @param ctx - registrant context; disposal follows the slot registration.
   */
  apply(ctx: Context): void {
    ctx.slots.inject('tool.call.toolview', () =>
      ctx.slots.register({
        name: 'tool.call.toolview',
        key: 'video_to_prompt',
        locale: NS,
        children: {
          'tool.call.videoPrompt.actions': { kind: 'list', scope: 'session' },
        },
      }, VideoPromptRow))
  },
}
