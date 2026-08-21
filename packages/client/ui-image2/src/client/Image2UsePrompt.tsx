import type { PropsLocale, PropsRuntime, PropsStore } from '@deepseek-ai/dsh-client-ui-slots'
import type { createImage2Store } from './stores.ts'
import css from './Image2UsePrompt.module.css'

/** Extra output action on an `image_to_prompt` row. */
export type Image2UsePromptProps =
  PropsRuntime<'tool.call.imagePrompt.actions'>
  & PropsStore<ReturnType<typeof createImage2Store>>
  & PropsLocale<'image2'>

/**
 * Copy the reverse-engineered prompt into the composer and enter Image2 mode.
 * Does not attach the original image.
 */
export function Image2UsePrompt({ prompt, inputActions, actions, t }: Image2UsePromptProps) {
  return (
    <button
      type="button"
      className={css.action}
      onClick={() => {
        inputActions.setDraft(prompt)
        actions.setActive(true)
      }}
    >
      {t('handoff.usePrompt')}
    </button>
  )
}
