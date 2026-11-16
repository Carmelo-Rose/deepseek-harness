/**
 * Right-sidebar Luopan report reader with personalized product recommendations,
 * two-stage screening/outcome feedback, paged movements/boards, and follow-up drafts.
 * @module @deepseek-ai/dsh-experimental-ui-luopan-report/client/ReportPanel
 */

import { useEffect, useRef, useState } from 'react'
import { useVirtualizer } from '@tanstack/react-virtual'
import { ImageLightbox, MenuSurface, Toast } from '@deepseek-ai/dsh-client-ui-primitives'
import type { PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import { logUiAction, uiActionTarget, type UiActionRecorder } from '@deepseek-ai/dsh-ui-action-log/src/record.ts'
import type {
  LuopanCandidateInput,
  LuopanDismissReason,
  LuopanTestOutcome,
  ReportAccessRequest,
  ReportMetaReply,
} from '@deepseek-ai/dsh-experimental-luopan-report/report-api'
import type {
  SidebarRightNavigationParams,
  SidebarRightTabNavigation,
} from '@deepseek-ai/dsh-client-ui-sidebar-right/client'
import {
  parseReportAddress,
  parseReportView,
  webUrl,
  type CandidateItem,
  type PreferenceSummary,
  type RecommendedItem,
  type ReportApi,
  type ReportPanelView,
  type ReportRow,
} from './api.ts'
import type { ReportKey } from './locales.ts'
import {
  CandidatesView,
  RecommendationsView,
  type ProductQuestionTarget,
} from './ReportFeedbackViews.tsx'
import {
  boardLabel,
  candidateInputFromRecommendation,
  candidateInputFromRow,
  compactBand,
  compactPrice,
  cx,
  liveBoardPresentation,
  outcomeCopy,
} from './report-format.ts'
import css from './report.module.css'
import { beijingTimestamp } from './report-time.ts'

const PAGE_SIZE = 40
/** Start the next page once the reader is this many rows from the loaded end. */
const LOAD_AHEAD = 6
const EVENT_TYPES = ['NEW_ENTRY', 'RANK_UP_50', 'RANK_UP_100', 'RANK_UP_150'] as const
/** Products per grid line; the grid virtualizes whole lines. */
const GRID_COLUMNS = 3
/** Browser-local key of the reader's list/grid choice, shared by every report. */
const LAYOUT_STORAGE_KEY = 'dsh.luopanReport.layout'
/** Category chips kept in the toolbar; the rest open from 全部品类. */
const VISIBLE_CATEGORY_LIMIT = 3

const EMPTY_PREFERENCES: PreferenceSummary = {
  mutedShops: [],
  downweightedCategories: [],
  boostedCategories: [],
  spikePenalty: 0,
  dismissedCount: 0,
}

type PagedView = 'events' | 'board'
type Sort = 'delta' | 'rank'
type Layout = 'list' | 'grid'

/** Query and draft insertion callbacks. */
export interface ReportPanelActions {
  api: ReportApi
  /**
   * Insert a report question without submitting or replacing an existing draft.
   * @param sessionId - the report's Session.
   * @param text - report-aware question to insert.
   * @returns whether the input received the text or already holds user work.
   */
  prefill: (sessionId: string, text: string) => 'filled' | 'occupied'
  recordUiAction?: UiActionRecorder
}
type Copy = PropsLocale<'luopanReport'>
type PanelProps = PropsRuntime<'sidebar.right.pane.tab'> & Copy & ReportPanelActions

/** `MM-DD` of a report's `YYYY-MM-DD` date; other values stay as the collector wrote them. */
function shortDate(date: string): string {
  return /^\d{4}-(\d{2}-\d{2})$/.exec(date)?.[1] ?? date
}

/** The layout this browser last chose; unreadable storage falls back to the list. */
function storedLayout(): Layout {
  try {
    return localStorage.getItem(LAYOUT_STORAGE_KEY) === 'grid' ? 'grid' : 'list'
  } catch (_error) { return 'list' /* Storage is blocked (e.g. privacy mode); the list is the default layout. */ }
}

function storeLayout(layout: Layout): void {
  try {
    localStorage.setItem(LAYOUT_STORAGE_KEY, layout)
  } catch (_error) { /* Storage is blocked or full; the choice then lasts only for this panel. */ }
}

/** A round id (UTC ISO, microsecond precision) rendered as Beijing `MM-DD HH:mm`. */
function roundLabel(runId: string): string {
  const time = Date.parse(runId.replace(/(\.\d{3})\d+/, '$1'))
  if (Number.isNaN(time)) return runId
  return new Date(time + 8 * 3_600_000).toISOString().slice(5, 16).replace('T', ' ')
}

function isEventType(value: string): value is typeof EVENT_TYPES[number] {
  return (EVENT_TYPES as readonly string[]).includes(value)
}

function navigatedView(params: SidebarRightNavigationParams): ReportPanelView | undefined {
  if (params !== undefined && typeof params === 'object' && 'view' in params) {
    return parseReportView(params.view)
  }
  return undefined
}

/**
 * Categories kept as toolbar chips: the largest frozen event counts, plus the
 * current selection when it falls outside that set.
 * @param scopes - boards in collector order.
 * @param counts - frozen event count of each board.
 * @param selected - current board, or `''` for every board.
 * @returns board keys to render beside 全部 and 全部品类.
 */
function visibleCategories(scopes: readonly string[], counts: Record<string, number>, selected: string): string[] {
  const ranked = scopes
    .map((scope, index) => ({ scope, index, count: counts[scope] ?? 0 }))
    .sort((left, right) => right.count - left.count || left.index - right.index)
    .slice(0, VISIBLE_CATEGORY_LIMIT)
    .map(item => item.scope)
  if (selected !== '' && scopes.includes(selected) && !ranked.includes(selected)) ranked.push(selected)
  return ranked
}

/**
 * Resolve a sidebar address and isolate each report's local filters.
 * @param props - sidebar identity, queries, and localized copy.
 * @returns report contents, or an invalid-address message.
 */
export function ReportPanel(props: PanelProps) {
  const { navigation } = props.useTabInfo().tab
  const coordinates = parseReportAddress(navigation.address)
  return coordinates === undefined
    ? <p role="alert">{props.t('unavailable')}</p>
    : <ReportBody
      key={navigation.address}
      coordinates={coordinates}
      navigation={navigation}
      api={props.api}
      prefill={props.prefill}
      {...props.recordUiAction === undefined ? {} : { recordUiAction: props.recordUiAction }}
      t={props.t}
    />
}

function mergeCandidateEntry(list: readonly CandidateItem[], updated: CandidateItem): CandidateItem[] {
  const filtered = list.filter(item => item.productId !== updated.productId)
  return [updated, ...filtered].sort((left, right) => right.addedAt - left.addedAt)
}

function ReportBody(
  props: { coordinates: ReportAccessRequest; navigation: SidebarRightTabNavigation } & ReportPanelActions & Copy,
) {
  const { coordinates, navigation, api, t } = props
  const { sessionId, reportId } = coordinates
  const [meta, setMeta] = useState<ReportMetaReply>()
  const [error, setError] = useState(false)
  const [retry, setRetry] = useState(0)
  const [view, setView] = useState<ReportPanelView>(() => navigatedView(navigation.params) ?? 'events')
  const [seenRevision, setSeenRevision] = useState(navigation.revision)
  const [runId, setRunId] = useState('')
  const [scopeKey, setScopeKey] = useState('')
  const [eventType, setEventType] = useState('')
  const [searchInput, setSearchInput] = useState('')
  const [search, setSearch] = useState('')
  const [sort, setSort] = useState<Sort>('delta')
  const [layout, setLayout] = useState<Layout>(storedLayout)
  // The search field stays collapsed behind its icon until the reader opens it or has typed a query.
  const [searchOpen, setSearchOpen] = useState(false)
  const [catalogOpen, setCatalogOpen] = useState(false)
  const [toast, setToast] = useState<{ seq: number; text: string; tone?: 'success' } | null>(null)
  // The row image the reader enlarged, or `null` while no preview is open.
  const [preview, setPreview] = useState<{ src: string; alt: string } | null>(null)
  const [candidates, setCandidates] = useState<CandidateItem[]>([])
  const [preferences, setPreferences] = useState<PreferenceSummary>(EMPTY_PREFERENCES)
  const [feedbackReminderDays, setFeedbackReminderDays] = useState(3)
  const [busyProductId, setBusyProductId] = useState<string | null>(null)
  const [candidateRefresh, setCandidateRefresh] = useState(0)
  const mutationSeq = useRef(0)
  const toastSeq = useRef(0)
  const catalogRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (seenRevision === navigation.revision) return
    setSeenRevision(navigation.revision)
    const nextView = navigatedView(navigation.params)
    if (nextView !== undefined) {
      setView(nextView)
      setRunId('')
      setCatalogOpen(false)
    }
  }, [navigation.revision, navigation.params, seenRevision])

  useEffect(() => {
    if (!catalogOpen) return
    const close = (event: PointerEvent): void => {
      const target = event.target
      if (target instanceof Node && catalogRef.current?.contains(target) === true) return
      setCatalogOpen(false)
    }
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') setCatalogOpen(false)
    }
    document.addEventListener('pointerdown', close)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('pointerdown', close)
      document.removeEventListener('keydown', onKey)
    }
  }, [catalogOpen])

  useEffect(() => {
    const controller = new AbortController()
    setError(false)
    void api.meta({ sessionId, reportId }, controller.signal).then((value) => {
      if (!controller.signal.aborted) setMeta(value)
    }).catch(() => {
      if (!controller.signal.aborted) setError(true)
    })
    return () => { controller.abort() }
  }, [api, sessionId, reportId, retry])

  const candidateApi = meta?.candidatesEnabled === true
    && api.candidatesList !== undefined
    && api.candidatesPut !== undefined
    && api.candidatesOutcome !== undefined
    && api.candidatesRemove !== undefined
    && api.candidatesPreferences !== undefined
    ? {
      list: api.candidatesList,
      put: api.candidatesPut,
      outcome: api.candidatesOutcome,
      remove: api.candidatesRemove,
      preferences: api.candidatesPreferences,
    }
    : undefined
  const canMutateCandidates = candidateApi !== undefined

  useEffect(() => {
    // The Agent can write candidates from the conversation, so the list is read again when the reader returns.
    const refresh = (): void => { setCandidateRefresh(value => value + 1) }
    window.addEventListener('focus', refresh)
    return () => { window.removeEventListener('focus', refresh) }
  }, [])

  useEffect(() => {
    if (candidateApi === undefined) return
    const controller = new AbortController()
    const startedAt = mutationSeq.current
    void candidateApi.list({ sessionId, reportId }, controller.signal).then((reply) => {
      // A write that started after this read already holds newer state than the reply.
      if (!controller.signal.aborted && mutationSeq.current === startedAt) {
        setCandidates(reply.candidates)
        setPreferences(reply.preferences)
        setFeedbackReminderDays(reply.feedbackReminderDays)
      }
    }).catch((_error: unknown) => {
      /* Candidate list failure leaves existing items untouched without blocking report reading. */
    })
    return () => { controller.abort() }
  }, [canMutateCandidates, api.candidatesList, sessionId, reportId, candidateRefresh])

  useEffect(() => {
    const timer = setTimeout(() => { setSearch(searchInput.trim()) }, 300)
    return () => { clearTimeout(timer) }
  }, [searchInput])

  if (meta === undefined) return <div className={css.message} role="status">{t(error ? 'failed' : 'loading')}
    {error && <button onClick={() => { setRetry(value => value + 1) }}>{t('retry')}</button>}</div>

  const time = beijingTimestamp(meta.executedAt)
  const board = (key: string): string => boardLabel(key, meta.scopePrefixes)
  const filters = { runId, scopeKey, eventType, search, sort }
  const showToast = (text: string, tone?: 'success'): void => {
    setToast({ seq: ++toastSeq.current, text, ...tone === undefined ? {} : { tone } })
  }

  const insertPrompt = (question: string, formatKey: 'format.list' | 'format.product'): void => {
    const text = t('prompt', {
      reportId,
      date: meta.date,
      time: time.slice(11),
      question,
      format: t(formatKey, { rules: t('format.rules') }),
    })
    try {
      if (props.prefill(sessionId, text) === 'occupied') showToast(t('draftOccupied'))
    } catch (_error) {
      showToast(t('prefillFailed'))
    }
  }

  const askReport = (): void => {
    logUiAction(props.recordUiAction, 'luopan-report', 'ask-report', uiActionTarget(reportId))
    insertPrompt(t('reportQuestion'), 'format.list')
  }

  const askProduct = (target: ProductQuestionTarget): void => {
    logUiAction(props.recordUiAction, 'luopan-report', 'ask-product', uiActionTarget(target.productId))
    insertPrompt(t('productQuestion', {
      title: target.title,
      productId: target.productId,
      scopeKey: board(target.scopeKey),
      rank: target.rank === undefined ? '—' : `#${String(target.rank)}`,
      price: target.price,
    }), 'format.product')
  }

  const askOptimize = (item: CandidateItem): void => {
    logUiAction(props.recordUiAction, 'luopan-report', 'ask-optimize', uiActionTarget(item.productId))
    const liveStatusCopy = liveBoardPresentation(item, t).copy
    const outcomeTag = outcomeCopy(item.outcome, t)
    insertPrompt(t('optimizeQuestion', {
      title: item.title || item.productId,
      productId: item.productId,
      price: item.price === '' ? '—' : compactPrice(item.price),
      liveSummary: liveStatusCopy,
      outcomeLabel: outcomeTag,
    }), 'format.product')
  }

  const putCandidateRecord = async (input: LuopanCandidateInput): Promise<
    { ok: true; mutedShops: readonly string[] } | { ok: false }
  > => {
    /* v8 ignore next -- UI controls calling this are only rendered when candidateApi is defined */
    if (candidateApi === undefined) return { ok: false }
    mutationSeq.current += 1
    setBusyProductId(input.productId)
    try {
      const reply = await candidateApi.put({ sessionId, reportId, candidate: input })
      setCandidates(prev => mergeCandidateEntry(prev, reply.candidate))
      setPreferences(reply.preferences)
      return { ok: true, mutedShops: reply.preferences.mutedShops }
    } catch (_error) {
      showToast(t('toast.actionFailed'))
      return { ok: false }
    } finally {
      setBusyProductId(null)
    }
  }

  const handlePickRecommendation = async (item: RecommendedItem): Promise<boolean> => {
    logUiAction(props.recordUiAction, 'luopan-report', 'pick', uiActionTarget(item.productId))
    const res = await putCandidateRecord(candidateInputFromRecommendation(item, { status: 'picked' }))
    if (res.ok) showToast(t('toast.picked'), 'success')
    return res.ok
  }

  const handleDismissRecommendation = async (
    item: RecommendedItem,
    reason: LuopanDismissReason,
  ): Promise<{ ok: true; mutedShops: readonly string[] } | { ok: false }> => {
    logUiAction(props.recordUiAction, 'luopan-report', `skip:${reason}`, uiActionTarget(item.productId))
    const res = await putCandidateRecord(
      candidateInputFromRecommendation(item, { status: 'dismissed', dismissReason: reason }),
    )
    if (res.ok) {
      const category = item.leafCategory || item.category
      if (reason === 'shop_unfollowable' && item.shop !== '') {
        showToast(t('toast.skippedShopMuted', { shop: item.shop }))
      } else if (reason === 'category_mismatch' && category !== '') {
        showToast(t('toast.skippedCategoryDown', { category }))
      } else {
        showToast(t('toast.skipped'))
      }
    }
    return res
  }

  const handleSetOutcome = (productId: string, outcome: LuopanTestOutcome): void => {
    /* v8 ignore next -- UI controls calling this are only rendered when candidateApi is defined */
    if (candidateApi === undefined) return
    logUiAction(props.recordUiAction, 'luopan-report', `outcome:${outcome}`, uiActionTarget(productId))
    mutationSeq.current += 1
    setBusyProductId(productId)
    void candidateApi.outcome({ sessionId, reportId, productId, outcome }).then((reply) => {
      setCandidates(prev => mergeCandidateEntry(prev, reply.candidate))
      setPreferences(reply.preferences)
      showToast(t('toast.outcomeSaved'), 'success')
    }).catch(() => {
      showToast(t('toast.actionFailed'))
    }).finally(() => {
      setBusyProductId(null)
    })
  }

  const handleRemoveCandidate = (productId: string): void => {
    /* v8 ignore next -- UI controls calling this are only rendered when candidateApi is defined */
    if (candidateApi === undefined) return
    logUiAction(props.recordUiAction, 'luopan-report', 'remove-candidate', uiActionTarget(productId))
    mutationSeq.current += 1
    setBusyProductId(productId)
    void candidateApi.remove({ sessionId, reportId, productId }).then((reply) => {
      setCandidates(prev => prev.filter(item => item.productId !== productId))
      setPreferences(reply.preferences)
      showToast(t('toast.removed'))
    }).catch(() => {
      showToast(t('toast.actionFailed'))
    }).finally(() => {
      setBusyProductId(null)
    })
  }

  const handleRestoreDismissed = (item: CandidateItem): void => {
    logUiAction(props.recordUiAction, 'luopan-report', 'restore-pick', uiActionTarget(item.productId))
    void putCandidateRecord({
      productId: item.productId,
      scopeKey: item.scopeKey,
      title: item.title,
      shop: item.shop,
      category: item.category,
      url: item.url,
      image: item.image,
      ...item.rank === undefined ? {} : { rank: item.rank },
      ...item.runId === undefined ? {} : { runId: item.runId },
      payAmount: item.payAmount,
      price: item.price,
      ...item.signal === undefined ? {} : { signal: item.signal },
      ...item.cautions === undefined ? {} : { cautions: item.cautions },
      status: 'picked',
    }).then((res) => {
      if (res.ok) showToast(t('toast.picked'), 'success')
    })
  }

  const handleToggleRowCandidate = (row: ReportRow): void => {
    if (pickedIds.has(row.productId)) {
      // A recorded outcome feeds lane learning; the quick toggle must not silently erase it.
      const record = candidates.find(item => item.productId === row.productId && item.status === 'picked')
      if (record !== undefined && record.outcome !== 'pending') {
        showToast(t('toast.outcomeLocked'))
        return
      }
      handleRemoveCandidate(row.productId)
      return
    }
    logUiAction(props.recordUiAction, 'luopan-report', 'pick-row', uiActionTarget(row.productId))
    // Event rows carry the round they were frozen in; board rows belong to the selected round.
    const effectiveRunId = 'runId' in row && row.runId !== undefined && row.runId !== ''
      ? row.runId
      : runId !== '' ? runId : meta.runIds.at(-1)
    void putCandidateRecord(candidateInputFromRow(row, effectiveRunId)).then((res) => {
      if (res.ok) showToast(t('toast.picked'), 'success')
    })
  }

  const updatePreferences = async (patch: {
    unmuteShop?: string
    restoreCategory?: string
    reset?: boolean
  }): Promise<boolean> => {
    /* v8 ignore next -- UI controls calling this are only rendered when candidateApi is defined */
    if (candidateApi === undefined) return false
    try {
      const reply = await candidateApi.preferences({ sessionId, reportId, ...patch })
      setPreferences(reply.preferences)
      if (patch.reset === true) showToast(t('rec.prefsResetDone'), 'success')
      return true
    } catch (_error) {
      showToast(t('toast.actionFailed'))
      return false
    }
  }

  const chooseScope = (scope: string): void => {
    setScopeKey(scope)
    setCatalogOpen(false)
  }
  const switchView = (next: ReportPanelView): void => {
    setView(next)
    setRunId('')
    setCatalogOpen(false)
  }
  const switchLayout = (next: Layout): void => {
    setLayout(next)
    storeLayout(next)
  }

  const pickedIds = new Set(candidates.filter(item => item.status === 'picked').map(item => item.productId))
  const pickedCount = pickedIds.size
  const pendingFollowUpCount = candidates.filter(
    item => item.status === 'picked' && item.outcome === 'pending',
  ).length
  const dueFollowUpCount = candidates.filter(
    item => item.status === 'picked' && item.outcome === 'pending' && item.followUpDue === true,
  ).length

  const isPagedView = view === 'events' || view === 'board'
  const latest = meta.runIds.at(-1)
  const roundOptions = view === 'events'
    ? meta.runIds.length > 1
      ? [['', t('allRounds')], ...meta.runIds.map(id => [id, roundLabel(id)])]
      : meta.runIds.map(id => ['', roundLabel(id)])
    : [['', t('latestRound', { round: latest === undefined ? '—' : roundLabel(latest) })],
      ...meta.runIds.filter(id => id !== latest).map(id => [id, roundLabel(id)])]
  const shownCategories = visibleCategories(meta.scopes, meta.scopeCounts, scopeKey)
  const availableViews: ReportPanelView[] = [
    ...api.recommendations === undefined ? [] : ['recommendations' as const],
    'events',
    'board',
    ...canMutateCandidates ? ['candidates' as const] : [],
  ]
  const handleZoom = (image: { src: string; alt: string }): void => {
    logUiAction(props.recordUiAction, 'luopan-report', 'zoom')
    setPreview(image)
  }

  return <section className={css.panel} onPointerEnter={() => { setCandidateRefresh(value => value + 1) }}>
    <header className={css.header}>
      <div>
        <h2 title={meta.date} aria-label={`${meta.laneLabel} · ${shortDate(meta.date)}`}>{meta.laneLabel}<span className={css.date}> · {shortDate(meta.date)}</span></h2>
      </div>
      <div className={css.headerActions}>
        {isPagedView && roundOptions.length > 1 && <label className={css.roundPill} title={t('round')}>
          <span className={css.hidden}>{t('round')}</span>
          <select value={runId} onChange={(event) => { setRunId(event.target.value) }}>
            {roundOptions.map(([value = '', label]) => <option key={value} value={value}>{label}</option>)}
          </select>
        </label>}
        <button className={css.primary} title={t('ask')} onClick={askReport}><AskIcon />{t('ask')}</button>
      </div>
    </header>

    <div className={css.toolbar}>
      <div className={css.seg} role="group" aria-label={t('title')}>
        {availableViews.map((value) => {
          const text = value === 'candidates' && pickedCount > 0
            ? t('candidatesCount', { count: pickedCount })
            : t(value)
          return (
            <button key={value} aria-pressed={view === value} onClick={() => { switchView(value) }}>
              {text}
            </button>
          )
        })}
      </div>
      {isPagedView && meta.scopes.length > 1 && <div className={css.boards} role="group" aria-label={t('categories')}>
        <button type="button" aria-pressed={scopeKey === ''} onClick={() => { chooseScope('') }}>{t('allBoards')}</button>
        {shownCategories.map(scope => <button type="button" key={scope} aria-pressed={scopeKey === scope} title={board(scope)}
          onClick={() => { chooseScope(scope) }}>
          <span className={css.boardName}>{board(scope)}</span>
        </button>)}
        <div className={css.catalogAnchor} ref={catalogRef}>
          <button type="button" aria-expanded={catalogOpen} aria-haspopup="listbox"
            onClick={() => { setCatalogOpen(open => !open) }}>{t('allCategories')}</button>
          {catalogOpen && <MenuSurface className={css.catalog} role="listbox" aria-label={t('allCategories')}>
            <button type="button" className={css.catalogOption} role="option" aria-selected={scopeKey === ''} onClick={() => { chooseScope('') }}>{t('allBoards')}</button>
            {meta.scopes.map(scope => <button type="button" className={css.catalogOption} role="option" key={scope} aria-selected={scopeKey === scope}
              onClick={() => { chooseScope(scope) }}>{board(scope)}</button>)}
          </MenuSurface>}
        </div>
      </div>}
      {view === 'events' && (isEventType(eventType)
        ? <button className={css.activeChip} aria-label={t('removeFilter', { name: t(`event.${eventType}`) })}
          onClick={() => { setEventType('') }}>{t(`event.${eventType}`)}<span aria-hidden="true">×</span></button>
        : <label className={css.ghostChip}>
          <FilterIcon />
          <span className={css.hidden}>{t('eventType')}</span>
          <select value="" onChange={(event) => { setEventType(event.target.value) }}>
            <option value="">{t('filter')}</option>
            {meta.eventTypes.filter(isEventType).map(type => <option key={type} value={type}>{t(`event.${type}`)}</option>)}
          </select>
        </label>)}
      {isPagedView && <div className={css.toolEnd}>
        {searchOpen || searchInput !== ''
          ? <label className={css.search}>
            <SearchIcon />
            <span className={css.hidden}>{t('search')}</span>
            <input type="search" value={searchInput} maxLength={100} placeholder={t('search')} autoFocus
              onChange={(event) => { setSearchInput(event.target.value) }}
              onBlur={() => { setSearchOpen(false) }}
              onKeyDown={(event) => { if (event.key === 'Escape') { setSearchInput(''); setSearchOpen(false) } }} />
          </label>
          : <button className={css.iconButton} title={t('search')} aria-label={t('search')}
            onClick={() => { setSearchOpen(true) }}><SearchIcon /></button>}
        {view === 'events' && <div className={css.seg} role="group" aria-label={t('sort')}>
          {(['delta', 'rank'] as const).map(value => (
            <button key={value} aria-pressed={sort === value} onClick={() => { setSort(value) }}>{t(value)}</button>
          ))}
        </div>}
        <div className={cx(css.seg, css.iconSeg)} role="group" aria-label={t('layout')}>
          <button aria-pressed={layout === 'list'} title={t('layout.list')} aria-label={t('layout.list')} onClick={() => { switchLayout('list') }}><ListIcon /></button>
          <button aria-pressed={layout === 'grid'} title={t('layout.grid')} aria-label={t('layout.grid')} onClick={() => { switchLayout('grid') }}><GridIcon /></button>
        </div>
      </div>}
    </div>

    {view === 'recommendations' && (
      <RecommendationsView
        coordinates={coordinates}
        scopePrefixes={meta.scopePrefixes}
        api={api}
        canMutateCandidates={canMutateCandidates}
        pickedIds={pickedIds}
        pendingFollowUpCount={pendingFollowUpCount}
        dueFollowUpCount={dueFollowUpCount}
        feedbackReminderDays={feedbackReminderDays}
        preferences={preferences}
        busyProductId={busyProductId}
        onPickRecommendation={handlePickRecommendation}
        onDismissRecommendation={handleDismissRecommendation}
        onUnmuteShop={shop => updatePreferences({ unmuteShop: shop })}
        onRestoreCategory={category => updatePreferences({ restoreCategory: category })}
        onResetPreferences={() => updatePreferences({ reset: true })}
        onOpenCandidates={() => { switchView('candidates') }}
        onAskProduct={askProduct}
        onZoom={handleZoom}
        t={t}
      />
    )}

    {view === 'candidates' && (
      <CandidatesView
        scopePrefixes={meta.scopePrefixes}
        candidates={candidates}
        feedbackReminderDays={feedbackReminderDays}
        busyProductId={busyProductId}
        onSetOutcome={handleSetOutcome}
        onRemoveCandidate={handleRemoveCandidate}
        onRestoreDismissedToPick={handleRestoreDismissed}
        onAskProduct={askProduct}
        onAskOptimize={askOptimize}
        onZoom={handleZoom}
        t={t}
      />
    )}

    {isPagedView && (
      <ReportRows
        key={JSON.stringify([view, filters])}
        coordinates={coordinates}
        api={api}
        view={view}
        filters={filters}
        layout={layout}
        canMutateCandidates={canMutateCandidates}
        pickedIds={pickedIds}
        busyProductId={busyProductId}
        onToggleCandidate={handleToggleRowCandidate}
        onAskProduct={askProduct}
        onZoom={handleZoom}
        t={t}
      />
    )}

    {preview !== null && <ImageLightbox src={preview.src} alt={preview.alt}
      labels={{ dialog: t('lightbox.dialog'), close: t('lightbox.close') }}
      onClose={() => { setPreview(null) }} />}

    {toast !== null && <Toast key={toast.seq} text={toast.text}
      {...toast.tone === undefined ? {} : { tone: toast.tone }} onDone={() => { setToast(null) }} />}
  </section>
}

