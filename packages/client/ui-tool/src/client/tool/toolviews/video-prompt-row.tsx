// video_to_prompt toolview: the bilingual analysis keeps the generic ToolRow
// chrome, and a tool-owned action bar (copy the reusable generation prompt +
// the video handoff slot) sits pinned under the row. The bar shows whenever
// the call succeeded, without expanding the row, because that prompt is the
// product output the user acts on next.
//
// The shot table is the opposite call: a twenty-shot table pinned under every
// row would bury the conversation, so it stays inside the collapsible body and
// the collapsed row advertises only the shot count and total runtime.

import { useCallback, useEffect, useRef, useState } from 'react'
import type { Context } from '@deepseek-ai/cordis'
import {
  IconCheckOutline16, IconCopyOutline16, IconSparkle16, Tooltip, writeClipboard,
} from '@deepseek-ai/dsh-client-ui-primitives'
import type { PropsLocale, PropsRenderSlots } from '@deepseek-ai/dsh-client-ui-slots'
import type { ToolCallViewProps } from '../../contract/slots.ts'
import { CONVERSATION_NS as NS } from '../../locale.ts'
import { toolRowModel } from '../models/tool-call-model.ts'
import { videoPromptCardModel } from '../models/video-prompt-card-model.ts'
import { ToolRow } from '../components/ToolRow.tsx'
import css from './VideoPromptRow.module.css'

type VideoPromptRowProps = ToolCallViewProps
  & PropsLocale<'conversation'>
  & PropsRenderSlots<'tool.call.videoPrompt.actions'>

function PromptCopyButton({ text, t }: {
  text: string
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
      }, 1000)
    })
  }, [copied, text])

  return (
    <Tooltip label={copied ? t('copied') : t('copy')} side="top">
      <button
        type="button"
        className={css.copyButton}
        aria-label={copied ? t('copied') : t('copy')}
        onClick={onCopy}
      >
        {copied ? <IconCheckOutline16 /> : <IconCopyOutline16 />}
      </button>
    </Tooltip>
  )
}

/**
 * Render one `video_to_prompt` call: the generic row with a shot-count summary
 * suffix, the parsed shot table inside the expanded body, and a pinned action
 * bar (copy the reusable prompt, then the video handoff slot) whenever the
 * call succeeded and a prompt was parsed.
 * @param props - Tool call lifecycle data and the conversation locale seat.
 * @returns The video-to-prompt tool row.
 */
export function VideoPromptRow({ toolName, block, inspect, t, renderSlot }: VideoPromptRowProps) {
  const model = toolRowModel(toolName, block)
  const card = model.state === 'ok' ? videoPromptCardModel(block) : null
  // Falls back to the full answer when the vendor's formatting drifted past
  // the parser: the copy button must still hand the user something usable.
  const copyText = card !== null && card.reusablePrompt.length > 0
    ? card.reusablePrompt
    : model.state === 'ok' ? model.output : null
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
        output={model.output}
        errorSummary={model.errorSummary}
        videoShots={card}
        state={model.state}
        inspect={inspect}
      />
      {copyText !== null && copyText.length > 0 && (
        <div className={css.actions}>
          <PromptCopyButton text={copyText} t={t} />
          {renderSlot('tool.call.videoPrompt.actions', { prompt: copyText })}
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
   * Register the table-and-copy row under the model-facing tool name.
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
