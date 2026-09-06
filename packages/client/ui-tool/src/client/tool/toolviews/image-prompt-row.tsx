// image_to_prompt toolview: the reverse-engineered prompt keeps the generic
// ToolRow chrome, and a tool-owned action bar (copy + the reverse-prompt
// handoff slot) sits pinned under the row. The bar shows whenever the call
// succeeded, without expanding the row, because the prompt is the product
// output the user acts on next.

import { useCallback, useEffect, useRef, useState } from 'react'
import type { Context } from '@deepseek-ai/cordis'
import {
  IconCheckOutline16, IconCopyOutline16, IconSparkle16, Tooltip, writeClipboard,
} from '@deepseek-ai/dsh-client-ui-primitives'
import type { PropsLocale, PropsRenderSlots } from '@deepseek-ai/dsh-client-ui-slots'
import type { ToolCallViewProps } from '../../contract/slots.ts'
import { CONVERSATION_NS as NS } from '../../locale.ts'
import { toolRowModel } from '../models/tool-call-model.ts'
import { ToolRow } from '../components/ToolRow.tsx'
import css from './ImagePromptRow.module.css'

type ImagePromptRowProps = ToolCallViewProps
  & PropsLocale<'conversation'>
  & PropsRenderSlots<'tool.call.imagePrompt.actions'>

function PromptCopyButton({ text, t }: {
  text: string
  t: ImagePromptRowProps['t']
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
 * Render one `image_to_prompt` call: the generic row, plus a pinned action bar
 * (copy the prompt, then the reverse-prompt handoff slot) shown under the row
 * whenever the call succeeded — no expand needed.
 * @param props - Tool call lifecycle data and the conversation locale seat.
 * @returns The image-to-prompt tool row.
 */
export function ImagePromptRow({ toolName, block, inspect, t, renderSlot }: ImagePromptRowProps) {
  const model = toolRowModel(toolName, block)
  const prompt = model.state === 'ok' ? model.output : null
  return (
    <div className={css.wrap}>
      <ToolRow
        t={t}
        variant={model.variant}
        toolName={toolName}
        icon={<IconSparkle16 size={14} />}
        title={t(model.titleKey)}
        summary={model.summary}
        bodyRaw={model.bodyRaw}
        output={model.output}
        errorSummary={model.errorSummary}
        state={model.state}
        inspect={inspect}
      />
      {prompt !== null && (
        <div className={css.actions}>
          <PromptCopyButton text={prompt} t={t} />
          {renderSlot('tool.call.imagePrompt.actions', { prompt })}
        </div>
      )}
    </div>
  )
}

/** Register the image-prompt-specific keyed Tool view. */
export const imagePromptToolview = {
  name: 'image-prompt-toolview',
  inject: ['slots'],
  /**
   * Register the copy-enabled row under the model-facing tool name.
   * @param ctx - registrant context; disposal follows the slot registration.
   */
  apply(ctx: Context): void {
    ctx.slots.inject('tool.call.toolview', () =>
      ctx.slots.register({
        name: 'tool.call.toolview',
        key: 'image_to_prompt',
        locale: NS,
        children: {
          'tool.call.imagePrompt.actions': { kind: 'list', scope: 'session' },
        },
      }, ImagePromptRow))
  },
}