interface Filters {
  runId: string
  scopeKey: string
  eventType: string
  search: string
  sort: Sort
}

interface ReportRowsProps {
  coordinates: ReportAccessRequest
  api: ReportApi
  view: PagedView
  filters: Filters
  layout: Layout
  canMutateCandidates: boolean
  pickedIds: ReadonlySet<string>
  busyProductId: string | null
  onToggleCandidate: (row: ReportRow) => void
  onAskProduct: (target: ProductQuestionTarget) => void
  onZoom: (preview: { src: string; alt: string }) => void
}

/** Rows load page after page as the reader scrolls; a filter change remounts this list, a layout change keeps its rows. */
function ReportRows(props: ReportRowsProps & Copy) {
  const { coordinates, api, view, filters, layout, t } = props
  const { sessionId, reportId } = coordinates
  const [rows, setRows] = useState<ReportRow[]>([])
  const [total, setTotal] = useState<number>()
  const [next, setNext] = useState<string | null>('0')
  const [loading, setLoading] = useState(false)
  const [failed, setFailed] = useState(false)
  const scroller = useRef<HTMLDivElement>(null)
  const controller = useRef<AbortController | null>(null)
  useEffect(() => () => { controller.current?.abort() }, [])
  const load = (cursor: string): void => {
    controller.current?.abort()
    const own = new AbortController()
    controller.current = own
    setLoading(true); setFailed(false)
    const body = {
      sessionId, reportId, cursor, limit: PAGE_SIZE, sort: filters.sort,
      ...filters.runId === '' ? {} : { runId: filters.runId },
      ...filters.search === '' ? {} : { search: filters.search },
      ...filters.scopeKey === '' ? {} : { scopeKey: filters.scopeKey },
      ...view === 'events' && filters.eventType !== '' ? { eventType: filters.eventType } : {},
    }
    void api[view](body, own.signal).then((value) => {
      if (own.signal.aborted) return
      setRows(values => [...values, ...value.rows])
      setTotal(value.total)
      setNext(value.nextCursor)
    }).catch(() => {
      if (!own.signal.aborted) setFailed(true)
    }).finally(() => {
      if (!own.signal.aborted) setLoading(false)
    })
  }
  const columns = layout === 'grid' ? GRID_COLUMNS : 1
  const virtual = useVirtualizer({
    count: Math.ceil(rows.length / columns),
    getScrollElement: () => scroller.current,
    estimateSize: () => layout === 'grid' ? 300 : 132,
    overscan: 4,
    // A viewport before the first measurement, so the opening page paints rows instead of nothing.
    initialRect: { width: 0, height: 600 },
  })
  // Sizes measured in one layout do not apply to the other.
  useEffect(() => { virtual.measure() }, [virtual, layout])
  const items = virtual.getVirtualItems()
  const lastIndex = ((items.at(-1)?.index ?? -1) + 1) * columns - 1
  useEffect(() => {
    if (loading || failed || next === null) return
    if (total === undefined || lastIndex >= rows.length - LOAD_AHEAD) load(next)
  })
  const initial = total === undefined
  // Board rows are already ordered by rank, so they lead with the rank.
  const emphasis: Sort = view === 'board' ? 'rank' : filters.sort
  return <>
    <div ref={scroller} className={css.rows} aria-label={t(view)} tabIndex={0}>
      {total === 0 && <p className={css.empty}>{t('empty')}</p>}
      {initial && !failed && [0, 1, 2, 3].map(index => <div key={index} className={css.skeleton} aria-hidden="true"><i /><span><i /><i /></span><i /></div>)}
      <div style={{ height: virtual.getTotalSize(), position: 'relative' }}>
        {items.map((item) => {
          const line = rows.slice(item.index * columns, (item.index + 1) * columns)
          const style = { transform: `translateY(${item.start}px)` }
          return layout === 'grid'
            ? <div key={item.key} data-index={item.index} ref={virtual.measureElement} className={css.gridLine} style={style}>
              {line.map(row => <Tile key={row.productId} row={row} emphasis={emphasis} {...props} />)}
            </div>
            : line.map(row => <Row key={item.key} row={row} index={item.index} style={style} measure={virtual.measureElement}
              emphasis={emphasis} {...props} />)
        })}
      </div>
    </div>
    <div className={css.status} role="status">
      {total === undefined
        ? failed ? t('failed') : t('loading')
        : total > 0 && <>
          {loading && <span className={css.spin} aria-hidden="true" />}
          <span>{t('loaded', { loaded: rows.length, total })}</span>
          {failed && <span>{t('loadMoreFailed')}</span>}
        </>}
      {failed && next !== null && <button onClick={() => { load(next) }}>{t('retry')}</button>}
    </div>
  </>
}

