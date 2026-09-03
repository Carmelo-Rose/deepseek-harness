import { IconSparkle16, ModeChip } from '@deepseek-ai/dsh-client-ui-primitives'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import { IMAGE_TO_PROMPT_TOOL_ID } from './constants.ts'

/** Injected callbacks used by the image-to-prompt composer chip. */
export interface ImageToPromptChipInjected {
  /** Take or release composer tool focus for this entry. */
  setFocus: (id: string | null) => void
}

/** Image-to-prompt chip props. */
export type ImageToPromptChipProps =
  PropsRuntime<'conversation.input.left'>
  & InjectFace<ImageToPromptChipInjected>
  & PropsLocale<'imageToPrompt'>

/**
 * Draft the user request and keep the tool selected so the composer invites an
 * image attachment before the user sends the message.
 */
export function ImageToPromptChip({
  inputActions, tools, focusedId, setFocus, t,
}: ImageToPromptChipProps) {
  const active = focusedId === IMAGE_TO_PROMPT_TOOL_ID
  const activate = (): void => {
    inputActions.setDraft(t('chip.draft'))
    setFocus(IMAGE_TO_PROMPT_TOOL_ID)
  }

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
      <ModeChip.Back
        label={t('chip.switch.aria')}
        items={tools.map(tool => ({ id: tool.id, label: tool.label }))}
        selectedId={IMAGE_TO_PROMPT_TOOL_ID}
        onSelect={setFocus}
      />
      <ModeChip.Segment kind="identity" label={t('chip.label')} icon={<IconSparkle16 size={14} />}>
        {t('chip.label')}
      </ModeChip.Segment>
      <ModeChip.Exit label={t('chip.close.aria')} onClick={() => { setFocus(null) }} />
    </ModeChip>
  )
}
