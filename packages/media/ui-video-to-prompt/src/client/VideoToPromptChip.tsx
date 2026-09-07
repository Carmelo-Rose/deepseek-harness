import { IconSparkle16, ModeChip } from '@deepseek-ai/dsh-client-ui-primitives'
import type { ComposerTool } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { ObservableSnapshot } from '@deepseek-ai/dsh-client-store'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import { VIDEO_TO_PROMPT_TOOL_ID } from './constants.ts'

/** Injected callbacks and sources used by the video-to-prompt composer chip. */
export interface VideoToPromptChipInjected {
  /** Take or release composer tool focus for this entry. */
  setFocus: (id: string | null) => void
  hooks: {
    /** The entry id holding composer tool focus, or null while none does. */
    toolFocus: ObservableSnapshot<string | null>
    /** Every registered composer tool in row order, for the mode switcher. */
    toolRoster: ObservableSnapshot<readonly ComposerTool[]>
  }
}

/** Video-to-prompt chip props. */
export type VideoToPromptChipProps =
  PropsRuntime<'conversation.input.left'>
  & InjectFace<VideoToPromptChipInjected>
  & PropsLocale<'videoToPrompt'>

/**
 * Draft the user request, keep the tool selected, and open the composer's file
 * picker so the video the tool reverse-prompts is attached in one gesture.
 */
export function VideoToPromptChip({
  inputActions, pickAttachments, useToolFocus, setFocus, t,
}: VideoToPromptChipProps) {
  const focusedId = useToolFocus(id => id)
  const active = focusedId === VIDEO_TO_PROMPT_TOOL_ID
  // A picked video is a non-image draft: the composer uploads it on pick and
  // the LLM layer resolves the durable ref to an execution-world path, which
  // is what the model passes as `videoPath`. Pasting a public link instead
  // still works, so the draft names both routes.
  const activate = (): void => {
    inputActions.setDraft(t('chip.draft'))
    setFocus(VIDEO_TO_PROMPT_TOOL_ID)
    pickAttachments()
  }

  // Another composer tool holds the row: it renders alone, so this entry
  // contributes nothing until focus returns to null.
  if (focusedId !== null && !active) return null

  if (!active) {
    return (
      <ModeChip>
        <ModeChip.Segment
          kind="identity"
          label={t('chip.open.aria')}
          icon={<IconSparkle16 size={14} />}
          onClick={activate}
        >
          {t('chip.label')}
        </ModeChip.Segment>
      </ModeChip>
    )
  }

  return (
    <ModeChip focused>
      <ModeChip.Segment kind="identity" label={t('chip.label')} icon={<IconSparkle16 size={14} />}>
        {t('chip.label')}
      </ModeChip.Segment>
      <ModeChip.Exit label={t('chip.close.aria')} onClick={() => { setFocus(null) }} />
    </ModeChip>
  )
}