/** Rank and movement texts of one row; which of them leads follows the sort. */
function movementOf(row: ReportRow, t: Copy['t']) {
  const current = 'rank' in row ? row.rank : row.rankCurrent
  const rank = current === undefined ? '—' : `#${String(current)}`
  const delta = row.rankDelta ?? 0
  const isNew = ('eventType' in row ? row.eventType === 'NEW_ENTRY' : row.change === 'new') || row.rankPrevious === undefined
  const move = isNew ? { text: t('newEntry'), tone: css.fresh }
    : delta > 0 ? { text: `↑${String(delta)}`, tone: css.up }
      : delta < 0 ? { text: `↓${String(Math.abs(delta))}`, tone: css.down }
        : { text: t('unchanged'), tone: css.flat }
  const path = isNew || current === undefined ? rank : `#${String(row.rankPrevious)} → ${rank}`
  return { rank, move, path }
}

/** Image, title, and price shown on every product; shop and payment stay in the detail. */
function factsOf(row: ReportRow) {
  const price = 'priceRange' in row ? row.priceRange : row.price
  return {
    title: row.title || row.productId,
    url: webUrl(row.url),
    image: webUrl(row.image),
    price: price === '' ? '—' : compactPrice(price),
  }
}

/** Shop, payment band, and the board's extra counts, folded behind one control. */
function ProductDetails(props: { row: ReportRow; t: Copy['t'] }) {
  const { row, t } = props
  const [open, setOpen] = useState(false)
  const category = row.leafCategory || row.category
  const extras: Array<[ReportKey, string]> = 'priceRange' in row
    ? [['detail.clicks', row.clicks], ['detail.orders', row.cardOrderCount]]
    : []
  return <div className={css.detail}>
    <button type="button" aria-expanded={open} onClick={() => { setOpen(value => !value) }}>{t('details')}</button>
    {open && <dl>
      <div><dt>{t('detail.shop')}</dt><dd>{row.shop === '' ? '—' : row.shop}</dd></div>
      <div><dt>{t('detail.pay')}</dt><dd>{row.payAmount === '' ? '—' : compactBand(row.payAmount)}</dd></div>
      {category !== '' && <div><dt>{t('detail.category')}</dt><dd>{category}</dd></div>}
      {extras.map(([key, value]) => value === '' ? null : <div key={key}><dt>{t(key)}</dt><dd>{value}</dd></div>)}
    </dl>}
  </div>
}

