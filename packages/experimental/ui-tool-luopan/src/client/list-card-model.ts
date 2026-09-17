/**
 * Replay-stable view model for the luopan events and board list cards.
 *
 * The Host tool persists `list` plus `images` on `tool/result.meta`. This
 * module narrows that wire value locally: a malformed or truncated log falls
 * back to the result text instead of throwing.
 * @module @deepseek-ai/dsh-experimental-ui-tool-luopan/client/list-card-model
 */

import type { AttachmentId, ImageAttachmentRef, ImageMediaType } from '@deepseek-ai/dsh-attachment'
import type { ToolCallViewProps } from '@deepseek-ai/dsh-client-ui-tool/client'

/** Adjacent-round movement labels the Host list persists. */
export const RANK_CHANGES = ['up', 'down', 'new', 'unchanged'] as const

/** One adjacent-round movement from {@link RANK_CHANGES}. */
export type LuopanRankChange = typeof RANK_CHANGES[number]

/** Lifecycle derived solely from the durable call slice. */
export type LuopanRowState = 'running' | 'ok' | 'error' | 'stopped'

/** One product row the card can render. */
export interface LuopanCardRow {
  /** Douyin product id. */
  productId: string
  /** Product title as captured; empty when the row carried none. */
  title: string
  /** Shop name; empty when the row carried none. */
  shop: string
  /** Product detail-page URL; empty when the row carried none. */
  url: string
  /** Board dimension plus category. */
  scopeKey: string
  /** Rank this round; absent when the event row carried none. */
  rankCurrent?: number
  /** Rank on the previous round of this board; absent for a new entry. */
  rankPrevious?: number
  /** `rankPrevious - rankCurrent`; positive means the product climbed. */
  rankDelta?: number
  /** Adjacent-round movement. */
  change: LuopanRankChange
  /** Event type on an events row; absent on a board row. */
  eventType?: string
  /** Masked payment-amount band, or empty. */
  payAmount: string
  /** Price text, or empty. */
  price: string
  /** Sharpest category name the row carried. */
  category: string
  /** Stored main image, when the result attached one for this product. */
  image?: ImageAttachmentRef
}

/** Parsed list the card renders when `result.meta.list` is well formed. */
export interface LuopanCardList {
  /** Which tool produced the list. */
  kind: 'events' | 'board'
  /** Round the rows belong to. */
  runId: string
  /** Beijing-time round label. */
  label: string
  /** `scope_key` prefix the call read under. */
  scopePrefix: string
  /** Rows in result order. */
  rows: readonly LuopanCardRow[]
}

/** Compact view model for one luopan events or board call. */
export interface LuopanCardModel {
  /** Display state derived from the call slice. */
  state: LuopanRowState
  /** Parsed list, or null when the settled meta is missing or malformed. */
  list: LuopanCardList | null
  /** Flattened result text used when the list is absent or the call failed. */
  fallbackText: string | null
}

/** The four raster types a stored product image may claim. */
const IMAGE_MEDIA_TYPES: ReadonlySet<ImageMediaType> = new Set([
  'image/png', 'image/jpeg', 'image/webp', 'image/gif',
])

/** Adjacent-round labels accepted on the wire. */
const CHANGE_SET: ReadonlySet<string> = new Set(RANK_CHANGES)

type CallBlock = ToolCallViewProps['block']

/** Whether a wire value is a finite integer, including a signed delta. */
function isInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value)
}

/** Whether a wire value is a usable pixel or byte measure. */
function positiveInteger(value: unknown): value is number {
  return isInteger(value) && value > 0
}

/**
 * Flatten durable result blocks under the generic tool-row text contract.
 * @param block - settled or running call slice.
 * @returns joined text, or null when the call is still running or carried none.
 */
function resultText(block: CallBlock): string | null {
  if (!('kind' in block)) return null
  const parts: string[] = []
  for (const item of block.content) {
    parts.push(item.type === 'text' ? item.text : JSON.stringify(item, null, 2))
  }
  if (parts.length === 0 && block.error !== undefined) {
    parts.push(`${block.error.name}: ${block.error.code}`)
  }
  return parts.join('\n') || null
}

/**
 * Narrow one stored product image from `result.meta.images`.
 * @param value - unvalidated array element.
 * @returns the reference plus product id, or null when the element is unusable.
 */
