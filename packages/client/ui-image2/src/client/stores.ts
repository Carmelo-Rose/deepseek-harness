import { defineStore, type EngineStoreHandle } from '@deepseek-ai/dsh-client-store'
import type { Image2AspectRatio, Image2VariantCount } from '@deepseek-ai/dsh-image2-mode/types'
import type { Image2TemplateId } from './templates.ts'

/**
 * Persisted Image2 composer-mode state. Whether the mode is engaged is NOT
 * kept here: the composer tool focus registry is the single source of that
 * truth, and this store only carries the settings the mode runs with.
 */
export interface Image2ModeState {
  templateId: Image2TemplateId | null
  aspectRatio: Image2AspectRatio
  variants: Image2VariantCount
  historyOpen: boolean
}

type Image2Actions = {
  setTemplateId: (draft: Image2ModeState, templateId: Image2TemplateId | null) => void
  setAspectRatio: (draft: Image2ModeState, aspectRatio: Image2AspectRatio) => void
  setVariants: (draft: Image2ModeState, variants: Image2VariantCount) => void
  setHistoryOpen: (draft: Image2ModeState, historyOpen: boolean) => void
  restore: (
    draft: Image2ModeState,
    next: Pick<Image2ModeState, 'templateId' | 'aspectRatio' | 'variants'>,
  ) => void
}

/**
 * Per-session Image2 mode store. Persistence is scoped by session id.
 * @returns the store handle shared by the chip, dock, and prompt handoff.
 */
export function createImage2Store(): EngineStoreHandle<Image2ModeState, Image2Actions> {
  return defineStore({
    init: (): Image2ModeState => ({
      templateId: null,
      aspectRatio: '9:16',
      variants: 1,
      historyOpen: false,
    }),
    persist: 'dsh.image2.mode',
    actions: {
      setTemplateId: (d, templateId: Image2TemplateId | null) => { d.templateId = templateId },
      setAspectRatio: (d, aspectRatio: Image2AspectRatio) => { d.aspectRatio = aspectRatio },
      setVariants: (d, variants: Image2VariantCount) => { d.variants = variants },
      setHistoryOpen: (d, historyOpen: boolean) => { d.historyOpen = historyOpen },
      restore: (d, next: Pick<Image2ModeState, 'templateId' | 'aspectRatio' | 'variants'>) => {
        d.templateId = next.templateId
        d.aspectRatio = next.aspectRatio
        d.variants = next.variants
        d.historyOpen = false
      },
    },
  })
}
