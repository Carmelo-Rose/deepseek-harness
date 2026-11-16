/**
 * Recommendation screening view (`推荐选品`) and candidate testing pool view (`测款库`)
 * with live `compass.db` status badges and post-test outcome attribution.
 * @module @deepseek-ai/dsh-experimental-ui-luopan-report/client/ReportFeedbackViews
 */

import { useEffect, useState } from 'react'
import type {
  LuopanDismissReason,
  LuopanTestOutcome,
  ReportAccessRequest,
} from '@deepseek-ai/dsh-experimental-luopan-report/report-api'
import {
  webUrl,
  type CandidateItem,
  type PreferenceSummary,
  type RecommendedItem,
  type ReportApi,
} from './api.ts'
import {
  boardLabel,
  cautionCopy,
  compactBand,
  compactPrice,
  computeOutcomeAttribution,
  cx,
  dismissReasonCopy,
  formatTrajectory,
  liveBoardPresentation,
  outcomeCopy,
  recommendationBasis,
  signalPresentation,
  type ReportTranslate,
} from './report-format.ts'
import css from './report.module.css'

const DISMISS_REASONS_LIST: readonly LuopanDismissReason[] = [
  'shop_unfollowable',
  'no_supply_margin',
  'category_mismatch',
  'already_selling',
  'other',
]

const OUTCOME_BUTTONS: readonly Exclude<LuopanTestOutcome, 'pending'>[] = [
  'hit',
  'clicks_no_orders',
  'no_traffic',
]

interface CardBadgeSpec {
  chip: string
  className: string
}

function ProductCardMain(props: {
  rawImage: string
  rawUrl: string
  name: string
  price: string
  badges: readonly CardBadgeSpec[]
  facts: readonly string[]
  basis?: string
  rankCurrent?: number
  trajectory?: string
  onZoom: (preview: { src: string; alt: string }) => void
  t: ReportTranslate
}) {
  const image = webUrl(props.rawImage)
  const url = webUrl(props.rawUrl)
  return (
    <div className={css.recCardMain}>
      {image === undefined
        ? <span className={css.noImage} aria-hidden="true" />
        : (
          <button
            type="button"
            className={css.thumb}
            title={props.t('image.open')}
            aria-label={props.t('image.openNamed', { title: props.name })}
            onClick={() => { props.onZoom({ src: image, alt: props.t('image.alt', { title: props.name }) }) }}
          >
            <img src={image} alt="" loading="lazy" draggable={false} referrerPolicy="no-referrer" />
          </button>
        )}
      <div className={css.recInfo}>
        <div className={css.recBadges}>
          {props.badges.map(badge => (
            <span key={badge.chip} className={badge.className}>{badge.chip}</span>
          ))}
        </div>
        <div className={css.title} title={props.name}>
          {url === undefined
            ? <strong>{props.name}</strong>
            : <a href={url} target="_blank" rel="noopener noreferrer">{props.name}</a>}
        </div>
        <div className={css.recFacts}>
          <strong className={css.price}>{props.price}</strong>
          {props.facts.map(fact => <span key={fact} className={css.factMuted}>{fact}</span>)}
        </div>
        {props.basis !== undefined && <p className={css.recBasis}>{props.basis}</p>}
      </div>
      {props.rankCurrent !== undefined && (
        <div className={css.recRankCol}>
          <strong className={css.recRankNow}>{`#${String(props.rankCurrent)}`}</strong>
          <small className={css.recTrajectory}>{props.trajectory}</small>
        </div>
      )}
    </div>
  )
}

/** Product summary passed when asking the agent about one specific item. */
export interface ProductQuestionTarget {
  productId: string
  title: string
  scopeKey: string
  rank?: number
  price: string
}

/** Props for {@link RecommendationsView}. */
export interface RecommendationsViewProps {
  coordinates: ReportAccessRequest
  scopePrefixes: readonly string[]
  api: ReportApi
  canMutateCandidates: boolean
  pickedIds: ReadonlySet<string>
  pendingFollowUpCount: number
  dueFollowUpCount: number
  feedbackReminderDays: number
  preferences: PreferenceSummary
  busyProductId: string | null
  onPickRecommendation: (item: RecommendedItem) => Promise<boolean>
  onDismissRecommendation: (
    item: RecommendedItem,
    reason: LuopanDismissReason,
  ) => Promise<{ ok: true; mutedShops: readonly string[] } | { ok: false }>
  onUnmuteShop: (shop: string) => Promise<boolean>
  onRestoreCategory: (category: string) => Promise<boolean>
  onResetPreferences: () => Promise<boolean>
  onOpenCandidates: () => void
  onAskProduct: (target: ProductQuestionTarget) => void
  onZoom: (preview: { src: string; alt: string }) => void
  t: ReportTranslate
}

