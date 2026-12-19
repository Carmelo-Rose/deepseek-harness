import type { RefObject } from 'react'
import { Tooltip } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { ChatViewSlotProps } from '../contract/slots.ts'
import css from './TurnNavigator.module.css'

type Translate = ChatViewSlotProps['t']

function BookmarkIcon({ filled }: { filled: boolean }) {
  return (
    <svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" fill={filled ? 'currentColor' : 'none'}>
      <path d="M3.5 3.5A1.5 1.5 0 0 1 5 2h6a1.5 1.5 0 0 1 1.5 1.5V14L8 11l-4.5 3Z"
        stroke="currentColor" strokeWidth="1.25" strokeLinejoin="round" />
    </svg>
  )
}

/** Independent action beside the non-interactive turn description. */
export function BookmarkButton({ buttonRef, saved, onToggle, onBlur, t }: {
  buttonRef: RefObject<HTMLButtonElement | null>
  saved: boolean
  onToggle: () => void
  onBlur: () => void
  t: Translate
}) {
  const label = t(saved ? 'chat.turnNavigation.removeBookmark' : 'chat.turnNavigation.addBookmark')
  return (
    <Tooltip label={label} side="top" portal delayMs={400}>
      <button ref={buttonRef} className={css.bookmarkAction} type="button" data-turn-bookmark=""
        aria-label={label} aria-pressed={saved} onClick={onToggle} onBlur={onBlur}>
        <BookmarkIcon filled={saved} />
      </button>
    </Tooltip>
  )
}