type ItemProps = ReportRowsProps & Copy & { row: ReportRow; emphasis: Sort }

function RowCandidateActions(props: {
  row: ReportRow
  title: string
  price: string
  canMutateCandidates: boolean
  pickedIds: ReadonlySet<string>
  busyProductId: string | null
  onToggleCandidate: (row: ReportRow) => void
  onAskProduct: (target: ProductQuestionTarget) => void
  t: Copy['t']
}) {
  if (!props.canMutateCandidates) return null
  const isPicked = props.pickedIds.has(props.row.productId)
  const isBusy = props.busyProductId === props.row.productId
  const rank = 'rank' in props.row ? props.row.rank : props.row.rankCurrent
  return <div className={css.rowQuickActions}>
    <button type="button" aria-pressed={isPicked} disabled={isBusy}
      className={isPicked ? css.pickedMiniBtn : css.pickMiniBtn}
      onClick={() => { props.onToggleCandidate(props.row) }}>
      {props.t(isPicked ? 'rec.picked' : 'rec.pick')}
    </button>
    <button type="button" className={css.ghostMiniBtn}
      onClick={() => {
        props.onAskProduct({
          productId: props.row.productId,
          title: props.title,
          scopeKey: props.row.scopeKey,
          ...rank === undefined ? {} : { rank },
          price: props.price,
        })
      }}>
      {props.t('askProduct')}
    </button>
  </div>
}

