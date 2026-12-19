/** Video reverse-prompt handoff into the editable composer. */
import { useCallback } from 'react'
import { Button } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'

/** Focus operation shared with the video composer registration. */
export interface VideoUsePromptInjected {
  activate: () => void
}

/** Props of the existing video-prompt action slot. */
export type VideoUsePromptProps = PropsRuntime<'tool.call.videoPrompt.actions'>
  & InjectFace<VideoUsePromptInjected> & PropsLocale<'generateVideo'>

/** Stage a reusable prompt for review; clicking never submits a paid generation. */
export function VideoUsePrompt({ prompt, inputActions, activate, t }: VideoUsePromptProps) {
  const handoff = useCallback(() => { inputActions.setDraft(prompt); activate() }, [inputActions, prompt, activate])
  return <Button size="sm" variant="outline" onClick={handoff}>{t('handoff')}</Button>
}
