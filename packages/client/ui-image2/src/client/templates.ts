import type { EncodedImageAttachment } from '@deepseek-ai/dsh-attachment'
import { image2BuiltinInspiration } from '@deepseek-ai/dsh-image2-mode/src/inspiration-builtins.ts'
import { IMAGE2_EDGE_STYLES, image2SelectionForNewRun } from '@deepseek-ai/dsh-image2-mode/types'
import type {
  Image2AspectRatio, Image2EdgeStyle, Image2ModelSelection, Image2VariantCount,
} from '@deepseek-ai/dsh-image2-mode/types'
import { image2WithDefaultEffort } from './constants.ts'
import { SCARF_FOLD_BASE_IMAGE } from './scarf-fold-pose.ts'
import { SCARF_FOLD_POSE_COIL_BAND } from './scarf-fold-pose-coil-band.ts'
import { SCARF_FOLD_POSE_KNOT } from './scarf-fold-pose-knot.ts'
import { SCARF_FOLD_POSE_ROLL_COLLAR } from './scarf-fold-pose-roll-collar.ts'
import { SCARF_FOLD_PLAIN_BASE_IMAGE } from './scarf-fold-pose-plain.ts'
import { SCARF_FOLD_PLAIN_POSE_COIL_BAND } from './scarf-fold-pose-plain-coil-band.ts'
import { SCARF_FOLD_PLAIN_POSE_KNOT } from './scarf-fold-pose-plain-knot.ts'
import { SCARF_FOLD_PLAIN_POSE_ROLL_COLLAR } from './scarf-fold-pose-plain-roll-collar.ts'
import { IMAGE2_THUMBNAILS } from './thumbnails.ts'

/** Image2 template ids, matching the Workbench 组图器 set plus the scarf fold. */
export const IMAGE2_TEMPLATE_IDS = [
  'tpl-ecommerce',
  'tpl-transparent',
  'tpl-replace-product',
  'tpl-design-to-photo',
  'tpl-ref-gen',
  'tpl-night-flash',
  'tpl-mid-century',
  'tpl-triptych',
  'tpl-scarf-fold',
] as const

/** One Image2 template id. */
export type Image2TemplateId = (typeof IMAGE2_TEMPLATE_IDS)[number]

/**
 * The composer's edge choice. Always a fixed finish the user picks: detecting
 * it from the product photo proved unreliable, so the chip offers no auto mode.
 */
export type Image2EdgeMode = Image2EdgeStyle

/** Edge choices in the order the chip's edge menu presents them. */
export const IMAGE2_EDGE_MODES: readonly Image2EdgeMode[] = IMAGE2_EDGE_STYLES

/** Structured dual-slot mode compiled only in the UI. */
export type Image2StructuredMode = 'replace-product' | 'reference-generate' | 'design-to-photo'

/** Locale keys naming structured image roles. */
export type Image2SlotKey = 'slot.product' | 'slot.scene' | 'slot.inspiration' | 'slot.design' | 'slot.photo'

/** One client-compiled template. */
export interface Image2Template {
  readonly id: Image2TemplateId
  readonly titleKey: `template.${Image2TemplateId}.title`
  readonly descriptionKey: `template.${Image2TemplateId}.description`
  readonly prompt: string
  readonly thumbnail: string
  readonly aspectRatio?: Image2AspectRatio
  readonly structuredMode?: Image2StructuredMode
  readonly slotKeys?: readonly [Image2SlotKey, Image2SlotKey]
  /**
   * A complete model selection this template forces when applied — a VIP route
   * for a transparent background, say. Overrides the composer's current model.
   */
  readonly model?: Image2ModelSelection
  /** Parallel slot count this template forces when applied. */
  readonly variants?: Image2VariantCount
  /**
   * Minimum rail images Send requires. Absent means the template does not
   * impose a floor; structured dual-slot templates still require exactly two.
   */
  readonly minImages?: number
  /**
   * Fixed base images sent before all product images. The rail never shows
   * them; Send still requires `minImages` product photos. One image is shared
   * by every slot; several images are per-slot masters in this array's order
   * and lock the run to that many outputs.
   */
  readonly baseImages?: readonly EncodedImageAttachment[]
  /**
   * Alternative master sets keyed by edge finish. When present the chip offers
   * an edge choice and Send replaces `baseImages` with the chosen set, so every
   * set must list the same poses in the same slot order as `baseImages`.
   */
  readonly edgeMasters?: Readonly<Record<Image2EdgeStyle, readonly EncodedImageAttachment[]>>
}

/** The fringed scarf masters, in the template's pose order. */
const SCARF_FOLD_FRINGE_MASTERS: readonly EncodedImageAttachment[] = [
  SCARF_FOLD_BASE_IMAGE,
  SCARF_FOLD_POSE_COIL_BAND,
  SCARF_FOLD_POSE_ROLL_COLLAR,
  SCARF_FOLD_POSE_KNOT,
]

/**
 * Built-in Image2 templates. Array order is the order the chip's template menu
 * and the dock rail present them in. Thumbnails are UI chrome only; templates
 * with base images prepend them to the user-attached product references.
 */
