/**
 * Durable list metadata for the luopan events and board cards.
 *
 * The model-facing text stays a compact column line. The Web card rebuilds a
 * per-row list from this metadata plus the stored image attachments, so a
 * replay does not need the Host presenter or the canonical value.
 * @module @deepseek-ai/dsh-experimental-tool-luopan/presentation
 */

import { rankChange } from './db.ts'
import type { LuopanBoardRow, LuopanEvent, LuopanRankChange } from './db.ts'
import type { LuopanImageMeta } from './images.ts'

/**
 * One product row persisted on an events or board result.
 *
 * A type alias rather than an interface: it ends up inside the `JsonValue`
 * returned by `presentationMeta`, and only object-literal types get the
 * implicit index signature `JsonValue` requires.
 */
export type LuopanListRowMeta = {
  /** Douyin product id. */
  productId: string
  /** Product title as captured; empty when the row carried none. */
  title: string
  /** Shop name; empty for boards that do not expose one. */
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
}

/**
 * Replayable list facts stored on `tool/result.meta`.
 *
 * A type alias for the same reason as {@link LuopanListRowMeta}.
 */
export type LuopanListMeta = {
  /** Which tool produced the list. */
  kind: 'events' | 'board'
  /** Round the rows belong to. */
  runId: string
  /** `runId` rendered as Beijing-time `YYYY-MM-DD HH:MM`. */
  label: string
  /** `scope_key` prefix the call read under. */
  scopePrefix: string
  /** Rows in result order. */
  rows: LuopanListRowMeta[]
}

/**
 * Image attachments plus the row list the Web card rebuilds.
 *
 * A type alias rather than an interface: `presentationMeta` must return
 * `JsonValue`, and only object-literal types get an implicit index signature.
 */
export type LuopanPresentationMeta = {
  /** Product images stored for this result. */
  images: LuopanImageMeta[]
  /** Per-row list the card renders. */
  list: LuopanListMeta
}

/**
 * Classify one ranking event's adjacent-round movement.
 * @param event - the event row.
 * @returns `new` when the differ recorded no previous rank, otherwise the signed movement.
 */
export function eventChange(event: LuopanEvent): LuopanRankChange {
  if (event.rankPrevious === undefined || event.rankCurrent === undefined) return 'new'
  return rankChange(event.rankCurrent, event.rankPrevious)
}

/** Project one ranking event into a list row. */
function eventRow(event: LuopanEvent): LuopanListRowMeta {
  return {
    productId: event.productId,
    title: event.title,
    shop: event.shop,
    url: event.url,
    scopeKey: event.scopeKey,
    ...event.rankCurrent === undefined ? {} : { rankCurrent: event.rankCurrent },
    ...event.rankPrevious === undefined ? {} : { rankPrevious: event.rankPrevious },
    ...event.rankDelta === undefined ? {} : { rankDelta: event.rankDelta },
    change: eventChange(event),
    eventType: event.eventType,
    payAmount: event.payAmount,
    price: event.price,
    category: event.leafCategory.length > 0 ? event.leafCategory : event.category,
  }
}

/** Project one board row into a list row. */
function boardRow(row: LuopanBoardRow): LuopanListRowMeta {
  return {
    productId: row.productId,
    title: row.title,
    shop: row.shop,
    url: row.url,
    scopeKey: row.scopeKey,
    rankCurrent: row.rank,
    ...row.rankPrevious === undefined ? {} : { rankPrevious: row.rankPrevious },
    ...row.rankDelta === undefined ? {} : { rankDelta: row.rankDelta },
    change: row.change,
    payAmount: row.payAmount,
    price: row.priceRange,
    category: row.leafCategory.length > 0 ? row.leafCategory : row.category,
  }
}

/**
 * Persist the card list for one events result.
 * @param runId - round the events belong to.
 * @param label - Beijing-time round label.
 * @param scopePrefix - scope prefix the call read under.
 * @param events - events in result order.
 * @param images - stored product images.
 * @returns replayable card metadata.
 */
export function eventsPresentationMeta(
  runId: string,
  label: string,
  scopePrefix: string,
  events: readonly LuopanEvent[],
  images: readonly LuopanImageMeta[],
): LuopanPresentationMeta {
  return {
    images: [...images],
    list: {
      kind: 'events',
      runId,
      label,
      scopePrefix,
      rows: events.map(eventRow),
    },
  }
}

/**
 * Persist the card list for one board result.
 * @param runId - round the boards belong to.
 * @param label - Beijing-time round label.
 * @param scopePrefix - scope prefix the call read under.
 * @param rows - board rows in result order, flattened across matching boards.
 * @param images - stored product images.
 * @returns replayable card metadata.
 */
export function boardPresentationMeta(
  runId: string,
  label: string,
  scopePrefix: string,
  rows: readonly LuopanBoardRow[],
  images: readonly LuopanImageMeta[],
): LuopanPresentationMeta {
  return {
    images: [...images],
    list: {
      kind: 'board',
      runId,
      label,
      scopePrefix,
      rows: rows.map(boardRow),
    },
  }
}
