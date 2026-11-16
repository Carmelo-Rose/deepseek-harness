/**
 * Tenant-level report candidates, screening feedback, and lane preferences:
 * keyed by lane + product id so screening choices (`picked` / `dismissed`),
 * post-testing outcomes (`pending` / `hit` / `clicks_no_orders` / `no_traffic`),
 * and muted shops or down-weighted categories persist across every daily report
 * of that lane.
 *
 * Storage is a `storageDomain` KV unit inside the tenant's own DSH_HOME, so
 * tenants are isolated by the process boundary the gateway already draws.
 * Every route takes report coordinates: the lane and authorized `scopePrefix`
 * come from the authorized report's batch, never from the request body.
 * @module @deepseek-ai/dsh-experimental-luopan-report/candidates
 */

import type { DatabaseSync } from 'node:sqlite'
import type { Context } from '@deepseek-ai/cordis'
import { defineDomain, domainTable, type Domain } from '@deepseek-ai/dsh-storage-domain'
import {
  RECOMMENDATION_CAUTIONS,
  RECOMMENDATION_SIGNALS,
  lookupProductBoardStatuses,
} from '@deepseek-ai/dsh-experimental-tool-luopan/db'
import type {
  BoardStatusItem,
  LuopanBoardStatusCheck,
  LuopanRecommendationCandidate,
} from '@deepseek-ai/dsh-experimental-tool-luopan/db'
import { z } from 'zod'
import { DeliveryError } from './http-util.ts'
import { accessOf, authorizeReportAccess, serve } from './report-data.ts'
import {
  CANDIDATES_LIST_PATH,
  CANDIDATES_OUTCOME_PATH,
  CANDIDATES_PREFERENCES_PATH,
  CANDIDATES_PUT_PATH,
  CANDIDATES_REMOVE_PATH,
  CANDIDATE_STATUSES,
  CANDIDATE_VIAS,
  DISMISS_REASONS,
  TEST_OUTCOMES,
} from './report-api.ts'
import type {
  CandidatesListReply,
  CandidatesOutcomeReply,
  CandidatesPreferencesReply,
  CandidatesPutReply,
  CandidatesRemoveReply,
  LuopanCandidate,
  LuopanCandidateInput,
  LuopanCandidateLiveCheck,
  LuopanCandidateLiveStatus,
  LuopanCandidateVia,
  LuopanCandidateView,
  LuopanPreferenceSummary,
  LuopanRecommendedItem,
  LuopanTestOutcome,
} from './report-api.ts'

/** A lane keeps at most this many candidate records; a new entry beyond it is refused. */
const MAX_CANDIDATES = 500
/** Maximum muted shops or down-weighted categories retained per lane. */
const MAX_PREFERENCE_ITEMS = 200
/** Douyin product ids are decimal digit strings. */
const PRODUCT_ID = /^\d{1,32}$/
const DAY_MS = 86_400_000
/** Score reduction applied to categories skipped with `category_mismatch`. */
const DOWNWEIGHT_SCORE_DELTA = -18
/** Score bonus applied to categories where a picked item achieved `hit`. */
const HIT_CATEGORY_BONUS = 8
/** Per-flop penalty applied to `single_round_spike` items, capped at 24. */
const SPIKE_PENALTY_STEP = 8
const MAX_SPIKE_PENALTY = 24

/* v8 ignore next 3 -- closed-union backstop; only reached if a check state is forged */
function assertNever(value: never): never {
  throw new Error(`Unexpected discriminant: ${String(value)}`)
}

const text = (max: number) => z.string().max(max)

/** Stored per-lane filter preferences mutated by skip reasons or explicit preference actions. */
export interface StoredLanePreferences {
  lane: string
  mutedShops: string[]
  downweightedCategories: string[]
  updatedAt: number
}

