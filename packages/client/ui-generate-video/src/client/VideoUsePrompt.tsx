/** Video reverse-prompt handoff into the editable composer. */
import { Button } from '@deepseek-ai/dsh-client-ui-primitives'
import type { InjectFace, PropsLocale, PropsRuntime, PropsStore } from '@deepseek-ai/dsh-client-ui-slots'
import { DEFAULT_RESOLUTION, type createVideoStore } from './settings.ts'

/** Focus operation shared with the video composer registration. */
export interface VideoUsePromptInjected {
  activate: () => void
}

/** Props of the existing video-prompt action slot. */
export type VideoUsePromptProps = PropsRuntime<'tool.call.videoPrompt.actions'>
  & InjectFace<VideoUsePromptInjected>
  & Pick<PropsStore<ReturnType<typeof createVideoStore>>, 'actions'>
  & PropsLocale<'generateVideo'>

/**
 * Stage a reusable prompt for review; clicking never submits a paid generation.
 *
 * A duration arrives only with a generation-sized segment, so the composer
 * learns a length exactly when the prompt describes something one generation
 * can cover — the whole video's reusable prompt deliberately carries none.
 * Restoring also clears the previous draft's template, references, and audio,
 * which belong to that generation rather than to this segment.
 */
export function VideoUsePrompt({
  prompt, aspectRatio, durationSeconds, inputActions, actions, activate, t,
}: VideoUsePromptProps) {
  return <Button size="sm" variant="outline" onClick={() => {
    if (aspectRatio !== undefined && durationSeconds !== undefined) {
      actions.restore({ aspectRatio, resolution: DEFAULT_RESOLUTION, duration: durationSeconds })
    } else if (aspectRatio !== undefined) {
      actions.setAspectRatio(aspectRatio)
    }
    inputActions.setDraft(prompt)
    activate()
  }}>{t('handoff')}</Button>
}