function parseStoredImage(value: unknown): { productId: string; image: ImageAttachmentRef } | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null
  const {
    attachmentId, mediaType, bytes, width, height, name, productId,
  } = value as Record<string, unknown>
  if (typeof attachmentId !== 'string' || attachmentId === '') return null
  if (typeof mediaType !== 'string' || !IMAGE_MEDIA_TYPES.has(mediaType as ImageMediaType)) return null
  if (!positiveInteger(bytes) || !positiveInteger(width) || !positiveInteger(height)) return null
  if (typeof productId !== 'string' || productId === '') return null
  if (name !== undefined && typeof name !== 'string') return null
  return {
    productId,
    image: {
      attachmentId: attachmentId as AttachmentId,
      mediaType: mediaType as ImageMediaType,
      bytes,
      width,
      height,
      ...name === undefined ? {} : { name },
    },
  }
}

/**
 * Index stored pictures by product id, skipping malformed entries.
 * @param images - unvalidated `meta.images` field.
 * @returns the first usable picture per product.
 */
function imageByProduct(images: unknown): Map<string, ImageAttachmentRef> {
  const byProduct = new Map<string, ImageAttachmentRef>()
  if (!Array.isArray(images)) return byProduct
  for (const item of images) {
    const parsed = parseStoredImage(item)
    if (parsed === null || byProduct.has(parsed.productId)) continue
    byProduct.set(parsed.productId, parsed.image)
  }
  return byProduct
}

/** Optional integer field copied onto a row when the wire value is an integer. */
function optionalInteger(value: unknown): number | undefined {
  return isInteger(value) ? value : undefined
}

/**
 * Narrow one persisted list row. A malformed row is dropped rather than
 * poisoning the rest of the list.
 * @param value - unvalidated array element.
 * @param images - pictures already indexed by product id.
 * @returns the card row, or null when required fields are missing.
 */
function parseRow(value: unknown, images: ReadonlyMap<string, ImageAttachmentRef>): LuopanCardRow | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null
  const row = value as Record<string, unknown>
  if (typeof row.productId !== 'string' || row.productId === '') return null
  if (typeof row.title !== 'string') return null
  if (typeof row.shop !== 'string') return null
  if (typeof row.url !== 'string') return null
  if (typeof row.scopeKey !== 'string') return null
  if (typeof row.change !== 'string' || !CHANGE_SET.has(row.change)) return null
  if (typeof row.payAmount !== 'string') return null
  if (typeof row.price !== 'string') return null
  if (typeof row.category !== 'string') return null
  const rankCurrent = optionalInteger(row.rankCurrent)
  const rankPrevious = optionalInteger(row.rankPrevious)
  const rankDelta = optionalInteger(row.rankDelta)
  const eventType = typeof row.eventType === 'string' ? row.eventType : undefined
  const image = images.get(row.productId)
  return {
    productId: row.productId,
    title: row.title,
    shop: row.shop,
    url: row.url,
    scopeKey: row.scopeKey,
    ...rankCurrent === undefined ? {} : { rankCurrent },
    ...rankPrevious === undefined ? {} : { rankPrevious },
    ...rankDelta === undefined ? {} : { rankDelta },
    change: row.change as LuopanRankChange,
    ...eventType === undefined ? {} : { eventType },
    payAmount: row.payAmount,
    price: row.price,
    category: row.category,
    ...image === undefined ? {} : { image },
  }
}

/**
 * Narrow persisted `result.meta` into a list the card can render.
 * @param meta - unvalidated `tool/result.meta`.
 * @returns the list, or null when the envelope is missing or the wrong kind.
 */
export function parseLuopanList(meta: unknown): LuopanCardList | null {
  if (typeof meta !== 'object' || meta === null || Array.isArray(meta)) return null
  const { list, images } = meta as Record<string, unknown>
  if (typeof list !== 'object' || list === null || Array.isArray(list)) return null
  const body = list as Record<string, unknown>
  if (body.kind !== 'events' && body.kind !== 'board') return null
  if (typeof body.runId !== 'string' || body.runId === '') return null
  if (typeof body.label !== 'string') return null
  if (typeof body.scopePrefix !== 'string') return null
  if (!Array.isArray(body.rows)) return null
  const byProduct = imageByProduct(images)
  const rows: LuopanCardRow[] = []
  for (const row of body.rows) {
    const parsed = parseRow(row, byProduct)
    if (parsed !== null) rows.push(parsed)
  }
  return {
    kind: body.kind,
    runId: body.runId,
    label: body.label,
    scopePrefix: body.scopePrefix,
    rows,
  }
}

/**
 * Derive the list-card model from one frozen call slice.
 * @param block - running call or settled result node.
 * @returns lifecycle, parsed list, and fallback text.
 */
export function luopanCardModel(block: CallBlock): LuopanCardModel {
  const settled = 'kind' in block
  const state: LuopanRowState = !settled
    ? 'running'
    : block.error?.code === 'interrupted'
      ? 'stopped'
      : block.isError ? 'error' : 'ok'
  return {
    state,
    list: settled ? parseLuopanList(block.meta) : null,
    fallbackText: resultText(block),
  }
}
