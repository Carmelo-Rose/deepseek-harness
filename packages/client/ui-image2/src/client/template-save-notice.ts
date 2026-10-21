/**
 * The one success notice for “save as inspiration template”.
 *
 * History rows and settled job cards both call the composer's `saveTemplate`.
 * That function reports here after the Host has stored the template and put
 * its id first in the arrangement. One `shell.overlay` entry renders the
 * notice, so it outlives the naming dialog. View asks the focused Image2 dock
 * to scroll the new card into the track, or to open Manage templates on that
 * row when the track is folded. A save raised from the history dialog leaves
 * that dialog open over both, so the dock closes it before it locates anything.
 *
 * The notice is workspace-wide and names no Session, so View cannot pick one
 * to hand the composer to. While Image2 does not hold the composer the request
 * simply waits, and it applies the next time the dock takes focus; switching
 * the reader's composer tool from a toast would change what their next Send
 * does.
 */

import type { ObservableSnapshot } from '@deepseek-ai/dsh-client-store'

/** How long a just-saved card keeps its locate emphasis. */
export const IMAGE2_SAVED_TEMPLATE_HIGHLIGHT_MS = 1600

/** One saved-template success notice. `seq` remounts the banner on a repeat. */
export interface Image2TemplateSaveNotice {
  readonly seq: number
  readonly id: string
  readonly title: string
}

/** A View press: locate this template in the track or the manage dialog. */
export interface Image2TemplateReveal {
  readonly seq: number
  readonly id: string
}

/** The notice the overlay renders and the dock locates from. */
export interface Image2TemplateSaveNoticeSource {
  readonly hooks: {
    readonly savedNotice: ObservableSnapshot<Image2TemplateSaveNotice | null>
    readonly templateReveal: ObservableSnapshot<Image2TemplateReveal | null>
  }
  /**
   * Show the success notice for one template the Host just stored.
   * @param saved - the stored id and the title the notice names.
   */
  report: (saved: { id: string; title: string }) => void
  /** Remove the success notice. */
  dismiss: () => void
  /**
   * Ask the dock to bring this template's card into view.
   * @param id - the template the reader asked to see.
   */
  requestReveal: (id: string) => void
  /** Drop the locate emphasis. */
  clearReveal: () => void
}

/**
 * One snapshot source. Listeners of one fact are not told about the other.
 * @param read - returns the current snapshot; the same reference until it changes.
 * @returns the snapshot plus a publish that notifies its listeners.
 */
function cell<T>(initial: T): {
  snapshot: ObservableSnapshot<T>
  publish: (next: T) => void
} {
  let state = initial
  const listeners = new Set<() => void>()
  return {
    snapshot: {
      getSnapshot: () => state,
      subscribe(listener) {
        listeners.add(listener)
        return () => { listeners.delete(listener) }
      },
    },
    publish: (next) => {
      state = next
      for (const listener of listeners) listener()
    },
  }
}

/**
 * Create the save-success notice and the View locate request.
 * @returns the observable pair and the functions `saveTemplate` and the dock call.
 */
export function createImage2TemplateSaveNotice(): Image2TemplateSaveNoticeSource {
  const notice = cell<Image2TemplateSaveNotice | null>(null)
  const reveal = cell<Image2TemplateReveal | null>(null)
  let seq = 0
  return {
    hooks: { savedNotice: notice.snapshot, templateReveal: reveal.snapshot },
    report: (saved) => {
      seq += 1
      notice.publish({ seq, id: saved.id, title: saved.title })
    },
    dismiss: () => { notice.publish(null) },
    requestReveal: (id) => {
      seq += 1
      reveal.publish({ seq, id })
    },
    clearReveal: () => { reveal.publish(null) },
  }
}
