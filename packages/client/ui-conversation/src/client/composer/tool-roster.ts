/**
 * Composer tool roster: the {id,label} of every registered
 * `conversation.input.left` entry, in tool-row order.
 *
 * The InputBar no longer hands a tool roster or focus id down as owner props
 * — the composer-left slot has no owner. A composer-tool chip that needs the
 * roster for its own mode switcher reads it through `ctx.conversation`
 * (a plugin cannot value-import a sibling plugin); focus is read from
 * `ctx.conversation.toolFocus`.
 */

import { resolveSlotLabel } from '@deepseek-ai/dsh-client-ui-slots'
import type { SlotRegistry } from '@deepseek-ai/dsh-client-ui-renderer/client'
import type { ObservableSnapshot } from '@deepseek-ai/dsh-client-store'

/** One registered composer-tool entry, in tool-row order. */
export interface ComposerTool {
  /** The entry's `conversation.input.left` id, and its composer-focus token. */
  readonly id: string
  /** The entry's resolved list label, in the active locale. */
  readonly label: string
}

/**
 * Live roster of the registered `conversation.input.left` entries.
 * @param slots - the renderer slot registry (`ctx.slots`).
 * @returns an observable snapshot of the roster in registration order.
 */
export function composerToolRoster(
  slots: SlotRegistry,
): ObservableSnapshot<readonly ComposerTool[]> {
  const read = (): readonly ComposerTool[] => {
    const tools: ComposerTool[] = []
    for (const entry of slots.entries('conversation.input.left')) {
      const id = entry.options.id
      if (id === undefined) continue
      tools.push({ id, label: resolveSlotLabel(entry.options.label) ?? id })
    }
    return tools
  }
  let snapshot = read()
  return {
    getSnapshot: () => snapshot,
    subscribe: fn => slots.subscribe('conversation.input.left', () => {
      snapshot = read()
      fn()
    }),
  }
}