function Row(props: ItemProps & { index: number; style: { transform: string }; measure: (element: Element | null) => void }) {
  const { row, t } = props
  const { title, url, image, price } = factsOf(row)
  const { rank, move, path } = movementOf(row, t)
  return <article data-index={props.index} ref={props.measure} className={css.row} style={props.style}>
    {image === undefined ? <span className={css.noImage} aria-hidden="true" /> : <button type="button" className={css.thumb}
      title={t('image.open')} aria-label={t('image.openNamed', { title })}
      onClick={() => { props.onZoom({ src: image, alt: t('image.alt', { title }) }) }}>
      <img src={image} alt="" loading="lazy" draggable={false} referrerPolicy="no-referrer" />
    </button>}
    <div className={css.details}>
      <div className={css.title} title={title}>
        {url === undefined ? <strong>{title}</strong> : <a href={url} target="_blank" rel="noopener noreferrer">{title}</a>}
      </div>
      <div className={css.metrics}>
        <strong className={css.price} title={t('metric.price')}>{price}</strong>
      </div>
      <div className={css.rowSubControls}>
        <ProductDetails row={row} t={t} />
        <RowCandidateActions
          row={row}
          title={title}
          price={price}
          canMutateCandidates={props.canMutateCandidates}
          pickedIds={props.pickedIds}
          busyProductId={props.busyProductId}
          onToggleCandidate={props.onToggleCandidate}
          onAskProduct={props.onAskProduct}
          t={t}
        />
      </div>
    </div>
    <div className={css.side}>
      {props.emphasis === 'delta'
        ? <><strong className={cx(css.lead, move.tone)}>{move.text}</strong><small className={css.follow}>{path}</small></>
        : <><strong className={css.lead}>{rank}</strong><small className={cx(css.follow, move.tone)}>{move.text}</small></>}
    </div>
  </article>
}