export const IMAGE2_TEMPLATES: readonly Image2Template[] = [
  {
    id: 'tpl-ecommerce',
    titleKey: 'template.tpl-ecommerce.title',
    descriptionKey: 'template.tpl-ecommerce.description',
    thumbnail: IMAGE2_THUMBNAILS['tpl-ecommerce'],
    prompt: image2BuiltinInspiration('tpl-ecommerce').prompt,
  },
  {
    id: 'tpl-transparent',
    titleKey: 'template.tpl-transparent.title',
    descriptionKey: 'template.tpl-transparent.description',
    thumbnail: IMAGE2_THUMBNAILS['tpl-transparent'],
    // Transparent output targets sunburst at HD 4K, which accepts `background`.
    model: { model: 'gpt-image-2.5-sunburst', quality: 'hd', size: '4K', background: 'transparent' },
    prompt: image2BuiltinInspiration('tpl-transparent').prompt,
  },
  {
    id: 'tpl-replace-product',
    titleKey: 'template.tpl-replace-product.title',
    descriptionKey: 'template.tpl-replace-product.description',
    thumbnail: IMAGE2_THUMBNAILS['tpl-replace-product'],
    prompt: image2BuiltinInspiration('tpl-replace-product').prompt,
    structuredMode: 'replace-product',
    slotKeys: ['slot.product', 'slot.scene'],
  },
  {
    id: 'tpl-design-to-photo',
    titleKey: 'template.tpl-design-to-photo.title',
    descriptionKey: 'template.tpl-design-to-photo.description',
    thumbnail: IMAGE2_THUMBNAILS['tpl-design-to-photo'],
    prompt: image2BuiltinInspiration('tpl-design-to-photo').prompt,
    structuredMode: 'design-to-photo',
    slotKeys: ['slot.design', 'slot.photo'],
  },
  {
    id: 'tpl-ref-gen',
    titleKey: 'template.tpl-ref-gen.title',
    descriptionKey: 'template.tpl-ref-gen.description',
    thumbnail: IMAGE2_THUMBNAILS['tpl-ref-gen'],
    prompt: image2BuiltinInspiration('tpl-ref-gen').prompt,
    structuredMode: 'reference-generate',
    slotKeys: ['slot.product', 'slot.inspiration'],
  },
  {
    id: 'tpl-night-flash',
    titleKey: 'template.tpl-night-flash.title',
    descriptionKey: 'template.tpl-night-flash.description',
    thumbnail: IMAGE2_THUMBNAILS['tpl-night-flash'],
    prompt: image2BuiltinInspiration('tpl-night-flash').prompt,
  },
  {
    id: 'tpl-mid-century',
    titleKey: 'template.tpl-mid-century.title',
    descriptionKey: 'template.tpl-mid-century.description',
    thumbnail: IMAGE2_THUMBNAILS['tpl-mid-century'],
    prompt: image2BuiltinInspiration('tpl-mid-century').prompt,
  },
  {
    id: 'tpl-triptych',
    titleKey: 'template.tpl-triptych.title',
    descriptionKey: 'template.tpl-triptych.description',
    thumbnail: IMAGE2_THUMBNAILS['tpl-triptych'],
    aspectRatio: '16:9',
    prompt: image2BuiltinInspiration('tpl-triptych').prompt,
  },
  {
    id: 'tpl-scarf-fold',
    titleKey: 'template.tpl-scarf-fold.title',
    descriptionKey: 'template.tpl-scarf-fold.description',
    thumbnail: IMAGE2_THUMBNAILS['tpl-scarf-fold'],
    aspectRatio: '3:4',
    variants: 4,
    minImages: 1,
    baseImages: SCARF_FOLD_FRINGE_MASTERS,
    edgeMasters: {
      fringe: SCARF_FOLD_FRINGE_MASTERS,
      plain: [
        SCARF_FOLD_PLAIN_BASE_IMAGE,
        SCARF_FOLD_PLAIN_POSE_COIL_BAND,
        SCARF_FOLD_PLAIN_POSE_ROLL_COLLAR,
        SCARF_FOLD_PLAIN_POSE_KNOT,
      ],
    },
    prompt: image2BuiltinInspiration('tpl-scarf-fold').prompt,
  },
]

/**
 * Look up one template by id.
 * @param id - template identifier to resolve.
 * @returns the matched template or undefined when the id is absent.
 */
export function image2Template(id: string | null | undefined): Image2Template | undefined {
  return IMAGE2_TEMPLATES.find(template => template.id === id)
}

/**
 * Apply one template card to the composer mode: id, optional aspect, model,
 * and count overrides, and draft prompt. Built-in templates and the cards a
 * reader saved apply through this one path, so a saved prompt reaches the
 * composer exactly as a shipped one does.
 * @param template - the selected card's id, prompt, and forced settings.
 * @param write - store and draft writers.
 * @returns nothing; writers run synchronously.
 */
export function applyImage2Template(
  template: {
    readonly id: string
    readonly prompt: string
    readonly aspectRatio?: Image2AspectRatio
    readonly model?: Image2ModelSelection
    readonly variants?: Image2VariantCount
  },
  write: {
    setTemplateId: (id: string) => void
    setAspectRatio: (ratio: Image2AspectRatio) => void
    setModel?: (model: Image2ModelSelection) => void
    setVariants?: (count: Image2VariantCount) => void
    setDraft?: (prompt: string) => void
  },
): void {
  write.setTemplateId(template.id)
  if (template.aspectRatio !== undefined) write.setAspectRatio(template.aspectRatio)
  // A forced route is materialized here, not carried across from the live
  // selection, so it gets the same product default effort the model switcher
  // applies — a template naming a tier-taking model never opens without a tier.
  if (template.model !== undefined) write.setModel?.(image2WithDefaultEffort(image2SelectionForNewRun(template.model)))
  if (template.variants !== undefined) write.setVariants?.(template.variants)
  write.setDraft?.(template.prompt)
}
