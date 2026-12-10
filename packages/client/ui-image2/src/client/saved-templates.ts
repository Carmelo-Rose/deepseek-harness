import { defineStore, type EngineStoreHandle } from '@deepseek-ai/dsh-client-store'
import type { Image2SavedTemplate } from '@deepseek-ai/dsh-image2-mode/types'

/**
 * The Host's saved-template domain as this tab last read it. Nothing is
 * persisted here: the Host owns the templates and the arrangement, and this
 * store exists so the chip, the dock, and the save action all see one answer
 * without each asking the Remote on its own.
 */
export interface Image2SavedTemplatesState {
  /** Saved templates, newest first, exactly as the Host listed them. */
  items: readonly Image2SavedTemplate[]
  /** The reader's card arrangement, built-in ids included. */
  order: readonly string[]
  /** Whether the Host provides the removal mode of the logo template. */
  logoRemovalAvailable?: boolean
  /** False until the first list lands, so an empty track is not read as "none saved". */
  loaded: boolean
}

type Image2SavedTemplatesActions = {
  load: (
    draft: Image2SavedTemplatesState,
    next: Pick<Image2SavedTemplatesState, 'items' | 'order' | 'logoRemovalAvailable'>,
  ) => void
}

/**
 * Create the shared saved-template cache for one plugin instance.
 * @returns the store handle the composer plugin owns and injects.
 */
export function createImage2SavedTemplatesStore():
EngineStoreHandle<Image2SavedTemplatesState, Image2SavedTemplatesActions> {
  return defineStore({
    init: (): Image2SavedTemplatesState => ({ items: [], order: [], loaded: false }),
    actions: {
      load: (d, next: Pick<Image2SavedTemplatesState, 'items' | 'order' | 'logoRemovalAvailable'>) => {
        d.items = next.items
        d.order = next.order
        d.logoRemovalAvailable = next.logoRemovalAvailable === true
        d.loaded = true
      },
    },
  })
}