const baseProductShape = {
  productId: z.string().regex(PRODUCT_ID),
  scopeKey: z.string().min(1).max(200),
  title: text(500),
  shop: text(200),
  category: text(200),
  url: text(2000),
  image: text(2000),
  rank: z.number().int().positive().optional(),
  runId: text(100).optional(),
  payAmount: text(100),
  price: text(100),
  signal: z.enum(RECOMMENDATION_SIGNALS).optional(),
  cautions: z.array(z.enum(RECOMMENDATION_CAUTIONS)).max(10).optional(),
}

const candidateInputSchema = z.object({
  ...baseProductShape,
  status: z.enum(CANDIDATE_STATUSES).optional(),
  dismissReason: z.enum(DISMISS_REASONS).optional(),
  outcome: z.enum(TEST_OUTCOMES).optional(),
  note: text(500).optional(),
  muteShop: z.boolean().optional(),
}) as z.ZodType<LuopanCandidateInput>

const candidateSchema = z.object({
  ...baseProductShape,
  lane: z.string().min(1).max(64),
  status: z.enum(CANDIDATE_STATUSES).default('picked'),
  dismissReason: z.enum(DISMISS_REASONS).optional(),
  dismissedAt: z.number().int().nonnegative().optional(),
  outcome: z.enum(TEST_OUTCOMES).default('pending'),
  outcomeUpdatedAt: z.number().int().nonnegative().optional(),
  note: text(500).optional(),
  addedAt: z.number().int().nonnegative(),
  source: z.object({ sessionId: z.string().min(1).max(200), reportId: z.string().min(1).max(9), date: z.string().max(10) }),
  via: z.enum(CANDIDATE_VIAS).optional(),
}) as z.ZodType<LuopanCandidate>

const preferencesSchema = z.object({
  lane: z.string().min(1).max(64),
  mutedShops: z.array(text(200)).max(MAX_PREFERENCE_ITEMS),
  downweightedCategories: z.array(text(200)).max(MAX_PREFERENCE_ITEMS),
  updatedAt: z.number().int().nonnegative(),
}) as z.ZodType<StoredLanePreferences>

const outcomeUpdateSchema = z.object({
  productId: z.string().regex(PRODUCT_ID),
  outcome: z.enum(TEST_OUTCOMES),
  note: text(500).optional(),
})

const preferenceUpdateSchema = z.object({
  unmuteShop: text(200).optional(),
  restoreCategory: text(200).optional(),
  reset: z.boolean().optional(),
})

/**
 * Candidates keyed by `<lane>:<productId>` and lane preferences keyed by `<lane>`.
 * Version 2 remains backward-compatible with version 1 candidate records via
 * schema defaults (`status: 'picked'`, `outcome: 'pending'`).
 */
export const luopanCandidatesDomainSpec = defineDomain({
  name: 'luopan_candidates',
  version: 2,
  compatibleVersions: [1],
  tables: {
    candidates: domainTable<string, LuopanCandidate>(candidateSchema),
    preferences: domainTable<string, StoredLanePreferences>(preferencesSchema),
  },
})

type CandidatesDomain = Domain<typeof luopanCandidatesDomainSpec>

/** Tunables consumed by candidate follow-up tracking and recommendation filtering. */
export interface CandidatePolicyConfig {
  dismissCooldownDays: number
  feedbackReminderDays: number
}

/** Resolved lane feedback snapshot used by `/__luopan/report/recommendations`. */
export interface LaneFeedbackState {
  candidatesEnabled: boolean
  excludedIds: ReadonlySet<string>
  pickedCount: number
  pendingFollowUpCount: number
  dueFollowUpCount: number
  preferences: LuopanPreferenceSummary
}

/** Handle held by report routes to read lane feedback when `storageDomain` is mounted. */
export interface CandidatesReader {
  readLaneState(lane: string, now: number): Promise<LaneFeedbackState>
}

/** Report coordinates a candidate's first screening is attributed to. */
export interface CandidateWriteSource {
  sessionId: string
  reportId: string
  date: string
}

/** Fields of one post-testing outcome write. */
export interface CandidateOutcomeUpdate {
  productId: string
  outcome: LuopanTestOutcome
  /** Replaces the stored note when present. */
  note?: string | undefined
}

