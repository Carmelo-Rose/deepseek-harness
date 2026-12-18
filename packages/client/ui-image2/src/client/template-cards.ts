import type { ImageAttachmentRef } from '@deepseek-ai/dsh-attachment'
import type { TranslateNS } from '@deepseek-ai/dsh-client-ui-slots/client'
import { IMAGE2_MINISO_LOGO_TEMPLATE_ID } from '@deepseek-ai/dsh-image2-mode/types'
import type {
  Image2AspectRatio, Image2ModelSelection, Image2SavedTemplate, Image2VariantCount,
} from '@deepseek-ai/dsh-image2-mode/types'
import {
  IMAGE2_LEADING_TEMPLATE_IDS, IMAGE2_TEMPLATES, type Image2SlotKey, type Image2StructuredMode,
  type Image2TemplateOperation,
} from './templates.ts'

/**
 * One card of the inspiration-template track, whether it ships in this build
 * or the reader saved it from a prompt that already produced images. The track,
 * the chip's template menu, and the composer all read cards rather than the two
 * sources, so a saved template is applied exactly the way a built-in one is.
 */
export interface Image2TemplateCard {
  readonly id: string
  /** `builtin` cards live in this build's code; `saved` ones live in the Host domain. */
  readonly kind: 'builtin' | 'saved'
  /** Card title, already resolved through the dictionary for a built-in. */
  readonly title: string
  /** One-line card description; saved cards carry none. */
  readonly description?: string
  /** Prompt the card writes into the composer draft. */
  readonly prompt: string
  /** Aspect ratio the card forces when applied. */
  readonly aspectRatio?: Image2AspectRatio
  /** Model + quality the card forces when applied. */
  readonly model?: Image2ModelSelection
  /** Parallel slot count the card forces when applied. */
  readonly variants?: Image2VariantCount
  /** A direct operation that replaces image generation on submit. */
  readonly operation?: Image2TemplateOperation
  /** Minimum rail images Send requires; built-in cards only. */
  readonly minImages?: number
  /** Dual-slot mode; built-in cards only, since the save action never records one. */
  readonly structuredMode?: Image2StructuredMode
  /** Locale keys naming the two structured slots. */
  readonly slotKeys?: readonly [Image2SlotKey, Image2SlotKey]
  /** Bundled data URL shown on a built-in card. */
  readonly thumbnail?: string
  /** Stored image shown on a saved card, resolved through the Session loader. */
  readonly thumbnailRef?: ImageAttachmentRef
}

/**
 * The cards this build ships, in their declared order.
 * @param t - dictionary lookup for the title and description keys.
 * @returns one card per built-in template.
 */
function builtinCards(t: TranslateNS<'image2'>): readonly Image2TemplateCard[] {
  return IMAGE2_TEMPLATES.map(template => ({
    id: template.id,
    kind: 'builtin' as const,
    title: t(template.titleKey),
    description: t(template.descriptionKey),
    prompt: template.id === IMAGE2_MINISO_LOGO_TEMPLATE_ID ? t('logoTemplate.operation.miniso-logo') : template.prompt,
    ...template.thumbnail === undefined ? {} : { thumbnail: template.thumbnail },
    ...template.operation === undefined ? {} : { operation: template.operation },
    ...template.aspectRatio === undefined ? {} : { aspectRatio: template.aspectRatio },
    ...template.model === undefined ? {} : { model: template.model },
    ...template.variants === undefined ? {} : { variants: template.variants },
    ...template.minImages === undefined ? {} : { minImages: template.minImages },
    ...template.structuredMode === undefined ? {} : { structuredMode: template.structuredMode },
    ...template.slotKeys === undefined ? {} : { slotKeys: template.slotKeys },
  }))
}

/** One saved template as a card. */
function savedCard(item: Image2SavedTemplate): Image2TemplateCard {
  return {
    id: item.id,
    kind: 'saved',
    title: item.title,
    prompt: item.prompt,
    ...item.aspectRatio === undefined ? {} : { aspectRatio: item.aspectRatio },
    ...item.model === undefined ? {} : { model: item.model },
    ...item.thumbnail === undefined ? {} : { thumbnailRef: item.thumbnail },
  }
}

/**
 * The whole track in display order. Split layers, transparent background, and
 * batch logo editing lead, in that order, ahead of any stored arrangement and
 * ahead of templates the reader saved. The arrangement then names the remaining
 * cards, and everything it does not name follows: this build's other templates
 * in declared order, then saved ones newest first. A leading card the
 * arrangement also names is not repeated. An id no card answers to contributes
 * nothing, so a stale arrangement never leaves a gap.
 * @param input - the saved templates, the stored arrangement, and the dictionary.
 * @returns the cards to render, in order.
 */
export function image2TemplateCards(input: {
  saved: readonly Image2SavedTemplate[]
  order: readonly string[]
  t: TranslateNS<'image2'>
}): readonly Image2TemplateCard[] {
  const natural = [...builtinCards(input.t), ...input.saved.map(savedCard)]
  const byId = new Map(natural.map(card => [card.id, card]))
  const arranged: Image2TemplateCard[] = []
  const placed = new Set<string>()
  const take = (id: string): void => {
    const card = byId.get(id)
    if (card === undefined || placed.has(id)) return
    arranged.push(card)
    placed.add(id)
  }
  for (const id of IMAGE2_LEADING_TEMPLATE_IDS) take(id)
  for (const id of input.order) take(id)
  return Object.freeze([...arranged, ...natural.filter(card => !placed.has(card.id))])
}

/**
 * Put one just-saved template at the front of a stored arrangement.
 * Ids the arrangement already names keep their relative order. An id that
 * was already named moves to the front instead of being repeated. The display
 * order still draws the leading built-ins before this id.
 * @param order - the arrangement the Host last stored.
 * @param id - the template that was just saved.
 * @returns the arrangement to store. The same array when `id` is already first.
 */
export function placeImage2TemplateFirst(order: readonly string[], id: string): readonly string[] {
  if (order[0] === id) return order
  return Object.freeze([id, ...order.filter(existing => existing !== id)])
}

/**
 * Look up one card by id.
 * @param cards - the track's cards.
 * @param id - the card id to resolve.
 * @returns the matched card, or undefined when the id names none.
 */
export function image2TemplateCard(
  cards: readonly Image2TemplateCard[],
  id: string | null | undefined,
): Image2TemplateCard | undefined {
  return id === null || id === undefined ? undefined : cards.find(card => card.id === id)
}

/**
 * Move one card to another card's place, as a drag does. The whole displayed
 * order is returned — never a partial list — because that is what the Host
 * stores: an arrangement that named only the two dragged cards would leave
 * every other card to the "not arranged" tail on the next read.
 * @param ids - the ids currently on screen, in display order.
 * @param moved - the dragged card's id.
 * @param before - the card it was dropped on; `null` drops it at the end.
 * @returns the new display order, or the input unchanged when the drag names
 * an id the track does not hold or lands where the card already is.
 */
export function moveImage2TemplateCard(
  ids: readonly string[],
  moved: string,
  before: string | null,
): readonly string[] {
  const from = ids.indexOf(moved)
  if (from < 0 || moved === before) return ids
  const rest = ids.filter(id => id !== moved)
  const at = before === null ? rest.length : rest.indexOf(before)
  if (at < 0) return ids
  return Object.freeze([...rest.slice(0, at), moved, ...rest.slice(at)])
}
