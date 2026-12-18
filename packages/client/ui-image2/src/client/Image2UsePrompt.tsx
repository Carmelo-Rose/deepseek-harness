import type { InjectFace, PropsLocale, PropsRuntime, PropsStore } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { createImage2Store } from './stores.ts'
import css from './Image2UsePrompt.module.css'

/** Injected face of the reverse-prompt handoff action. */
export interface Image2UsePromptInjected {
  /** Give Image2 the composer tool focus so the mode is on when the draft lands. */
  setFocus: () => void
}

/** Extra output action on an `image_to_prompt` row. */
export type Image2UsePromptProps =
  PropsRuntime<'tool.call.imagePrompt.actions'>
  & PropsStore<ReturnType<typeof createImage2Store>>
  & InjectFace<Image2UsePromptInjected>
  & PropsLocale<'image2'>

/**
 * Copy the reverse-engineered prompt into the composer and enter Image2 mode.
 * Does not attach the original image.
 */
export function Image2UsePrompt({ prompt, inputActions, setFocus, t }: Image2UsePromptProps) {
  return (
    <button
      type="button"
      className={css.action}
      onClick={() => {
        inputActions.setDraft(prompt)
        setFocus()
      }}
    >
      {t('handoff.usePrompt')}
    </button>
  )
}
