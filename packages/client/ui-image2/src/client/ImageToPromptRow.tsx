/**
 * image_to_prompt toolview: the reverse-engineered prompt plus Image2's
 * composer-handoff action slot.
 */

import type { PropsLocale, PropsRenderSlots } from '@deepseek-ai/dsh-client-ui-slots'
import type { ToolCallViewProps } from '@deepseek-ai/dsh-client-ui-tool/client'
import css from './GenerateImageRow.module.css'

/** Full image_to_prompt row props: the keyed toolview shares plus the handoff outlet. */
export type ImageToPromptRowProps = ToolCallViewProps
  & PropsRenderSlots<'tool.call.imagePrompt.actions'>
  & PropsLocale<'image2'>

/** Settled reverse-engineered prompt text, or null while running or on error. */
function resultPrompt(block: ToolCallViewProps['block']): string | null {
  if (!('kind' in block) || block.kind !== 'tool-result' || block.isError) return null
  const text = block.content
    .filter((item): item is { type: 'text'; text: string } => item.type === 'text')
    .map(item => item.text)
    .join('')
  return text === '' ? null : text
}

/**
 * Render one `image_to_prompt` call and, when settled, the Image2 handoff slot.
 * @param props - Tool call lifecycle data, the handoff outlet, and the image2 locale seat.
 * @returns the image_to_prompt tool row.
 */
export function ImageToPromptRow({ toolName, block, renderSlot, t }: ImageToPromptRowProps) {
  const running = !('kind' in block)
  const prompt = resultPrompt(block)
  return (
    <div className={css.card} data-tool={toolName} data-state={running ? 'running' : prompt === null ? 'error' : 'ok'}>
      <div className={css.row}>
        <span className={css.title}>{t('prompt.title')}</span>
        <span className={css.separator} aria-hidden />
        <span className={css.summary}>{running ? t('prompt.running') : prompt ?? ''}</span>
      </div>
      {prompt !== null && renderSlot('tool.call.imagePrompt.actions', { prompt })}
    </div>
  )
}
