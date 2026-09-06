import { defineStore, type EngineStoreHandle } from '@deepseek-ai/dsh-client-store'
import type {
  Image2AspectRatio, Image2ModelSelection, Image2VariantCount,
} from '@deepseek-ai/dsh-image2-mode/types'
import { IMAGE2_DEFAULT_MODEL } from './constants.ts'
import type { Image2TemplateId } from './templates.ts'

/**
 * Persisted Image2 composer-mode state. Whether the mode is engaged is NOT
 * kept here: the composer tool focus registry is the single source of that
 * truth, and this store only carries the settings the mode runs with.
 */
export interface Image2ModeState {
  templateId: Image2TemplateId | null
  /** Model + quality the next run uses; the Host resolves the vendor variant. */
  model: Image2ModelSelection
  aspectRatio: Image2AspectRatio
  variants: Image2VariantCount
  historyOpen: boolean
  /**
   * True once this session accepted one generation. The template track is an
   * empty-state affordance: after the first run it folds away and the chip's
   * template menu stays the way to switch templates.
   */
  generated: boolean
}

type Image2Actions = {
  setTemplateId: (draft: Image2ModeState, templateId: Image2TemplateId | null) => void
  setModel: (draft: Image2ModeState, model: Image2ModelSelection) => void
  setAspectRatio: (draft: Image2ModeState, aspectRatio: Image2AspectRatio) => void
  setVariants: (draft: Image2ModeState, variants: Image2VariantCount) => void
  setHistoryOpen: (draft: Image2ModeState, historyOpen: boolean) => void
  markGenerated: (draft: Image2ModeState) => void
  restore: (
    draft: Image2ModeState,
    next: Pick<Image2ModeState, 'templateId' | 'model' | 'aspectRatio' | 'variants'>,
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
      model: IMAGE2_DEFAULT_MODEL,
      aspectRatio: '9:16',
      variants: 1,
      historyOpen: false,
      generated: false,
    }),
    // v2: `model` joined the persisted shape in bc14041054 without a key bump,
    // so a v1 blob rehydrates with `model` missing — Image2Chip then reads
    // `model.model` on undefined. v3: Nano Banana Pro and the 1K/2K HD sizes
    // were removed, so a v2 blob may carry `model.model === 'nano-banana-pro'`
    // or `model.size` of `1K`/`2K`, which the chip can no longer render. The
    // engine persists whole-value (see dsh-client-store's attachPersistence)
    // with no merge-on-load, so a shape change must retire the old key rather
    // than patch around it.
    persist: 'dsh.image2.mode.v3',
    actions: {
      setTemplateId: (d, templateId: Image2TemplateId | null) => { d.templateId = templateId },
      setModel: (d, model: Image2ModelSelection) => { d.model = model },
      setAspectRatio: (d, aspectRatio: Image2AspectRatio) => { d.aspectRatio = aspectRatio },
      setVariants: (d, variants: Image2VariantCount) => { d.variants = variants },
      setHistoryOpen: (d, historyOpen: boolean) => { d.historyOpen = historyOpen },
      markGenerated: (d) => { d.generated = true },
      restore: (d, next: Pick<Image2ModeState, 'templateId' | 'model' | 'aspectRatio' | 'variants'>) => {
        d.templateId = next.templateId
        d.model = next.model
        d.aspectRatio = next.aspectRatio
        d.variants = next.variants
        d.historyOpen = false
      },
    },
  })
}