/**
 * Render the `推荐选品` view: honest basket framing, active learned preferences,
 * due follow-up reminder, and scannable recommendation cards with 1-click screening.
 * @param props - view state, callbacks, and translator.
 * @returns recommendations view element.
 */
export function RecommendationsView(props: RecommendationsViewProps) {
  const {
    coordinates,
    scopePrefixes,
    api,
    canMutateCandidates,
    pickedIds,
    pendingFollowUpCount,
    dueFollowUpCount,
    feedbackReminderDays,
    preferences,
    busyProductId,
    t,
  } = props
  const [visibleItems, setVisibleItems] = useState<RecommendedItem[]>([])
  const [backupQueue, setBackupQueue] = useState<RecommendedItem[]>([])
  const [loaded, setLoaded] = useState(false)
  const [failed, setFailed] = useState(false)
  const [reloadSeq, setReloadSeq] = useState(0)
  const [prefsExpanded, setPrefsExpanded] = useState(false)
  const [prefsBusy, setPrefsBusy] = useState(false)
  const [skippingId, setSkippingId] = useState<string | null>(null)

  useEffect(() => {
    const fetchRecs = api.recommendations
    if (fetchRecs === undefined) {
      setLoaded(true)
      return
    }
    const controller = new AbortController()
    setLoaded(false)
    setFailed(false)
    void fetchRecs(coordinates, controller.signal).then((reply) => {
      if (controller.signal.aborted) return
      setVisibleItems(reply.items)
      setBackupQueue(reply.backups)
      setLoaded(true)
    }).catch(() => {
      if (!controller.signal.aborted) setFailed(true)
    })
    return () => { controller.abort() }
  }, [api.recommendations, coordinates, reloadSeq])

  const hasManageablePrefs = preferences.mutedShops.length > 0 || preferences.downweightedCategories.length > 0
  const hasAnySignalPrefs = hasManageablePrefs
    || preferences.boostedCategories.length > 0
    || preferences.spikePenalty > 0

  const handleDismiss = async (item: RecommendedItem, reason: LuopanDismissReason): Promise<void> => {
    const outcome = await props.onDismissRecommendation(item, reason)
    if (!outcome.ok) return
    setSkippingId(null)
    const mutedSet = new Set(outcome.mutedShops)
    setVisibleItems((current) => {
      const filtered = current.filter(
        entry => entry.productId !== item.productId && (entry.shop === '' || !mutedSet.has(entry.shop)),
      )
      const needed = current.length - filtered.length
      const existingIds = new Set(filtered.map(entry => entry.productId))
      const eligibleBackups = backupQueue.filter(
        entry => !existingIds.has(entry.productId)
          && entry.productId !== item.productId
          && (entry.shop === '' || !mutedSet.has(entry.shop)),
      )
      const replacements = eligibleBackups.slice(0, needed)
      if (replacements.length > 0) {
        const replacementIds = new Set(replacements.map(entry => entry.productId))
        setBackupQueue(prev => prev.filter(entry => !replacementIds.has(entry.productId)))
      }
      return [...filtered, ...replacements]
    })
  }

  const runPrefMutation = async (work: () => Promise<boolean>): Promise<void> => {
    setPrefsBusy(true)
    try {
      if (await work()) setReloadSeq(value => value + 1)
    } finally {
      setPrefsBusy(false)
    }
  }

  return <div className={css.recScroll} aria-label={t('recommendations')} tabIndex={0}>
    <div className={css.framingBar}>
      <p className={css.framingCopy}>{t('rec.framing')}</p>
      <div className={css.prefSummaryRow}>
        {hasAnySignalPrefs ? <>
          {preferences.mutedShops.length > 0 && (
            <span className={css.prefTag}>{t('rec.prefSummaryMuted', { count: preferences.mutedShops.length })}</span>
          )}
          {preferences.downweightedCategories.length > 0 && (
            <span className={css.prefTag}>{t('rec.prefSummaryDownweighted', { count: preferences.downweightedCategories.length })}</span>
          )}
          {preferences.boostedCategories.length > 0 && (
            <span className={cx(css.prefTag, css.prefTagBoost)}>
              {t('rec.prefSummaryBoosted', { categories: preferences.boostedCategories.join('、') })}
            </span>
          )}
          {preferences.spikePenalty > 0 && (
            <span className={css.prefTag}>{t('rec.prefSummarySpikePenalty')}</span>
          )}
        </> : <span className={css.prefHint}>{t('rec.learningHint')}</span>}
        {canMutateCandidates && hasManageablePrefs && (
          <button type="button" className={css.linkBtn} aria-expanded={prefsExpanded}
            onClick={() => { setPrefsExpanded(open => !open) }}>
            {t(prefsExpanded ? 'rec.hidePrefs' : 'rec.managePrefs')}
          </button>
        )}
      </div>
      {canMutateCandidates && prefsExpanded && hasManageablePrefs && (
        <div className={css.prefDrawer}>
          <div className={css.prefChips}>
            {preferences.mutedShops.map(shop => (
              <button type="button" key={`shop:${shop}`} className={css.activeChip} disabled={prefsBusy}
                aria-label={t('rec.unmuteShop', { shop })}
                onClick={() => { void runPrefMutation(() => props.onUnmuteShop(shop)) }}>
                {shop}<span aria-hidden="true">×</span>
              </button>
            ))}
            {preferences.downweightedCategories.map(category => (
              <button type="button" key={`cat:${category}`} className={css.activeChip} disabled={prefsBusy}
                aria-label={t('rec.restoreCategory', { category })}
                onClick={() => { void runPrefMutation(() => props.onRestoreCategory(category)) }}>
                {category}<span aria-hidden="true">×</span>
              </button>
            ))}
          </div>
          <button type="button" className={css.ghostBtn} disabled={prefsBusy}
            onClick={() => { void runPrefMutation(props.onResetPreferences) }}>
            {t('rec.resetPrefs')}
          </button>
        </div>
      )}
    </div>

    {canMutateCandidates && dueFollowUpCount > 0 && (
      <div className={cx(css.followBanner, css.followBannerDue)}>
        <span>{t('rec.dueBanner', { count: dueFollowUpCount, days: feedbackReminderDays })}</span>
        <button type="button" onClick={props.onOpenCandidates}>{t('rec.goCandidates')}</button>
      </div>
    )}
    {canMutateCandidates && dueFollowUpCount === 0 && pendingFollowUpCount > 0 && (
      <div className={css.followBanner}>
        <span>{t('rec.pendingBanner', { count: pendingFollowUpCount })}</span>
        <button type="button" onClick={props.onOpenCandidates}>{t('rec.viewCandidates')}</button>
      </div>
    )}

    {failed && (
      <div className={css.message} role="status">
        <span>{t('failed')}</span>
        <button type="button" onClick={() => { setReloadSeq(value => value + 1) }}>{t('retry')}</button>
      </div>
    )}

    {!loaded && !failed && (
      <div role="status" aria-label={t('rec.loading')}>
        {[0, 1, 2].map(index => (
          <div key={index} className={css.skeleton} aria-hidden="true"><i /><span><i /><i /></span><i /></div>
        ))}
      </div>
    )}

    {loaded && !failed && visibleItems.length === 0 && (
      <p className={css.empty}>{t('rec.empty')}</p>
    )}

    {loaded && !failed && visibleItems.length > 0 && (
      <div className={css.recList}>
        {visibleItems.map((item) => {
          const title = item.title || item.productId
          const price = item.price === '' ? '—' : compactPrice(item.price)
          const signal = signalPresentation(item.signal, t)
          const trajectory = formatTrajectory(item)
          const basis = recommendationBasis(item, t)
          const primaryCaution = item.cautions[0]
          const caution = primaryCaution === undefined ? t('caution.general') : cautionCopy(primaryCaution, t)
          const board = boardLabel(item.scopeKey, scopePrefixes)
          const isPicked = pickedIds.has(item.productId)
          const isBusy = busyProductId === item.productId
          const isSkipping = skippingId === item.productId
          const badges: CardBadgeSpec[] = [
            {
              chip: signal.copy,
              className: cx(
                css.signalBadge,
                signal.tone === 'steady' && css.signalSteady,
                signal.tone === 'surge' && css.signalSurge,
                signal.tone === 'fresh' && css.signalFresh,
              ),
            },
            { chip: board, className: cx(css.metaChip) },
            ...(item.consecutiveRounds >= 2
              ? [{ chip: t('rec.rounds', { count: item.consecutiveRounds }), className: cx(css.metaChip) }]
              : []),
            ...(item.categoryAdjustment === 'boosted'
              ? [{ chip: t('rec.catBoosted'), className: cx(css.metaChip, css.prefTagBoost) }]
              : []),
            ...(item.categoryAdjustment === 'downweighted'
              ? [{ chip: t('rec.catDownweighted'), className: cx(css.metaChip) }]
              : []),
          ]

          return <article key={item.productId} className={css.recCard} data-product-id={item.productId}>
            <ProductCardMain
              rawImage={item.image}
              rawUrl={item.url}
              name={title}
              price={price}
              badges={badges}
              facts={[
                ...(item.payAmount === '' ? [] : [t('rec.payBand', { band: compactBand(item.payAmount) })]),
                ...(item.shop === '' ? [] : [item.shop]),
              ]}
              basis={basis}
              rankCurrent={item.rankCurrent}
              trajectory={trajectory}
              onZoom={props.onZoom}
              t={t}
            />

            <div className={css.cautionLine}>
              <strong>{t('caution.prefix')}</strong>
              <span>{caution}</span>
            </div>

            {isSkipping ? (
              <div className={css.skipBar}>
                <span className={css.skipLabel}>{t('rec.skipPrompt')}</span>
                <div className={css.skipPills}>
                  {DISMISS_REASONS_LIST.map(reason => (
                    <button type="button" key={reason} className={css.reasonPill} disabled={isBusy}
                      onClick={() => { void handleDismiss(item, reason) }}>
                      {dismissReasonCopy(reason, t)}
                    </button>
                  ))}
                  <button type="button" className={css.ghostBtn} disabled={isBusy}
                    onClick={() => { setSkippingId(null) }}>
                    {t('rec.cancelSkip')}
                  </button>
                </div>
              </div>
            ) : (
              <div className={css.recActions}>
                {canMutateCandidates && (
                  isPicked ? (
                    <button type="button" className={css.pickedBtn} onClick={props.onOpenCandidates}>
                      {t('rec.picked')}
                    </button>
                  ) : (
                    <>
                      <button type="button" className={css.pickBtn} disabled={isBusy}
                        onClick={() => { void props.onPickRecommendation(item) }}>
                        {t('rec.pick')}
                      </button>
                      <button type="button" className={css.skipBtn} disabled={isBusy}
                        onClick={() => { setSkippingId(item.productId) }}>
                        {t('rec.skip')}
                      </button>
                    </>
                  )
                )}
                <button type="button" className={css.ghostBtn}
                  onClick={() => {
                    props.onAskProduct({
                      productId: item.productId,
                      title,
                      scopeKey: item.scopeKey,
                      rank: item.rankCurrent,
                      price,
                    })
                  }}>
                  {t('askProduct')}
                </button>
              </div>
            )}
          </article>
        })}
      </div>
    )}
  </div>
}

