/**
 * The one success notice for “save as inspiration template”.
 *
 * History rows and settled job cards both call the composer's `saveTemplate`.
 * That function reports here after the Host has stored the template and put
 * its id first in the arrangement. One `shell.overlay` entry renders the
 * notice, so it outlives the naming dialog. View asks the Image2 dock in front
 * to scroll the new card into the track, or to open Manage templates on that
 * row when the track is folded. A save raised from the history dialog leaves
 * that dialog open over both, so the dock closes it before it locates anything.
 *
 * The notice is workspace-wide and names no Session. A save raised from the job
 * card of an older conversation happens while Image2 does not hold the
 * composer, and the track and Manage templates exist only on the dock of the
 * focused tool, so that dock enters the mode for its own Session first. The
 * request therefore only waits for a dock that is not mounted yet, and it
 * expires so a press nobody answered cannot switch a later Session's mode.
 */

import type { ObservableSnapshot } from '@deepseek-ai/dsh-client-store'

/** How long a just-saved card keeps its locate emphasis. */
export const IMAGE2_SAVED_TEMPLATE_HIGHLIGHT_MS = 1600

/** How long a View press waits for a dock to answer before it is dropped. */
export const IMAGE2_TEMPLATE_REVEAL_PENDING_MS = 10_000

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
  let expiry: ReturnType<typeof setTimeout> | null = null
  const stopExpiry = (): void => {
    if (expiry === null) return
    clearTimeout(expiry)
    expiry = null
  }
  return {
    hooks: { savedNotice: notice.snapshot, templateReveal: reveal.snapshot },
    report: (saved) => {
      seq += 1
      notice.publish({ seq, id: saved.id, title: saved.title })
    },
    dismiss: () => { notice.publish(null) },
    requestReveal: (id) => {
      seq += 1
      const mine = seq
      reveal.publish({ seq: mine, id })
      stopExpiry()
      expiry = setTimeout(() => {
        expiry = null
        if (reveal.snapshot.getSnapshot()?.seq === mine) reveal.publish(null)
      }, IMAGE2_TEMPLATE_REVEAL_PENDING_MS)
    },
    clearReveal: () => {
      stopExpiry()
      reveal.publish(null)
    },
  }
}