/**
 * Lane operations shared by the browser routes and the Agent tools. Callers
 * authorize the report first and pass its batch's lane and scope prefix.
 */
export interface CandidatesStore extends CandidatesReader {
  /**
   * Read one stored record.
   * @param lane - lane of the authorized report.
   * @param productId - Douyin product id.
   * @returns the record, or undefined when the lane holds none for the product.
   */
  get(lane: string, productId: string): Promise<LuopanCandidate | undefined>
  /**
   * List the lane's records, newest first, with live board status and active preferences.
   * @param lane - lane of the authorized report.
   * @param scopePrefix - authorized scope prefix used for live board checks.
   * @returns the annotated records, the reminder threshold, and the preference summary.
   */
  list(lane: string, scopePrefix: string): Promise<CandidatesListReply>
  /**
   * Save a picked or dismissed record and apply the skip reason's preference effect.
   * Rejects with `DeliveryError` 409 when the lane is full of live records.
   * @param lane - lane of the authorized report.
   * @param scopePrefix - authorized scope prefix used for the live board check.
   * @param source - report recorded as the origin when the product is new to the lane.
   * @param input - product facts and screening fields.
   * @param via - surface making the write.
   * @returns the stored record with its live status, plus the updated preferences.
   */
  put(
    lane: string,
    scopePrefix: string,
    source: CandidateWriteSource,
    input: LuopanCandidateInput,
    via: LuopanCandidateVia,
  ): Promise<CandidatesPutReply>
  /**
   * Record the post-testing outcome of a picked record.
   * Rejects with `DeliveryError` 404 when the product is not picked in the lane.
   * @param lane - lane of the authorized report.
   * @param scopePrefix - authorized scope prefix used for the live board check.
   * @param update - product, outcome, and optional note.
   * @param via - surface making the write.
   * @returns the updated record with its live status, plus the updated preferences.
   */
  recordOutcome(
    lane: string,
    scopePrefix: string,
    update: CandidateOutcomeUpdate,
    via: LuopanCandidateVia,
  ): Promise<CandidatesOutcomeReply>
}

/** Mutable box linking `ctx.inject(['storageDomain'])` to the always-mounted report routes. */
export interface CandidatesReaderSlot {
  current?: CandidatesReader | undefined
}

function candidateKey(lane: string, productId: string): string {
  return `${lane}:${productId}`
}

function addBoundedUnique(items: readonly string[], entry: string): string[] | undefined {
  const trimmed = entry.trim()
  if (trimmed === '' || items.includes(trimmed)) return undefined
  const next = [...items, trimmed]
  return next.length > MAX_PREFERENCE_ITEMS ? next.slice(next.length - MAX_PREFERENCE_ITEMS) : next
}

/**
 * Return an empty feedback snapshot for compositions without `storageDomain`.
 * @returns zeroed lane state with `candidatesEnabled: false`.
 */
export function emptyLaneFeedbackState(): LaneFeedbackState {
  return {
    candidatesEnabled: false,
    excludedIds: new Set(),
    pickedCount: 0,
    pendingFollowUpCount: 0,
    dueFollowUpCount: 0,
    preferences: {
      mutedShops: [],
      downweightedCategories: [],
      boostedCategories: [],
      spikePenalty: 0,
      dismissedCount: 0,
    },
  }
}

/**
 * Map one raw `compass.db` board check onto the client-facing live status enum.
 * @param check - live snapshot check from `lookupProductBoardStatuses`, when available.
 * @returns client-facing live check with exhaustive status classification.
 */
export function toCandidateLiveCheck(check: LuopanBoardStatusCheck | undefined): LuopanCandidateLiveCheck {
  if (check === undefined) return { status: 'awaiting_next_round' }
  const details = {
    ...check.latestRunId === undefined ? {} : { latestRunId: check.latestRunId },
    ...check.latestLabel === undefined ? {} : { latestLabel: check.latestLabel },
    ...check.latestRank === undefined ? {} : { latestRank: check.latestRank },
    ...check.rankDeltaFromPick === undefined ? {} : { rankDeltaFromPick: check.rankDeltaFromPick },
  }
  switch (check.state) {
    case 'same_round':
      return { status: 'awaiting_next_round', ...details }
    case 'dropped':
      return { status: 'dropped', ...details }
    case 'on_board': {
      const delta = check.rankDeltaFromPick ?? 0
      const status: LuopanCandidateLiveStatus = delta >= 5
        ? 'still_climbing'
        : delta <= -15
          ? 'slipping'
          : 'holding'
      return { status, ...details }
    }
    /* v8 ignore next 2 -- closed-union backstop; all LuopanBoardCheckState tags are handled */
    default:
      return assertNever(check.state)
  }
}

