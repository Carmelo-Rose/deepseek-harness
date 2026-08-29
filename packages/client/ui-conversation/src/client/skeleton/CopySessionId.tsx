/** Session-header utility: copy the current Session id to the clipboard. */
import { useCallback, useState } from 'react'
import { IconCheckOutline16, IconCopyOutline16, Tooltip, writeClipboard } from '@deepseek-ai/dsh-client-ui-primitives'
import type { ConversationSessionHeaderSlotProps } from '../contract/slots.ts'
import css from './ConversationRoot.module.css'

/** How long the copied glyph stays after a successful write, in ms. */
const COPIED_FEEDBACK_MS = 1000

/**
 * Copy-session-id control registered on `conversation.session.header.utilities`.
 * @param props - session-header runtime plus conversation locale.
 * @returns the copy button.
 */
export function CopySessionId({ sessionId, t }: Pick<ConversationSessionHeaderSlotProps, 'sessionId' | 't'>) {
  const [copied, setCopied] = useState(false)
  const onCopy = useCallback(() => {
    if (copied) return
    void writeClipboard(sessionId).then((ok) => {
      if (!ok) return
      setCopied(true)
      window.setTimeout(() => { setCopied(false) }, COPIED_FEEDBACK_MS)
    })
  }, [copied, sessionId])
  const label = copied ? t('copied') : t('header.copySessionId')
  return (
    <Tooltip label={label} side="bottom" delayMs={500}>
      <button type="button" className={css.copySessionId} aria-label={label} onClick={onCopy}>
        {copied ? <IconCheckOutline16 size={14} /> : <IconCopyOutline16 size={14} />}
      </button>
    </Tooltip>
  )
}
