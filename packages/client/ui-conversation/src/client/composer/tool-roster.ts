/**
 * Registered composer tools in slot order, with labels in the active locale.
 * Chips read the roster and selected mode through `ctx.conversation`.
 */

import { resolveSlotLabel } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { SlotRegistry } from '@deepseek-ai/dsh-client-ui-renderer/client'
import type { ObservableSnapshot } from '@deepseek-ai/dsh-client-store'
import type { LocaleRuntime } from '@deepseek-ai/dsh-client-locale/client'

/** One registered composer-tool entry, in tool-row order. */
export interface ComposerTool {
  /** The entry's `conversation.input.left` id, and its composer-focus token. */
  readonly id: string
  /** The entry's resolved list label, in the active locale. */
  readonly label: string
  /**
   * Localized status capsule, when the entry declared `tag`. Absent when the
   * entry has no capsule, so callers render the name alone.
   */
  readonly tag?: string
  /** Entry reached through another control and mounted only while focused. */
  readonly focusedOnly?: true
}

/**
 * Live roster of the registered `conversation.input.left` entries.
 * @param slots - the renderer slot registry (`ctx.slots`).
 * @param locale - active locale and dictionary revision source.
 * @returns an observable snapshot of the winning tools in render order.
 */
export function composerToolRoster(
  slots: SlotRegistry,
  locale: Pick<LocaleRuntime, 'getSnapshot' | 'subscribe'>,
): ObservableSnapshot<readonly ComposerTool[]> {
  let version = -1
  let revision = -1
  let snapshot: readonly ComposerTool[] = []
  const read = (): readonly ComposerTool[] => {
    const nextVersion = slots.getVersion('conversation.input.left')
    const nextRevision = locale.getSnapshot().revision
    if (version === nextVersion && revision === nextRevision) return snapshot
    version = nextVersion
    revision = nextRevision
    const tools: ComposerTool[] = []
    const entries = [...slots.entriesOfSlot('conversation.input.left')]
      .sort((a, b) => (a.options.order ?? 0) - (b.options.order ?? 0))
    for (const entry of entries) {
      const id = entry.options.id
      if (id === undefined) continue
      const label = resolveSlotLabel(entry.options.label) ?? id
      const tag = resolveSlotLabel(entry.options.tag)
      tools.push({ id, label,
        ...(tag === undefined ? {} : { tag }),
        ...(entry.options.focusedOnly === true ? { focusedOnly: true } : {}),
      })
    }
    snapshot = tools
    return snapshot
  }
  return {
    getSnapshot: read,
    subscribe: (fn) => {
      const offSlots = slots.subscribe('conversation.input.left', fn)
      const offLocale = locale.subscribe(fn)
      return () => { offSlots(); offLocale() }
    },
  }
}
