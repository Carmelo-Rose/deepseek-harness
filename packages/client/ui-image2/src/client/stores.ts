import { defineStore, type EngineStoreHandle } from '@deepseek-ai/dsh-client-store'
import type {
  Image2AspectRatio, Image2ModelSelection, Image2VariantCount,
} from '@deepseek-ai/dsh-image2-mode/types'
import { image2SelectionForNewRun } from '@deepseek-ai/dsh-image2-mode/types'
import { IMAGE2_DEFAULT_MODEL } from './constants.ts'
import type { Image2EdgeMode } from './templates.ts'

/**
 * Persisted Image2 composer-mode state. Whether the mode is engaged is NOT
 * kept here: the composer tool focus registry is the single source of that
 * truth, and this store only carries the settings the mode runs with.
 */
export interface Image2ModeState {
  /** Built-in template id, saved-template id, or null for a free-form prompt. */
  templateId: string | null
  /** Model + quality the next run uses; the Host resolves the vendor variant. */
  model: Image2ModelSelection
  /** Whether the next run also calls the four fixed comparison models. */
  includeReferenceModels: boolean
  aspectRatio: Image2AspectRatio
  variants: Image2VariantCount
  /** Edge finish for templates carrying `edgeMasters`; the user picks it, there is no auto detection. */
  edgeMode: Image2EdgeMode
  historyOpen: boolean
  /** Whether the template manage dialog is showing. */
  templatesOpen: boolean
  /**
   * True once this session accepted one generation. The template track is an
   * empty-state affordance: after the first run it folds away and the chip's
   * template menu stays the way to switch templates.
   */
  generated: boolean
}

type Image2Actions = {
  setTemplateId: (draft: Image2ModeState, templateId: string | null) => void
  setModel: (draft: Image2ModeState, model: Image2ModelSelection) => void
  setIncludeReferenceModels: (draft: Image2ModeState, include: boolean) => void
  setAspectRatio: (draft: Image2ModeState, aspectRatio: Image2AspectRatio) => void
  setVariants: (draft: Image2ModeState, variants: Image2VariantCount) => void
  setEdgeMode: (draft: Image2ModeState, edgeMode: Image2EdgeMode) => void
  setHistoryOpen: (draft: Image2ModeState, historyOpen: boolean) => void
  setTemplatesOpen: (draft: Image2ModeState, templatesOpen: boolean) => void
  markGenerated: (draft: Image2ModeState) => void
  restore: (
    draft: Image2ModeState,
    next: Pick<Image2ModeState, 'templateId' | 'model' | 'includeReferenceModels' | 'aspectRatio' | 'variants'>,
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
      includeReferenceModels: false,
      aspectRatio: '9:16',
      variants: 1,
      edgeMode: 'fringe',
      historyOpen: false,
      templatesOpen: false,
      generated: false,
    }),
    // v2: `model` joined the persisted shape without a key bump,
    // so a v1 blob rehydrates with `model` missing — Image2Chip then reads
    // `model.model` on undefined. v3: Nano Banana Pro and the 1K/2K HD sizes
    // were removed, so a v2 blob may carry `model.model === 'nano-banana-pro'`
    // or `model.size` of `1K`/`2K`, which the chip can no longer render. The
    // engine persists whole-value (see dsh-client-store's attachPersistence)
    // with no merge-on-load, so a shape change must retire the old key rather
    // than patch around it. v4: `templatesOpen` joined the shape, and
    // `templateId` widened to hold a saved template's id as well as a built-in
    // one — a v3 blob rehydrates without the flag at all.
    // v5 adds the reference-model switch to the persisted settings.
    // v6 retires v5 so a previously-persisted includeReferenceModels: true
    // (from when the switch defaulted on / was left checked) does not rehydrate
    // as on — fresh sessions start with the switch off.
    // v7: `edgeMode` joined the shape; a v6 blob would rehydrate without it.
    // v8: `auto` left `edgeMode`; a v7 blob could rehydrate it.
    persist: 'dsh.image2.mode.v8',
    actions: {
      setTemplateId: (d, templateId: string | null) => { d.templateId = templateId },
      setModel: (d, model: Image2ModelSelection) => { d.model = image2SelectionForNewRun(model) },
      setIncludeReferenceModels: (d, include: boolean) => { d.includeReferenceModels = include },
      setAspectRatio: (d, aspectRatio: Image2AspectRatio) => { d.aspectRatio = aspectRatio },
      setVariants: (d, variants: Image2VariantCount) => { d.variants = variants },
      setEdgeMode: (d, edgeMode: Image2EdgeMode) => { d.edgeMode = edgeMode },
      setHistoryOpen: (d, historyOpen: boolean) => { d.historyOpen = historyOpen },
      setTemplatesOpen: (d, templatesOpen: boolean) => { d.templatesOpen = templatesOpen },
      markGenerated: (d) => { d.generated = true },
      restore: (d, next: Pick<Image2ModeState, 'templateId' | 'model' | 'includeReferenceModels' | 'aspectRatio' | 'variants'>) => {
        d.templateId = next.templateId
        d.model = image2SelectionForNewRun(next.model)
        d.includeReferenceModels = next.includeReferenceModels
        d.aspectRatio = next.aspectRatio
        d.variants = next.variants
        d.historyOpen = false
        d.templatesOpen = false
      },
    },
  })
}