/** Props for {@link CandidatesView}. */
export interface CandidatesViewProps {
  scopePrefixes: readonly string[]
  candidates: readonly CandidateItem[]
  feedbackReminderDays: number
  busyProductId: string | null
  onSetOutcome: (productId: string, outcome: LuopanTestOutcome) => void
  onRemoveCandidate: (productId: string) => void
  onRestoreDismissedToPick: (item: CandidateItem) => void
  onAskProduct: (target: ProductQuestionTarget) => void
  onAskOptimize: (item: CandidateItem) => void
  onZoom: (preview: { src: string; alt: string }) => void
  t: ReportTranslate
}

/**
 * Render the `测款库` view: picked testing items, live `compass.db` board status
 * (including drop-off warnings), Stage 2 outcome toggles, automatic attribution
 * cards, and collapsible skipped history.
 * @param props - candidate list, mutation callbacks, and translator.
 * @returns candidates view element.
 */
export function CandidatesView(props: CandidatesViewProps) {
  const { scopePrefixes, candidates, feedbackReminderDays, busyProductId, t } = props
  const [showDismissed, setShowDismissed] = useState(false)
  const pickedItems = candidates.filter(item => item.status === 'picked')
  const dismissedItems = candidates.filter(item => item.status === 'dismissed')

  return <div className={css.recScroll} aria-label={t('candidates')} tabIndex={0}>
    {pickedItems.length === 0 ? (
      <p className={css.empty}>{t('cand.empty')}</p>
    ) : (
      <div className={css.recList}>
        {pickedItems.map((item) => {
          const title = item.title || item.productId
          const price = item.price === '' ? '—' : compactPrice(item.price)
          const board = boardLabel(item.scopeKey, scopePrefixes)
          const live = liveBoardPresentation(item, t)
          const attribution = computeOutcomeAttribution(item, t)
          const isBusy = busyProductId === item.productId
          const baseline = item.rank === undefined
            ? t('cand.pickedDateOnly', { date: item.source.date })
            : t('cand.pickedBaseline', { rank: item.rank, date: item.source.date })
          const badges: CardBadgeSpec[] = [
            {
              chip: live.copy,
              className: cx(
                css.liveBadge,
                live.tone === 'up' && css.liveUp,
                live.tone === 'steady' && css.liveSteady,
                live.tone === 'warn' && css.liveWarn,
                live.tone === 'danger' && css.liveDanger,
              ),
            },
            ...(item.followUpDue === true
              ? [{ chip: t('cand.dueTag', { days: feedbackReminderDays }), className: cx(css.metaChip, css.dueChip) }]
              : []),
            ...(item.via === 'chat' ? [{ chip: t('cand.viaChat'), className: cx(css.metaChip) }] : []),
          ]

          return <article key={item.productId} className={css.recCard} data-candidate-id={item.productId}>
            <ProductCardMain
              rawImage={item.image}
              rawUrl={item.url}
              name={title}
              price={price}
              badges={badges}
              facts={[
                board,
                ...(item.shop === '' ? [] : [item.shop]),
                baseline,
              ]}
              onZoom={props.onZoom}
              t={t}
            />

            <div className={css.outcomeRow}>
              <div className={css.outcomeButtons} role="group" aria-label={t('outcome.group')}>
                {OUTCOME_BUTTONS.map((outcome) => {
                  const active = item.outcome === outcome
                  return <button type="button" key={outcome} disabled={isBusy}
                    aria-pressed={active}
                    className={cx(
                      css.outcomeBtn,
                      active && outcome === 'hit' && css.outcomeHitActive,
                      active && outcome !== 'hit' && css.outcomeFlopActive,
                    )}
                    onClick={() => { props.onSetOutcome(item.productId, active ? 'pending' : outcome) }}>
                    {outcomeCopy(outcome, t)}
                  </button>
                })}
              </div>
              <div className={css.candSubActions}>
                <button type="button" className={css.ghostBtn}
                  onClick={() => {
                    props.onAskProduct({
                      productId: item.productId,
                      title,
                      scopeKey: item.scopeKey,
                      ...(item.liveCheck?.latestRank !== undefined
                        ? { rank: item.liveCheck.latestRank }
                        : item.rank !== undefined ? { rank: item.rank } : {}),
                      price,
                    })
                  }}>
                  {t('askProduct')}
                </button>
                <button type="button" className={css.ghostBtn} disabled={isBusy}
                  onClick={() => { props.onRemoveCandidate(item.productId) }}>
                  {t('cand.remove')}
                </button>
              </div>
            </div>

            {attribution !== undefined && (
              <div className={cx(
                css.attributionCard,
                attribution.tone === 'positive' && css.attributionPositive,
                attribution.tone === 'reassure' && css.attributionReassure,
                attribution.tone === 'diagnose' && css.attributionDiagnose,
              )}>
                <p>{attribution.diagnosis}</p>
                {attribution.offerOptimizeAsk && (
                  <button type="button" className={css.primary}
                    onClick={() => { props.onAskOptimize(item) }}>
                    {t('attribution.askOptimize')}
                  </button>
                )}
              </div>
            )}
          </article>
        })}
      </div>
    )}

    {dismissedItems.length > 0 && (
      <div className={css.dismissedSection}>
        <button type="button" className={css.dismissedToggle} aria-expanded={showDismissed}
          onClick={() => { setShowDismissed(open => !open) }}>
          {t('cand.dismissedToggle', { count: dismissedItems.length })}
        </button>
        {showDismissed && (
          <div className={css.dismissedList}>
            {dismissedItems.map((item) => {
              const title = item.title || item.productId
              const isBusy = busyProductId === item.productId
              return <div key={item.productId} className={css.dismissedRow}>
                <div className={css.dismissedInfo}>
                  <span className={css.title}>{title}</span>
                  {item.dismissReason !== undefined && (
                    <span className={css.metaChip}>{dismissReasonCopy(item.dismissReason, t)}</span>
                  )}
                </div>
                <div className={css.candSubActions}>
                  <button type="button" className={css.ghostBtn} disabled={isBusy}
                    onClick={() => { props.onRestoreDismissedToPick(item) }}>
                    {t('cand.restorePick')}
                  </button>
                  <button type="button" className={css.ghostBtn} disabled={isBusy}
                    onClick={() => { props.onRemoveCandidate(item.productId) }}>
                    {t('cand.undoSkip')}
                  </button>
                </div>
              </div>
            })}
          </div>
        )}
      </div>
    )}
  </div>
}
