/** More-menu entry that opens the character desk without taking composer focus. */

import { useCallback, useEffect } from 'react'
import { IconUserOutlineRegular, ModeChip } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import { toggleCharacterDesk } from './character-desk-window.ts'

/** `conversation.input.left` id for the character desk. */
export const CHARACTER_DESK_TOOL_ID = 'character-desk'

/** Props supplied by the composer tool slot. */
export type CharacterDeskChipProps =
  PropsRuntime<'conversation.input.left'> & PropsLocale<'image2'>

/**
 * Register the More-menu activation. The row hides this control because it is not pinned.
 * @param props - locale and the shortcut activation registry.
 * @returns a ModeChip used only while the shortcut row measures entries.
 */
export function CharacterDeskChip({ t, registerActivation, sessionId }: CharacterDeskChipProps) {
  const activate = useCallback(() => { toggleCharacterDesk(sessionId) }, [sessionId])
  useEffect(() => registerActivation(activate), [activate, registerActivation])
  return (
    <ModeChip>
      <ModeChip.Segment
        kind="identity"
        label={t('character.chip.label')}
        icon={<IconUserOutlineRegular size={14} />}
        onClick={activate}
      >
        {t('character.chip.label')}
      </ModeChip.Segment>
    </ModeChip>
  )
}
