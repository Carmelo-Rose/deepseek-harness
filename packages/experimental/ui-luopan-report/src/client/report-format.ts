/**
 * Pure formatting and localized presentation helpers for Luopan report views,
 * recommendation signals, cautions, live board status, and outcome attribution.
 * @module @deepseek-ai/dsh-experimental-ui-luopan-report/client/report-format
 */

import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
import type {
  LuopanCandidateInput,
  LuopanDismissReason,
  LuopanTestOutcome,
} from '@deepseek-ai/dsh-experimental-luopan-report/report-api'
import type {
  LuopanRecommendationCaution,
  LuopanRecommendationSignal,
} from '@deepseek-ai/dsh-experimental-tool-luopan/db'
import type { CandidateItem, RecommendedItem, ReportRow } from './api.ts'

/** Typed translation function for the `luopanReport` locale namespace. */
export type ReportTranslate = PropsLocale<'luopanReport'>['t']

/* v8 ignore next 3 -- closed-union backstop; unreachable when callers pass validated discriminants */
function assertNever(value: never): never {
  throw new Error(`Unexpected discriminant: ${String(value)}`)
}

/**
 * Join optional CSS module class names without external dependencies.
 * @param names - class tokens or falsy flags.
 * @returns space-separated class string.
 */
export function cx(...names: Array<string | false | undefined>): string {
  return names.filter((entry): entry is string => typeof entry === 'string' && entry !== '').join(' ')
}

/** `1234` → `1.23k` for amounts of a thousand and more; smaller amounts stay unchanged. */
function thousands(value: string): string {
  const amount = Number(value)
  return amount < 1000 ? value : `${String(Number((amount / 1000).toFixed(2)))}k`
}

/**
 * Compact a collector band such as `5000~7500` into `5k–7.5k`.
 * @param band - collector band text; non-numeric parts are kept.
 * @returns the band with thousands abbreviated and an en dash between its ends.
 */
export function compactBand(band: string): string {
  return band.replace(/\d+(?:\.\d+)?/g, thousands).replace(/\s*[~-]\s*/g, '–')
}

/**
 * Compact a collector price such as `¥21-¥44.8` into `¥21–44.8`.
 * @param price - collector price or price range text.
 * @returns the price with one leading currency sign and an en dash between its ends.
 */
export function compactPrice(price: string): string {
  const [first = '', ...rest] = price.split(/\s*[~-]\s*/)
  return [first, ...rest.map(part => part.replace(/^[¥￥]/, ''))].join('–')
}

/**
 * Strip the lane's scope prefix from a board key, e.g. `video_acc_帽子` → `帽子`.
 * @param scopeKey - raw board scope key.
 * @param prefixes - authorized lane scope prefixes.
 * @returns short human board name.
 */
export function boardLabel(scopeKey: string, prefixes: readonly string[]): string {
  const prefix = prefixes.find(value => value !== '' && scopeKey.startsWith(value))
  const rest = prefix === undefined ? scopeKey : scopeKey.slice(prefix.length).replace(/^_/, '')
  return rest === '' ? scopeKey : rest
}

/**
 * Format a multi-round trajectory array as `#168 → #92 → #38`.
 * @param item - recommended product with `recentRanks`.
 * @returns compact trajectory text.
 */
export function formatTrajectory(item: RecommendedItem): string {
  if (item.recentRanks.length <= 1) {
    return item.rankPrevious === undefined
      ? `#${String(item.rankCurrent)}`
      : `#${String(item.rankPrevious)} → #${String(item.rankCurrent)}`
  }
  return item.recentRanks.map(point => `#${String(point.rank)}`).join(' → ')
}

/**
 * Map a recommendation signal to its localized badge copy and visual tone tag.
 * @param signal - closed recommendation signal discriminant.
 * @param t - report locale translator.
 * @returns localized badge copy and tone identifier.
 */
export function signalPresentation(
  signal: LuopanRecommendationSignal,
  t: ReportTranslate,
): { copy: string; tone: 'steady' | 'surge' | 'fresh' } {
  switch (signal) {
    case 'steady_climber':
      return { copy: t('signal.steady_climber'), tone: 'steady' }
    case 'surging_dark_horse':
      return { copy: t('signal.surging_dark_horse'), tone: 'surge' }
    case 'high_new_entry':
      return { copy: t('signal.high_new_entry'), tone: 'fresh' }
    /* v8 ignore next 2 -- closed-union backstop */
    default:
      return assertNever(signal)
  }
}

