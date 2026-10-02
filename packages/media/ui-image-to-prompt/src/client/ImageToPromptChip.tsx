import { IconImagePromptOutlineRegular, ModeChip } from '@deepseek-ai/dsh-client-ui-primitives'
import type { ComposerToolChipInjected } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import { IMAGE_TO_PROMPT_TOOL_ID } from './constants.ts'

/** Image-to-prompt chip props. */
export type ImageToPromptChipProps =
  PropsRuntime<'conversation.input.left'>
  & InjectFace<ComposerToolChipInjected>
  & PropsLocale<'imageToPrompt'>

/**
 * Draft the user request, keep the tool selected, and open the composer's file
 * picker so the image the tool reverse-prompts is attached in one gesture.
 * Exiting clears that drafted request when the user has not changed it.
 */
export function ImageToPromptChip({
  inputActions, useInput, pickAttachments, useToolFocus, setFocus, t,
}: ImageToPromptChipProps) {
  const focusedId = useToolFocus(id => id)
  const active = focusedId === IMAGE_TO_PROMPT_TOOL_ID
  const prefill = t('chip.draft')
  // Select the comparison, not the draft, so typing does not re-render the chip.
  const draftIsPrefill = useInput(state => state.draft === prefill)
  // The tool reverse-prompts one attached image, so taking the row also opens
  // the composer's picker: the click is the user gesture the dialog needs.
  const activate = (): void => {
    inputActions.setDraft(prefill)
    setFocus(IMAGE_TO_PROMPT_TOOL_ID)
    pickAttachments()
  }
  // Leaving the mode takes back the request this chip drafted, but only while
  // the draft is still exactly that request: typed or edited text is the
  // user's. The draft write mirrors into the persisted Conversation draft, so
  // a refresh does not restore the abandoned request.
  const exit = (): void => {
    if (draftIsPrefill) inputActions.setDraft('')
    setFocus(null)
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
          icon={<IconImagePromptOutlineRegular size={14} />}
          onClick={activate}
        >
          {t('chip.label')}
        </ModeChip.Segment>
      </ModeChip>
    )
  }

  return (
    <ModeChip focused>
      <ModeChip.Segment kind="identity" label={t('chip.label')} icon={<IconImagePromptOutlineRegular size={14} />}>
        {t('chip.label')}
      </ModeChip.Segment>
      <ModeChip.Exit label={t('chip.close.aria')} onClick={exit} />
    </ModeChip>
  )
}
