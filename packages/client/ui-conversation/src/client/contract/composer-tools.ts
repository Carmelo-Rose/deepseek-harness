/**
 * Composer-tool facing: re-exports the composer domain's focus, placeholder,
 * and roster so top-level files and sibling domains depend on contract/
 * instead of composer/.
 */
import type { ObservableSnapshot } from '@deepseek-ai/dsh-client-store'
import type { ComposerTool } from '../composer/tool-roster.ts'

export type { ComposerToolFocus, ComposerToolFocusOptions } from '../composer/tool-focus.ts'
export { ComposerToolFocusRegistry } from '../composer/tool-focus.ts'
export type { ComposerToolPlaceholder } from '../composer/tool-placeholder.ts'
export { ComposerToolPlaceholderRegistry } from '../composer/tool-placeholder.ts'
export type { ComposerSendHold } from '../composer/send-hold.ts'
export { ComposerSendHoldRegistry } from '../composer/send-hold.ts'
export type { ComposerTool } from '../composer/tool-roster.ts'
export { composerToolRoster } from '../composer/tool-roster.ts'
export type { ToolPreferencesNotice, ToolPreferencesSnapshot } from '../composer/tool-preferences.ts'

/** Props supplied by the conversation service to a focused composer-tool chip. */
export interface ComposerToolChipInjected {
  /** Take or release composer-tool focus for this entry. */
  setFocus: (id: string | null) => void
  hooks: {
    /** The entry id holding composer-tool focus, or null while none does. */
    toolFocus: ObservableSnapshot<string | null>
    /** Every registered composer tool, in composer row order. */
    toolRoster: ObservableSnapshot<readonly ComposerTool[]>
  }
}