/**
 * Render the objective factual recommendation basis sentence for one candidate.
 * @param item - recommended product.
 * @param t - report locale translator.
 * @returns localized factual basis sentence.
 */
export function recommendationBasis(item: RecommendedItem, t: ReportTranslate): string {
  const trajectory = formatTrajectory(item)
  switch (item.signal) {
    case 'steady_climber':
      return t('basis.steady_climber', {
        rounds: item.consecutiveRounds,
        trajectory,
        rank: item.rankCurrent,
      })
    case 'surging_dark_horse':
      return t('basis.surging_dark_horse', {
        delta: item.rankDelta ?? 0,
        rank: item.rankCurrent,
        trajectory,
      })
    case 'high_new_entry':
      return t('basis.high_new_entry', { rank: item.rankCurrent })
    /* v8 ignore next 2 -- closed-union backstop */
    default:
      return assertNever(item.signal)
  }
}

/**
 * Render the localized caution text for one caution code.
 * @param caution - closed caution discriminant.
 * @param t - report locale translator.
 * @returns localized caution reminder.
 */
export function cautionCopy(caution: LuopanRecommendationCaution, t: ReportTranslate): string {
  switch (caution) {
    case 'single_round_spike':
      return t('caution.single_round_spike')
    case 'new_entry_unverified':
      return t('caution.new_entry_unverified')
    case 'flagship_shop':
      return t('caution.flagship_shop')
    case 'low_price_margin':
      return t('caution.low_price_margin')
    case 'high_price_ticket':
      return t('caution.high_price_ticket')
    /* v8 ignore next 2 -- closed-union backstop */
    default:
      return assertNever(caution)
  }
}

/**
 * Render a skip-reason pill's localized copy.
 * @param reason - closed dismiss-reason discriminant.
 * @param t - report locale translator.
 * @returns localized reason copy.
 */
export function dismissReasonCopy(reason: LuopanDismissReason, t: ReportTranslate): string {
  switch (reason) {
    case 'shop_unfollowable':
      return t('reason.shop_unfollowable')
    case 'no_supply_margin':
      return t('reason.no_supply_margin')
    case 'category_mismatch':
      return t('reason.category_mismatch')
    case 'already_selling':
      return t('reason.already_selling')
    case 'other':
      return t('reason.other')
    /* v8 ignore next 2 -- closed-union backstop */
    default:
      return assertNever(reason)
  }
}

/**
 * Render a picked candidate's live `compass.db` board status badge and tone.
 * @param item - candidate item from `/__luopan/candidates/*`.
 * @param t - report locale translator.
 * @returns localized status badge and visual tone.
 */
export function liveBoardPresentation(
  item: CandidateItem,
  t: ReportTranslate,
): { copy: string; tone: 'up' | 'steady' | 'warn' | 'danger' | 'muted' } {
  const check = item.liveCheck
  const status = check?.status ?? 'awaiting_next_round'
  const rank = check?.latestRank ?? '—'
  const delta = Math.abs(check?.rankDeltaFromPick ?? 0)
  switch (status) {
    case 'still_climbing':
      return { copy: t('live.still_climbing', { rank, delta }), tone: 'up' }
    case 'holding':
      return { copy: t('live.holding', { rank }), tone: 'steady' }
    case 'slipping':
      return { copy: t('live.slipping', { rank, delta }), tone: 'warn' }
    case 'dropped':
      return { copy: t('live.dropped'), tone: 'danger' }
    case 'awaiting_next_round':
      return {
        copy: check?.latestRank === undefined ? t('live.awaiting_next_round') : t('live.awaitingRanked', { rank: check.latestRank }),
        tone: 'muted',
      }
    /* v8 ignore next 2 -- closed-union backstop */
    default:
      return assertNever(status)
  }
}

/**
 * Render localized label for one post-testing outcome.
 * @param outcome - closed test-outcome discriminant.
 * @param t - report locale translator.
 * @returns localized outcome copy.
 */