function boardStatusItem(record: LuopanCandidate): BoardStatusItem {
  return {
    productId: record.productId,
    scopeKey: record.scopeKey,
    ...record.runId === undefined ? {} : { pickRunId: record.runId },
    pickedAt: record.addedAt,
    pickDate: record.source.date,
    ...record.rank === undefined ? {} : { pickRank: record.rank },
  }
}

function toCandidateView(
  record: LuopanCandidate,
  boardStatuses: ReadonlyMap<string, LuopanBoardStatusCheck>,
  reminderThresholdMs: number,
  now: number,
): LuopanCandidateView {
  if (record.status !== 'picked') return record
  return {
    ...record,
    liveCheck: toCandidateLiveCheck(boardStatuses.get(record.productId)),
    followUpDue: record.outcome === 'pending' && now - record.addedAt >= reminderThresholdMs,
  }
}

function annotateOneCandidate(
  db: DatabaseSync,
  scopePrefix: string,
  record: LuopanCandidate,
  reminderDays: number,
  now: number,
): LuopanCandidateView {
  if (record.status !== 'picked') return record
  const boardStatuses = lookupProductBoardStatuses(db, [boardStatusItem(record)], scopePrefix)
  return toCandidateView(record, boardStatuses, reminderDays * DAY_MS, now)
}

function annotateCandidates(
  db: DatabaseSync,
  scopePrefix: string,
  records: readonly LuopanCandidate[],
  reminderDays: number,
  now: number,
): LuopanCandidateView[] {
  const pickedItems = records.filter(record => record.status === 'picked').map(boardStatusItem)
  const boardStatuses = lookupProductBoardStatuses(db, pickedItems, scopePrefix)
  const reminderThresholdMs = reminderDays * DAY_MS
  return records.map(record => toCandidateView(record, boardStatuses, reminderThresholdMs, now))
}

function summarizeLane(
  records: readonly LuopanCandidate[],
  storedPrefs: StoredLanePreferences | undefined,
  policy: CandidatePolicyConfig,
  now: number,
): LaneFeedbackState {
  const excludedIds = new Set<string>()
  const boosted = new Set<string>()
  let pickedCount = 0
  let pendingFollowUpCount = 0
  let dueFollowUpCount = 0
  let dismissedCount = 0
  let spikeFlops = 0
  const cooldownMs = policy.dismissCooldownDays * DAY_MS
  const reminderMs = policy.feedbackReminderDays * DAY_MS

  for (const record of records) {
    if (record.status === 'picked') {
      pickedCount++
      excludedIds.add(record.productId)
      if (record.outcome === 'pending') {
        pendingFollowUpCount++
        if (now - record.addedAt >= reminderMs) dueFollowUpCount++
      } else if (record.outcome === 'hit' && record.category !== '') {
        boosted.add(record.category)
      } else if (record.outcome === 'no_traffic' && record.cautions?.includes('single_round_spike') === true) {
        // Learn only from the items the penalty is applied to, so a flop always feeds back on its own kind.
        spikeFlops++
      }
    } else {
      dismissedCount++
      const dismissedTime = record.dismissedAt ?? record.addedAt
      if (cooldownMs > 0 && now - dismissedTime < cooldownMs) {
        excludedIds.add(record.productId)
      }
    }
  }

  return {
    candidatesEnabled: true,
    excludedIds,
    pickedCount,
    pendingFollowUpCount,
    dueFollowUpCount,
    preferences: {
      mutedShops: storedPrefs === undefined ? [] : [...storedPrefs.mutedShops],
      downweightedCategories: storedPrefs === undefined ? [] : [...storedPrefs.downweightedCategories],
      boostedCategories: [...boosted].sort(),
      spikePenalty: Math.min(MAX_SPIKE_PENALTY, spikeFlops * SPIKE_PENALTY_STEP),
      dismissedCount,
    },
  }
}

