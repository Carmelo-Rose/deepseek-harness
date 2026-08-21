import { defineStore, type EngineStoreHandle } from '@deepseek-ai/dsh-client-runtime/client'
import type { Image2AspectRatio, Image2VariantCount } from '@deepseek-ai/dsh-image2-mode/types'
import type { Image2TemplateId } from './templates.ts'

/** Persisted Image2 composer-mode state. */
export interface Image2ModeState {
  active: boolean
  templateId: Image2TemplateId | null
  aspectRatio: Image2AspectRatio
  variants: Image2VariantCount
  historyOpen: boolean
}

type Image2Actions = {
  setActive: (draft: Image2ModeState, active: boolean) => void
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
      active: false,
      templateId: null,
      aspectRatio: '9:16',
      variants: 1,
      historyOpen: false,
    }),
    persist: 'dsh.image2.mode',
    actions: {
      setActive: (d, active: boolean) => { d.active = active },
      setTemplateId: (d, templateId: Image2TemplateId | null) => { d.templateId = templateId },
      setAspectRatio: (d, aspectRatio: Image2AspectRatio) => { d.aspectRatio = aspectRatio },
      setVariants: (d, variants: Image2VariantCount) => { d.variants = variants },
      setHistoryOpen: (d, historyOpen: boolean) => { d.historyOpen = historyOpen },
      restore: (d, next: Pick<Image2ModeState, 'templateId' | 'aspectRatio' | 'variants'>) => {
        d.active = true
        d.templateId = next.templateId
        d.aspectRatio = next.aspectRatio
        d.variants = next.variants
        d.historyOpen = false
      },
    },
  })
}