export function outcomeCopy(outcome: LuopanTestOutcome, t: ReportTranslate): string {
  switch (outcome) {
    case 'pending':
      return t('outcome.pending')
    case 'hit':
      return t('outcome.hit')
    case 'clicks_no_orders':
      return t('outcome.clicks_no_orders')
    case 'no_traffic':
      return t('outcome.no_traffic')
    /* v8 ignore next 2 -- closed-union backstop */
    default:
      return assertNever(outcome)
  }
}

/** Diagnosis card model computed from a picked candidate's outcome + live `compass.db` status. */
export interface OutcomeAttribution {
  /** Localized diagnosis body. */
  diagnosis: string
  /** Visual tone of the attribution card. */
  tone: 'positive' | 'reassure' | 'diagnose'
  /** Whether to show the 1-click optimization follow-up button. */
  offerOptimizeAsk: boolean
}

/**
 * Compute post-testing outcome attribution by cross-checking `outcome` against `liveCheck`.
 * @param item - picked candidate with outcome and live board check.
 * @param t - report locale translator.
 * @returns attribution diagnosis, or undefined while `outcome === 'pending'`.
 */
export function computeOutcomeAttribution(item: CandidateItem, t: ReportTranslate): OutcomeAttribution | undefined {
  switch (item.outcome) {
    case 'pending':
      return undefined
    case 'hit':
      return {
        diagnosis: t('attribution.hitNote'),
        tone: 'positive',
        offerOptimizeAsk: false,
      }
    case 'no_traffic':
    case 'clicks_no_orders': {
      const liveStatus = item.liveCheck?.status ?? 'awaiting_next_round'
      if (liveStatus === 'dropped' || liveStatus === 'slipping') {
        return {
          diagnosis: t('attribution.marketFaded'),
          tone: 'reassure',
          offerOptimizeAsk: false,
        }
      }
      if (liveStatus === 'still_climbing' || liveStatus === 'holding') {
        const rank = item.liveCheck?.latestRank ?? item.rank ?? '—'
        return {
          diagnosis: item.outcome === 'no_traffic'
            ? t('attribution.activeNoTraffic', { rank })
            : t('attribution.activeNoConversion', { rank }),
          tone: 'diagnose',
          offerOptimizeAsk: true,
        }
      }
      return {
        diagnosis: item.outcome === 'no_traffic'
          ? t('attribution.pendingNoTraffic')
          : t('attribution.pendingNoConversion'),
        tone: 'diagnose',
        offerOptimizeAsk: true,
      }
    }
    /* v8 ignore next 2 -- closed-union backstop */
    default:
      return assertNever(item.outcome)
  }
}

/**
 * Convert a recommended item into a `LuopanCandidateInput` payload.
 * @param item - recommended item from `/__luopan/report/recommendations`.
 * @param extra - screening status and optional dismiss reason.
 * @returns candidate input ready for `/__luopan/candidates/put`.
 */
export function candidateInputFromRecommendation(
  item: RecommendedItem,
  extra: Pick<LuopanCandidateInput, 'status' | 'dismissReason'>,
): LuopanCandidateInput {
  return {
    productId: item.productId,
    scopeKey: item.scopeKey,
    title: item.title,
    shop: item.shop,
    category: item.leafCategory !== '' ? item.leafCategory : item.category,
    url: item.url,
    image: item.image,
    rank: item.rankCurrent,
    runId: item.runId,
    payAmount: item.payAmount,
    price: item.price,
    signal: item.signal,
    cautions: item.cautions,
    ...extra,
  }
}

/**
 * Convert a raw event or board row into a `LuopanCandidateInput` payload.
 * @param row - event or board row.
 * @param runId - optional round id when known.
 * @returns candidate input ready for `/__luopan/candidates/put`.
 */
export function candidateInputFromRow(row: ReportRow, runId?: string): LuopanCandidateInput {
  const rank = 'rank' in row ? row.rank : row.rankCurrent
  const price = 'priceRange' in row ? row.priceRange : row.price
  return {
    productId: row.productId,
    scopeKey: row.scopeKey,
    title: row.title || row.productId,
    shop: row.shop,
    category: row.leafCategory || row.category,
    url: row.url,
    image: row.image,
    ...rank === undefined ? {} : { rank },
    ...runId === undefined || runId === '' ? {} : { runId },
    payAmount: row.payAmount,
    price,
    status: 'picked',
  }
}