function Tile(props: ItemProps) {
  const { row, t } = props
  const { title, url, image, price } = factsOf(row)
  const { rank, move } = movementOf(row, t)
  const [lead, follow] = props.emphasis === 'delta'
    ? [<b key="lead" className={move.tone}>{move.text}</b>, <span key="follow">{rank}</span>]
    : [<b key="lead">{rank}</b>, <span key="follow" className={move.tone}>{move.text}</span>]
  return <article className={css.tile}>
    <div className={css.media}>
      {image === undefined ? <span className={css.noImage} aria-hidden="true" /> : <button type="button" className={css.cover}
        title={t('image.open')} aria-label={t('image.openNamed', { title })}
        onClick={() => { props.onZoom({ src: image, alt: t('image.alt', { title }) }) }}>
        <img src={image} alt="" loading="lazy" draggable={false} referrerPolicy="no-referrer" />
      </button>}
      <span className={css.tileBadge}>{lead}{follow}</span>
    </div>
    <div className={css.title} title={title}>
      {url === undefined ? <strong>{title}</strong> : <a href={url} target="_blank" rel="noopener noreferrer">{title}</a>}
    </div>
    <div className={css.tileMeta}>
      <strong className={css.price} title={t('metric.price')}>{price}</strong>
    </div>
    <ProductDetails row={row} t={t} />
    <RowCandidateActions
      row={row}
      title={title}
      price={price}
      canMutateCandidates={props.canMutateCandidates}
      pickedIds={props.pickedIds}
      busyProductId={props.busyProductId}
      onToggleCandidate={props.onToggleCandidate}
      onAskProduct={props.onAskProduct}
      t={t}
    />
  </article>
}

function SearchIcon() {
  return <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true"><circle cx="7" cy="7" r="4.5" /><path d="m10.5 10.5 3 3" strokeLinecap="round" /></svg>
}

function AskIcon() {
  return <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true"><path d="M3 3.5h10v7H7l-3 2.5v-2.5H3z" strokeLinejoin="round" /></svg>
}

function FilterIcon() {
  return <svg width="11" height="11" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true"><path d="M2.5 3.5h11l-4.25 5v4l-2.5 1v-5z" strokeLinejoin="round" /></svg>
}

function ListIcon() {
  return <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true"><path d="M3 4.5h10M3 8h10M3 11.5h10" strokeLinecap="round" /></svg>
}

function GridIcon() {
  return <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true"><rect x="2.5" y="2.5" width="4.5" height="4.5" rx="1" /><rect x="9" y="2.5" width="4.5" height="4.5" rx="1" /><rect x="2.5" y="9" width="4.5" height="4.5" rx="1" /><rect x="9" y="9" width="4.5" height="4.5" rx="1" /></svg>
}