/**
 * Filter, adjust scores by tenant lane feedback, and diversify categories across the basket.
 * @param rawCandidates - objective candidates from `selectReportRecommendations`.
 * @param laneState - active exclusions and preference weights for the lane.
 * @param limit - primary recommendation basket size.
 * @param categoryCap - maximum primary slots per category while other categories remain available.
 * @returns primary `items`, `backups` pool, and `totalEligible` count.
 */
export function rankRecommendationsForTenant(
  rawCandidates: readonly LuopanRecommendationCandidate[],
  laneState: LaneFeedbackState,
  limit: number,
  categoryCap: number,
): { items: LuopanRecommendedItem[]; backups: LuopanRecommendedItem[]; totalEligible: number } {
  const mutedShops = new Set(laneState.preferences.mutedShops)
  const downweighted = new Set(laneState.preferences.downweightedCategories)
  const boosted = new Set(laneState.preferences.boostedCategories)
  const spikePenalty = laneState.preferences.spikePenalty

  const scored: LuopanRecommendedItem[] = []
  for (const raw of rawCandidates) {
    if (laneState.excludedIds.has(raw.productId)) continue
    if (raw.shop !== '' && mutedShops.has(raw.shop)) continue
    const primaryCat = raw.leafCategory !== '' ? raw.leafCategory : raw.category
    const isDownweighted = (primaryCat !== '' && downweighted.has(primaryCat))
      || (raw.category !== '' && downweighted.has(raw.category))
    const isBoosted = !isDownweighted && primaryCat !== '' && boosted.has(primaryCat)
    const categoryDelta = isDownweighted ? DOWNWEIGHT_SCORE_DELTA : isBoosted ? HIT_CATEGORY_BONUS : 0
    const spikeDelta = spikePenalty > 0 && raw.cautions.includes('single_round_spike') ? -spikePenalty : 0
    const adjustedScore = Math.round((raw.baseScore + categoryDelta + spikeDelta) * 10) / 10
    const categoryAdjustment = isDownweighted ? 'downweighted' : isBoosted ? 'boosted' : undefined
    scored.push({
      ...raw,
      adjustedScore,
      ...categoryAdjustment === undefined ? {} : { categoryAdjustment },
    })
  }

  scored.sort(
    (left, right) => right.adjustedScore - left.adjustedScore
      || left.rankCurrent - right.rankCurrent
      || left.productId.localeCompare(right.productId),
  )

  const items: LuopanRecommendedItem[] = []
  const deferred: LuopanRecommendedItem[] = []
  const perCategory = new Map<string, number>()

  for (const item of scored) {
    const key = item.leafCategory !== '' ? item.leafCategory : item.category !== '' ? item.category : item.scopeKey
    const used = perCategory.get(key) ?? 0
    if (items.length < limit && used < categoryCap) {
      items.push(item)
      perCategory.set(key, used + 1)
    } else {
      deferred.push(item)
    }
  }

  for (const fallback of deferred) {
    if (items.length >= limit) break
    items.push(fallback)
  }

  const chosenIds = new Set(items.map(item => item.productId))
  const backups = deferred.filter(item => !chosenIds.has(item.productId)).slice(0, limit)
  return { items, backups, totalEligible: scored.length }
}

/**
 * Register the candidate, outcome, and preference routes over the tenant's
 * `luopan_candidates` storage domain, and publish the lane reader into `readerSlot`.
 * @param ctx - context carrying `storageDomain`, the web server, and the report services.
 * @param database - lazy read-only compass.db connection used to authorize reports and check live status.
 * @param policy - configured reminder and dismiss-cooldown thresholds.
 * @param readerSlot - slot shared with `/__luopan/report/recommendations`.
 * @returns the lane operations the routes run, for the Agent tools to share.
 */
