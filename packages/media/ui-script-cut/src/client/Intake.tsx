/** Composer chip that drafts a plain-language cut request and picks one video. */
import { useCallback, useEffect, useRef, useState } from 'react'
import { Button, IconScriptCutOutlineRegular, ModeChip } from '@deepseek-ai/dsh-client-ui-primitives'
import type { ComposerToolChipInjected, PickedAttachments } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import css from './Intake.module.css'

/** Intake callbacks projected by the plugin's apply closure. */
export interface IntakeInjected extends ComposerToolChipInjected {
  /** Focus the composer after the chip writes its draft. */
  focusInput: () => void
}
type Props = PropsRuntime<'conversation.input.left'> & InjectFace<IntakeInjected> & PropsLocale<'scriptCut'>

/**
 * Render the composer chip for one-click script-cut intake.
 * @param props - framework composer capabilities and localized copy.
 * @returns chip that drafts a request and opens the attachment picker.
 */
export function Intake({
  inputActions, useInput, pickAttachments, useToolFocus, setFocus, registerActivation, focusInput, t,
}: Props) {
  const focusedId = useToolFocus(id => id)
  const active = focusedId === 'script-cut'
  const attachmentCount = useInput(state => state.attachmentIds.length)
  const [prefill, setPrefill] = useState<string | null>(null)
  // Select the comparison, not the draft, so typing does not re-render the chip.
  const draftIsPrefill = useInput(state => prefill !== null && state.draft === prefill)
  // Attachments this chip's own picks added; anything attached another way is
  // not ours to remove.
  const picked = useRef<PickedAttachments[]>([])

  /** Replace the draft with this chip's request and remember it for exit. */
  const writeDraft = (text: string): void => {
    setPrefill(text)
    inputActions.setDraft(text)
  }

  const activate = useCallback((): void => {
    // A fresh entry owns only what it picks from here on: an earlier visit
    // that ended some other way (another tool took the row) handed its
    // attachments to the user.
    picked.current = []
    setFocus('script-cut')
    writeDraft(t('chip.draft.trim'))
    pickAttachments((batch) => { picked.current.push(batch) })
    focusInput()
  }, [focusInput, inputActions, pickAttachments, setFocus, t])
  useEffect(() => registerActivation(activate), [activate, registerActivation])

  // Another composer tool holds the row: it renders alone, so this entry
  // contributes nothing until focus returns to null.
  if (focusedId !== null && !active) return null

  if (!active) {
    return (
      <ModeChip>
        <ModeChip.Segment
          kind="identity"
          label={t('label.trim')}
          icon={<IconScriptCutOutlineRegular size={14} />}
          onClick={activate}
        >
          {t('label.trim')}
        </ModeChip.Segment>
      </ModeChip>
    )
  }

  const tip = attachmentCount === 0 ? t('upload') : attachmentCount > 1 ? t('oneVideo') : null

  return <>
    <ModeChip focused>
      <ModeChip.Segment kind="identity" label={t('label.trim')} icon={<IconScriptCutOutlineRegular size={14} />}>
        {t('label.trim')}
      </ModeChip.Segment>
      <ModeChip.Exit
        label={t('close')}
        onClick={() => {
          // Only an untouched request is taken back: edited text is the
          // user's. The draft write mirrors into the persisted Conversation
          // draft, so a refresh does not restore the abandoned request.
          if (draftIsPrefill) inputActions.setDraft('')
          for (const batch of picked.current) batch.remove()
          picked.current = []
          setPrefill(null)
          setFocus(null)
        }}
      />
    </ModeChip>
    <span className={css.hold}>
      {tip !== null && <span className={css.hint} role="status">{tip}</span>}
      <Button variant="outline" size="sm" onClick={() => { pickAttachments((batch) => { picked.current.push(batch) }) }}>
        {t('chooseVideo')}
      </Button>
    </span>
  </>
}
