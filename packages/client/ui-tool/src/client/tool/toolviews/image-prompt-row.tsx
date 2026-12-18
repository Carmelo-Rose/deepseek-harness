/** Image reverse-prompt result and handoff controls. */

import type { Context } from '@deepseek-ai/cordis'
import { CodeBlock, IconSparkleRegular } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { PropsLocale, PropsRenderSlots } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { ToolCallViewProps } from '../../contract/slots.ts'
import { CONVERSATION_NS as NS } from '../../locale.ts'
import { toolRowModel } from '../models/tool-call-model.ts'
import { ToolRow } from '../components/ToolRow.tsx'
import { codeToolbarLabels } from '../models/primitive-labels.ts'
import css from './ImagePromptRow.module.css'

type ImagePromptRowProps = ToolCallViewProps
  & PropsLocale<'conversation'>
  & PropsRenderSlots<'tool.call.imagePrompt.actions'>

/**
 * Show the successful prompt with its copy control outside the tool disclosure.
 * @param props - Tool lifecycle data, locale, and prompt handoff slot.
 * @returns The tool row and immediately readable prompt.
 */
export function ImagePromptRow({ toolName, block, inspect, useDisclosure, t, renderSlot }: ImagePromptRowProps) {
  const model = toolRowModel(toolName, block)
  const prompt = model.state === 'ok' ? model.output : null
  return (
    <div className={css.wrap}>
      <ToolRow
        useDisclosure={useDisclosure}
        t={t}
        variant={model.variant}
        toolName={toolName}
        icon={<IconSparkleRegular size={14} />}
        title={t(model.titleKey)}
        summary={model.summary}
        bodyRaw={model.bodyRaw}
        output={prompt === null ? model.output : null}
        errorSummary={model.errorSummary}
        state={model.state}
        inspect={inspect}
        trailing={prompt !== null ? renderSlot('tool.call.imagePrompt.actions', { prompt }) : undefined}
      />
      {prompt !== null && (
        <div className={css.output}>
          <CodeBlock code={prompt} lang="text" copyLabel={t('copy')} copiedLabel={t('copied')}
            toolbarLabels={codeToolbarLabels(t)} />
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
