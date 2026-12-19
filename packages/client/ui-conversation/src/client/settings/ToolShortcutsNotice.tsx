/** App-wide save outcome for pinned composer-tool preferences. */

import { useCallback } from 'react'
import { Toast, IconWarningTriangleOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { ObservableSnapshot } from '@deepseek-ai/dsh-client-store'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { ToolPreferencesNotice } from '../contract/composer-tools.ts'

/** Notice source and sequence-guarded dismissal callback. */
export interface ToolShortcutsNoticeInjected {
  /** Latest save result, or `null` when no toast is visible. */
  hooks: { notice: ObservableSnapshot<ToolPreferencesNotice | null> }
  /** Clear the notice if its sequence is still current. */
  clear: (sequence: number) => void
}

/** Props for the root shell overlay. */
export type ToolShortcutsNoticeProps =
  PropsRuntime<'shell.overlay'>
  & PropsLocale<'conversation'>
  & InjectFace<ToolShortcutsNoticeInjected>

/**
 * Keep save feedback alive independently of the settings tab.
 * @param props - notice source, dismissal callback, and localized copy.
 * @returns the app-wide toast, or nothing when no write has settled.
 */
export function ToolShortcutsNotice({ useNotice, clear, t }: ToolShortcutsNoticeProps) {
  const notice = useNotice(value => value)
  const dismiss = useCallback(() => {
    if (notice !== null) clear(notice.sequence)
  }, [clear, notice])
  if (notice === null) return null
  const saved = notice.kind === 'saved'
  return (
    <Toast
      key={notice.sequence}
      text={t(saved ? 'shortcuts.saved' : 'shortcuts.failed')}
      {...saved ? { tone: 'success' as const, live: 'status' as const } : {
        icon: <IconWarningTriangleOutlineRegular size={16} />,
      }}
      onDone={dismiss}
    />
  )
}
