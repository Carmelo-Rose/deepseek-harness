import { Button, IconImagePromptOutlineRegular, ModeChip } from '@deepseek-ai/dsh-client-ui-primitives'
import { useCallback, useEffect, useRef } from 'react'
import type { ComposerToolChipInjected, PickedAttachments } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import { IMAGE_TO_PROMPT_TOOL_ID } from './constants.ts'
import css from './ImageToPromptChip.module.css'

/** Image-to-prompt chip props. */
export type ImageToPromptChipProps =
  PropsRuntime<'conversation.input.left'>
  & InjectFace<ComposerToolChipInjected>
  & PropsLocale<'imageToPrompt'>

/**
 * Draft the user request, keep the tool selected, and open the composer's file
 * picker so the image the tool reverse-prompts is attached in one gesture.
 * Exiting clears that drafted request when the user has not changed it, and
 * takes back the image(s) this chip's own pick attached.
 */
export function ImageToPromptChip({
  inputActions, useInput, pickAttachments, useToolFocus, setFocus, registerActivation, t,
}: ImageToPromptChipProps) {
  const focusedId = useToolFocus(id => id)
  const active = focusedId === IMAGE_TO_PROMPT_TOOL_ID
  const attachmentCount = useInput(state => state.attachmentIds.length)
  const prefill = t('chip.draft')
  // Select the comparison, not the draft, so typing does not re-render the chip.
  const draftIsPrefill = useInput(state => state.draft === prefill)
  // Attachments this chip's own picks added; anything attached another way is
  // not ours to remove.
  const picked = useRef<PickedAttachments[]>([])
  // The tool reverse-prompts one attached image, so taking the row also opens
  // the composer's picker: the click is the user gesture the dialog needs.
  const activate = useCallback((): void => {
    // A fresh entry owns only what it picks from here on: an earlier visit
    // that ended some other way (another tool took the row) handed its
    // attachments to the user.
    picked.current = []
    inputActions.setDraft(prefill)
    setFocus(IMAGE_TO_PROMPT_TOOL_ID)
    pickAttachments((batch) => { picked.current.push(batch) })
  }, [inputActions, pickAttachments, prefill, setFocus, t])
  useEffect(() => registerActivation(activate), [activate, registerActivation])
  // Leaving the mode takes back the request this chip drafted, but only while
  // the draft is still exactly that request: typed or edited text is the
  // user's. The draft write mirrors into the persisted Conversation draft, so
  // a refresh does not restore the abandoned request.
  const exit = (): void => {
    if (draftIsPrefill) inputActions.setDraft('')
    // The picked image belongs to the abandoned request too: leaving it would
    // keep Send enabled for an image with no prompt.
    for (const batch of picked.current) batch.remove()
    picked.current = []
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
          compact={t('chip.compact')}
          onClick={activate}
        >
          {t('chip.label')}
        </ModeChip.Segment>
      </ModeChip>
    )
  }

  return (
    <>
      <ModeChip focused>
        <ModeChip.Segment kind="identity" label={t('chip.label')} icon={<IconImagePromptOutlineRegular size={14} />}>
          {t('chip.label')}
        </ModeChip.Segment>
        <ModeChip.Exit label={t('chip.close.aria')} onClick={exit} />
      </ModeChip>
      <span className={css.hold}>
        {attachmentCount === 0 ? <span className={css.hint}>{t('chip.needImage')}</span> : null}
        <Button variant="outline" size="sm" onClick={() => { pickAttachments((batch) => { picked.current.push(batch) }) }}>
          {t('chip.upload')}
        </Button>
      </span>
    </>
  )
}
