// image_to_prompt toolview: the reverse-engineered prompt keeps the generic
// ToolRow chrome, and the reverse-prompt handoff action (the
// `tool.call.imagePrompt.actions` slot, e.g. 用它生图) sits pinned to the
// trailing edge of the row header. It renders whenever the call succeeded,
// without expanding the row, because the prompt is the product output the user
// acts on next. Copying the prompt is the answer code-block's job, so the row
// itself stays lean.

import type { Context } from '@deepseek-ai/cordis'
import { IconSparkleRegular } from '@deepseek-ai/dsh-client-ui-primitives'
import type { PropsLocale, PropsRenderSlots } from '@deepseek-ai/dsh-client-ui-slots'
import type { ToolCallViewProps } from '../../contract/slots.ts'
import { CONVERSATION_NS as NS } from '../../locale.ts'
import { toolRowModel } from '../models/tool-call-model.ts'
import { ToolRow } from '../components/ToolRow.tsx'

type ImagePromptRowProps = ToolCallViewProps
  & PropsLocale<'conversation'>
  & PropsRenderSlots<'tool.call.imagePrompt.actions'>

/**
 * Render one `image_to_prompt` call: the generic row, with the reverse-prompt
 * handoff action pinned to the trailing edge of the row header whenever the
 * call succeeded — no expand needed. Copying the prompt is left to the answer's
 * code block, so the row carries no copy button of its own.
 * @param props - Tool call lifecycle data and the conversation locale seat.
 * @returns The image-to-prompt tool row.
 */
export function ImagePromptRow({ toolName, block, inspect, useDisclosure, t, renderSlot }: ImagePromptRowProps) {
  const model = toolRowModel(toolName, block)
  const prompt = model.state === 'ok' ? model.output : null
  return (
    <ToolRow
      useDisclosure={useDisclosure}
      t={t}
      variant={model.variant}
      toolName={toolName}
      icon={<IconSparkleRegular size={14} />}
      title={t(model.titleKey)}
      summary={model.summary}
      bodyRaw={model.bodyRaw}
      output={model.output}
      errorSummary={model.errorSummary}
      state={model.state}
      inspect={inspect}
      trailing={prompt !== null ? renderSlot('tool.call.imagePrompt.actions', { prompt }) : undefined}
    />
  )
}

/** Register the image-prompt-specific keyed Tool view. */
export const imagePromptToolview = {
  name: 'image-prompt-toolview',
  inject: ['slots'],
  /**
   * Register the reverse-prompt handoff row under the model-facing tool name.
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