export function registerCandidateRoutes(
  ctx: Context,
  database: () => DatabaseSync,
  policy: CandidatePolicyConfig,
  readerSlot: CandidatesReaderSlot,
): CandidatesStore {
  let opened: Promise<CandidatesDomain> | undefined
  // A failed open is not cached, so the next request retries instead of failing forever.
  const domain = (): Promise<CandidatesDomain> => (opened ??= ctx.storageDomain.open(luopanCandidatesDomainSpec).catch((error: unknown) => {
    opened = undefined
    throw error
  }))

  const laneRecords = (handle: CandidatesDomain, lane: string): LuopanCandidate[] =>
    [...handle.table('candidates').entries()]
      .filter(([key]) => key.startsWith(`${lane}:`))
      .map(([, value]) => value)
      .sort((left, right) => right.addedAt - left.addedAt)

  const readStateFromHandle = (handle: CandidatesDomain, lane: string, now: number): LaneFeedbackState =>
    summarizeLane(laneRecords(handle, lane), handle.table('preferences').get(lane), policy, now)

  const laneOf = async (body: Record<string, unknown>): Promise<{
    lane: string
    scopePrefix: string
    sessionId: string
    reportId: string
    date: string
  }> => {
    const { sessionId, reportId } = accessOf(body)
    const { batch } = await authorizeReportAccess(ctx, database, sessionId, reportId)
    return {
      lane: batch.lane,
      scopePrefix: batch.summary.scopePrefix,
      sessionId,
      reportId,
      date: sessionId.slice(`luopan-${batch.lane}-`.length),
    }
  }

  // Writes read-modify-write the lane's records and preferences; run them one at a
  // time per lane so two quick skips cannot overwrite each other's muted shop.
  const laneQueues = new Map<string, Promise<void>>()
  const withLaneLock = <T>(lane: string, work: () => Promise<T>): Promise<T> => {
    const run = (laneQueues.get(lane) ?? Promise.resolve()).then(work)
    const tail = run.then(() => undefined, () => undefined)
    laneQueues.set(lane, tail)
    void tail.then(() => { if (laneQueues.get(lane) === tail) laneQueues.delete(lane) })
    return run
  }

  const put: CandidatesStore['put'] = (lane, scopePrefix, source, input, via) => withLaneLock(lane, async () => {
    const handle = await domain()
    const table = handle.table('candidates')
    const key = candidateKey(lane, input.productId)
    const existing = table.get(key)
    const now = Date.now()
    if (existing === undefined) {
      const laneEntries = [...table.entries()].filter(([entryKey]) => entryKey.startsWith(`${lane}:`))
      if (laneEntries.length >= MAX_CANDIDATES) {
        // Skips accumulate daily; once their cooldown has lapsed they no longer
        // affect recommendations, so the oldest of them make room before refusing.
        const cooldownMs = policy.dismissCooldownDays * DAY_MS
        const expired = laneEntries
          .filter(([, value]) => value.status === 'dismissed' && now - (value.dismissedAt ?? value.addedAt) >= cooldownMs)
          .sort(([, left], [, right]) => (left.dismissedAt ?? left.addedAt) - (right.dismissedAt ?? right.addedAt))
        const needed = laneEntries.length - MAX_CANDIDATES + 1
        if (expired.length < needed) throw new DeliveryError(409, 'candidate limit reached')
        for (const [expiredKey] of expired.slice(0, needed)) await table.delete(expiredKey)
      }
    }
    const status = input.status ?? 'picked'
    const outcome = status === 'picked'
      ? (input.outcome ?? (existing?.status === 'picked' ? existing.outcome : 'pending'))
      : 'pending'
    const addedAt = status === 'picked' && existing?.status === 'picked' ? existing.addedAt : now
    const dismissReason = status === 'dismissed' ? (input.dismissReason ?? 'other') : undefined
    const dismissedAt = status === 'dismissed' ? now : undefined
    const outcomeUpdatedAt = status === 'picked' && input.outcome !== undefined && input.outcome !== 'pending'
      ? now
      : existing?.outcomeUpdatedAt
    const note = input.note ?? existing?.note
    const signal = input.signal ?? existing?.signal
    const cautions = input.cautions ?? existing?.cautions
    const runId = input.runId ?? existing?.runId
    const candidate: LuopanCandidate = {
      productId: input.productId,
      scopeKey: input.scopeKey,
      title: input.title,
      shop: input.shop,
      category: input.category,
      url: input.url,
      image: input.image,
      ...input.rank === undefined ? {} : { rank: input.rank },
      ...runId === undefined ? {} : { runId },
      payAmount: input.payAmount,
      price: input.price,
      ...signal === undefined ? {} : { signal },
      ...cautions === undefined ? {} : { cautions },
      lane,
      status,
      ...dismissReason === undefined ? {} : { dismissReason },
      ...dismissedAt === undefined ? {} : { dismissedAt },
      outcome,
      ...outcomeUpdatedAt === undefined ? {} : { outcomeUpdatedAt },
      ...note === undefined ? {} : { note },
      addedAt,
      source: existing?.source ?? source,
      via,
    }
    await table.put(key, candidate)

    if (status === 'dismissed') {
      const prefTable = handle.table('preferences')
      const prevPref = prefTable.get(lane) ?? { lane, mutedShops: [], downweightedCategories: [], updatedAt: now }
      const addedShops = dismissReason === 'shop_unfollowable' && input.muteShop !== false
        ? addBoundedUnique(prevPref.mutedShops, input.shop)
        : undefined
      const addedCategories = dismissReason === 'category_mismatch'
        ? addBoundedUnique(prevPref.downweightedCategories, input.category)
        : undefined
      if (addedShops !== undefined || addedCategories !== undefined) {
        await prefTable.put(lane, {
          lane,
          mutedShops: addedShops ?? prevPref.mutedShops,
          downweightedCategories: addedCategories ?? prevPref.downweightedCategories,
          updatedAt: now,
        })
      }
    }

    const annotated = annotateOneCandidate(database(), scopePrefix, candidate, policy.feedbackReminderDays, now)
    const state = readStateFromHandle(handle, lane, now)
    return { candidate: annotated, preferences: state.preferences }
  })

  const recordOutcome: CandidatesStore['recordOutcome'] = (lane, scopePrefix, update, via) => withLaneLock(lane, async () => {
    const { productId, outcome, note } = update
    const handle = await domain()
    const table = handle.table('candidates')
    const key = candidateKey(lane, productId)
    const existing = table.get(key)
    if (existing === undefined || existing.status !== 'picked') {
      throw new DeliveryError(404, 'candidate not found')
    }
    const now = Date.now()
    const updated = await table.update(key, (current) => {
      const mergedNote = note === undefined ? current.note : note
      return {
        ...current,
        outcome,
        outcomeUpdatedAt: now,
        via,
        ...mergedNote === undefined ? {} : { note: mergedNote },
      }
    })
    const annotated = annotateOneCandidate(database(), scopePrefix, updated, policy.feedbackReminderDays, now)
    const state = readStateFromHandle(handle, lane, now)
    return { candidate: annotated, preferences: state.preferences }
  })

  const list: CandidatesStore['list'] = async (lane, scopePrefix) => {
    const handle = await domain()
    const now = Date.now()
    const raw = laneRecords(handle, lane)
    const state = summarizeLane(raw, handle.table('preferences').get(lane), policy, now)
    const candidates = annotateCandidates(database(), scopePrefix, raw, policy.feedbackReminderDays, now)
    return {
      candidates,
      feedbackReminderDays: policy.feedbackReminderDays,
      preferences: state.preferences,
    }
  }

  const store: CandidatesStore = {
    readLaneState: async (lane, now) => readStateFromHandle(await domain(), lane, now),
    get: async (lane, productId) => (await domain()).table('candidates').get(candidateKey(lane, productId)),
    list,
    put,
    recordOutcome,
  }

  ctx.effect(() => {
    readerSlot.current = store
    return () => {
      readerSlot.current = undefined
      const pending = opened
      opened = undefined
      /* v8 ignore next -- teardown swallows an in-flight open rejection already surfaced to its caller */
      void pending?.then(handle => handle.close(), () => undefined)
    }
  }, 'luopan-report: candidates domain')

  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    path: CANDIDATES_LIST_PATH,
    handler: (req, res) => serve(ctx, req, res, async (body): Promise<CandidatesListReply> => {
      const { lane, scopePrefix } = await laneOf(body)
      return list(lane, scopePrefix)
    }),
  }), `luopan-report: POST ${CANDIDATES_LIST_PATH}`)

  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    path: CANDIDATES_PUT_PATH,
    handler: (req, res) => serve(ctx, req, res, async (body): Promise<CandidatesPutReply> => {
      const { lane, scopePrefix, sessionId, reportId, date } = await laneOf(body)
      const parsed = candidateInputSchema.safeParse(body.candidate)
      if (!parsed.success) throw new DeliveryError(400, 'invalid candidate')
      return put(lane, scopePrefix, { sessionId, reportId, date }, parsed.data, 'panel')
    }),
  }), `luopan-report: POST ${CANDIDATES_PUT_PATH}`)

  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    path: CANDIDATES_OUTCOME_PATH,
    handler: (req, res) => serve(ctx, req, res, async (body): Promise<CandidatesOutcomeReply> => {
      const { lane, scopePrefix } = await laneOf(body)
      const parsed = outcomeUpdateSchema.safeParse(body)
      if (!parsed.success) throw new DeliveryError(400, 'invalid outcome update')
      return recordOutcome(lane, scopePrefix, parsed.data, 'panel')
    }),
  }), `luopan-report: POST ${CANDIDATES_OUTCOME_PATH}`)

  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    path: CANDIDATES_PREFERENCES_PATH,
    handler: (req, res) => serve(ctx, req, res, async (body): Promise<CandidatesPreferencesReply> => {
      const { lane } = await laneOf(body)
      const parsed = preferenceUpdateSchema.safeParse(body)
      if (!parsed.success) throw new DeliveryError(400, 'invalid preferences update')
      const { unmuteShop, restoreCategory, reset } = parsed.data
      return withLaneLock(lane, async () => {
        const handle = await domain()
        const prefTable = handle.table('preferences')
        const now = Date.now()
        if (reset === true) {
          await prefTable.delete(lane)
        } else {
          const current = prefTable.get(lane)
          if (current !== undefined) {
            const mutedShops = unmuteShop === undefined
              ? current.mutedShops
              : current.mutedShops.filter(shop => shop !== unmuteShop)
            const downweightedCategories = restoreCategory === undefined
              ? current.downweightedCategories
              : current.downweightedCategories.filter(cat => cat !== restoreCategory)
            if (mutedShops.length === 0 && downweightedCategories.length === 0) {
              await prefTable.delete(lane)
            } else {
              await prefTable.put(lane, { lane, mutedShops, downweightedCategories, updatedAt: now })
            }
          }
        }
        const state = readStateFromHandle(handle, lane, now)
        return { preferences: state.preferences }
      })
    }),
  }), `luopan-report: POST ${CANDIDATES_PREFERENCES_PATH}`)

  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    path: CANDIDATES_REMOVE_PATH,
    handler: (req, res) => serve(ctx, req, res, async (body): Promise<CandidatesRemoveReply> => {
      const { lane } = await laneOf(body)
      const { productId } = body
      if (typeof productId !== 'string' || !PRODUCT_ID.test(productId)) throw new DeliveryError(400, 'invalid productId')
      return withLaneLock(lane, async () => {
        const handle = await domain()
        const removed = await handle.table('candidates').delete(candidateKey(lane, productId))
        const state = readStateFromHandle(handle, lane, Date.now())
        return { removed, preferences: state.preferences }
      })
    }),
  }), `luopan-report: POST ${CANDIDATES_REMOVE_PATH}`)

  return store
}
