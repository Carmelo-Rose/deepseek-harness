/**
 * Model actions offered from a terminal turn failure.
 * Rate-limit, upstream server, and credential failures recommend another model
 * that has not failed in this Session. A model change in this Session, including
 * a manual change, also offers the previous route, as do a failed switch and
 * an unavailable model. Recovery actions stay on the latest failure only.
 */

import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-api-remotes/client'
import type { SessionEventLikeEntry } from '@deepseek-ai/dsh-api-session-controller/client'
import type { PromptContentPart } from '@deepseek-ai/dsh-api-session-controller/types'
import type { SessionId } from '@deepseek-ai/dsh-session/types'

/** One selectable catalog model. */
export interface RecoveryModel {
  readonly provider: string
  readonly model: string
  readonly name: string
}

/** Route remembered from the model-selection projection. */
export interface RecoveryRoute {
  readonly provider: string
  readonly model: string
  readonly reasoningEffort?: string
}

/** Who may see model-changing actions. A member continues the current turn. */
export type RecoveryAudience = 'admin' | 'member'

/** Button a turn-failure row can run. */
export interface TurnErrorAction {
  readonly kind: 'switch' | 'restore' | 'retry'
  readonly name: string
  readonly run: () => Promise<void>
}

/** Catalog group used to choose another model. */
export interface RecoveryGroup {
  readonly id: string
  readonly models: readonly { readonly id: string; readonly name: string }[]
}

/** Previous route captured while this Session's selection changes. */
export interface RememberedRoute {
  current?: RecoveryRoute
  previous?: RecoveryRoute
  lastUsed?: RecoveryRoute
  watched?: boolean
  /** The chat opened before any selection was projected. */
  openedWithoutSelection?: boolean
  /** Catalog default read while the chat still had no selection. */
  unrecordedDefault?: RecoveryRoute
  /** The first projected selection may have replaced that unrecorded default. */
  captureDefaultAsPrevious?: boolean
  /** In-flight catalog read started when the chat opened without a selection. */
  openingDefault?: Promise<RecoveryRoute | undefined>
  /** Models that already failed in this Session. */
  unusableModels?: RecoveryRoute[]
  /** Providers whose credential failed in this Session. */
  unusableProviders?: string[]
}

/** One recorded model choice used to recover the route before the current selection. */
export interface SelectionLogEvent {
  readonly type: 'model/selection' | 'request/header'
  readonly route: RecoveryRoute
}

/** Latest loaded turn, read from the chat timeline. An absent source leaves recovery enabled. */
export interface LatestTurnSource {
  readonly getSnapshot: () => number | undefined
  readonly subscribe: (listener: () => void) => () => void
}

const RECOVERABLE_FAILURES: ReadonlySet<string> = new Set([
  'RATE_LIMIT', 'SERVER', 'AUTH', 'MODEL_UNAVAILABLE', 'MODEL_SWITCH_COMPACTION_FAILED',
])

/**
 * Classify a failure that can change the model from the turn-error row.
 * @param code - recorded failure code, when the turn ended with one.
 * @returns whether the row may offer a switch, a restore, or neither.
 */
export function recoveryKind(code: string | undefined): 'switch' | 'restore' | null {
  if (code === 'RATE_LIMIT' || code === 'SERVER' || code === 'AUTH') return 'switch'
  if (code === 'MODEL_SWITCH_COMPACTION_FAILED' || code === 'MODEL_UNAVAILABLE') return 'restore'
  return null
}

/**
 * Pick another listed model, preferring one outside the shared free pool.
 * The route that just failed, models that already failed in this Session, and
 * providers whose credential failed are omitted. No remaining model means no button.
 * @param groups - catalog groups in provider order before this ranking.
 * @param current - route that just failed, when known.
 * @param blocked - models and providers already known to be unusable.
 * @returns the recommended model, or null when no other usable model is listed.
 */
export function recommendSwitch(
  groups: readonly RecoveryGroup[],
  current: { readonly provider: string; readonly model: string } | undefined,
  blocked: Pick<RememberedRoute, 'unusableModels' | 'unusableProviders'> = {},
): RecoveryModel | null {
  const ordered = [...groups].sort((left, right) => providerRank(left.id) - providerRank(right.id))
  const models = ordered.flatMap(group => group.models.map(model => ({
    provider: group.id,
    model: model.id,
    name: model.name,
  })))
  const others = models.filter(model => !blockedRoute(model, current, blocked))
  return others.find(model => !model.model.endsWith(':free')) ?? others[0] ?? null
}

/**
 * Choose the route a failed switch should return to.
 * The route captured before the latest change wins. Otherwise the last request
 * route is used when it still differs from the current selection, which is the
 * compaction-failure case.
 * @param remembered - routes observed for this Session.
 * @param current - selection the next step would use.
 * @returns the route to select, or null when it is already current.
 */
export function restoreTarget(
  remembered: RememberedRoute | undefined,
  current: { readonly provider: string; readonly model: string } | undefined,
): RecoveryRoute | null {
  const candidate = remembered?.previous
    ?? (remembered?.lastUsed !== undefined && current !== undefined && !sameRoute(remembered.lastUsed, current)
      ? remembered.lastUsed
      : undefined)
  if (candidate === undefined) return null
  if (current !== undefined && sameRoute(candidate, current)) return null
  return candidate
}

/**
 * Whether this failure row may run recovery.
 * Only the latest loaded turn stays actionable. An unknown latest turn stays off
 * so an older row cannot send before the timeline is read.
 * @param turn - turn that owns this failure row.
 * @param latestTurn - last turn in the loaded chat timeline, when known.
 * @returns true when this row is that latest turn.
 */
export function failureRecoveryEnabled(turn: number, latestTurn: number | undefined): boolean {
  return latestTurn === turn
}

/**
 * Record one projected selection.
 * A chat that opens with no selection keeps the catalog default as the route
 * a later manual change can restore. A chat that already has a selection only
 * records changes from that point.
 * @param entry - routes remembered for this Session.
 * @param next - projected selection, absent before the first choice.
 */
export function observeSelection(entry: RememberedRoute, next: RecoveryRoute | undefined): void {
  if (next === undefined && entry.current === undefined) {
    entry.openedWithoutSelection = true
    return
  }
  if (entry.current !== undefined && next !== undefined && !sameRoute(entry.current, next)) {
    entry.previous = entry.current
  } else if (
    entry.current === undefined
    && entry.openedWithoutSelection === true
    && entry.unrecordedDefault !== undefined
    && next !== undefined
    && !sameRoute(entry.unrecordedDefault, next)
  ) {
    entry.previous = entry.unrecordedDefault
  } else if (
    entry.current === undefined
    && entry.openedWithoutSelection === true
    && next !== undefined
    && entry.unrecordedDefault === undefined
  ) {
    entry.captureDefaultAsPrevious = true
  }
  if (next !== undefined) {
    entry.current = next
    entry.openedWithoutSelection = false
  }
}

/**
 * Accept the catalog default read when the chat opened.
 * A default that arrives after the selection has already moved becomes the
 * previous route only when it still differs. A default that matches the
 * current selection is ignored, so restore never offers the model already in use.
 * @param entry - routes remembered for this Session.
 * @param route - catalog default captured for the opening read.
 */
export function noteUnrecordedDefault(entry: RememberedRoute, route: RecoveryRoute): void {
  if (entry.captureDefaultAsPrevious === true && entry.current !== undefined) {
    entry.captureDefaultAsPrevious = false
    if (!sameRoute(route, entry.current)) entry.previous = route
    return
  }
  if (entry.openedWithoutSelection === true && entry.current === undefined) {
    entry.unrecordedDefault = route
  }
}

/**
 * Recover the route in use before the current selection from the loaded event window.
 * A later request that repeats the current route does not replace a closer selection.
 * @param events - model selections and request headers in log order.
 * @param current - selection the next step would use.
 * @returns the previous distinct route, or null when the log has none.
 */
export function previousRouteFromLog(
  events: readonly SelectionLogEvent[],
  current: RecoveryRoute | undefined,
): RecoveryRoute | null {
  let active: RecoveryRoute | undefined
  let previous: RecoveryRoute | undefined
  for (const event of events) {
    if (active !== undefined && !sameRoute(active, event.route)) previous = active
    active = event.route
  }
  if (previous === undefined) return null
  if (current !== undefined && sameRoute(previous, current)) return null
  return previous
}

/**
 * Build the turn-error actions for one failure code.
 * A member continues the current turn. An administrator still gets a switch
 * when another usable model remains, and a restore when this Session has a
 * previous route that is still listed. `MISSING_CREDENTIAL` is not in that set,
 * so it has no model button. Restore selects the previous route and does not send.
 * @param input - catalog, remembered routes, audience, and the select or continue operations.
 * @returns the button actions, empty when this failure has no model action.
 */
export function loadTurnErrorOffers(input: {
  code: string | undefined
  groups: readonly RecoveryGroup[]
  remembered: RememberedRoute | undefined
  current: RecoveryRoute | undefined
  select: (route: RecoveryRoute) => Promise<boolean>
  retry: () => Promise<void>
  audience?: RecoveryAudience
}): readonly TurnErrorAction[] {
  if (input.audience === 'member') {
    return [{ kind: 'retry', name: '', run: input.retry }]
  }
  if (input.code === undefined || !RECOVERABLE_FAILURES.has(input.code)) return []
  const remembered = input.remembered ?? {}
  noteUnusable(remembered, input.code, input.current)
  const actions: TurnErrorAction[] = []
  const next = recommendSwitch(input.groups, input.current, remembered)
  if (next !== null) {
    actions.push({
      kind: 'switch',
      name: next.name,
      run: () => selectAndRetry(input.select, input.retry, next),
    })
  }
  const target = restoreTarget(remembered, input.current)
  if (target !== null && listed(input.groups, target)) {
    actions.push({
      kind: 'restore',
      name: modelName(input.groups, target) ?? target.model,
      run: () => input.select(target).then(() => undefined),
    })
  }
  return actions
}

/**
 * Offer a model action for one Session's latest turn failure.
 * @param ctx - Client context with the session remote and the model-selection projection.
 * @param sessionId - Session that owns the failure row.
 * @param code - recorded failure code.
 * @param remembered - per-Session routes captured across selection changes.
 * @param stops - projection subscriptions released with the Chat plugin.
 * @param member - whether this process locks general settings for a gateway member.
 * @param memberLocked - live member lock, so a catalog read starts only for an administrator.
 * @returns the button actions, empty when none apply or the catalog cannot be read.
 */
export async function offerTurnErrorRecovery(
  ctx: Context,
  sessionId: SessionId,
  code: string | undefined,
  remembered: Map<string, RememberedRoute>,
  stops: Set<() => void>,
  member: boolean,
  memberLocked: { readonly getSnapshot: () => boolean } = { getSnapshot: () => member },
): Promise<readonly TurnErrorAction[]> {
  if (member) {
    return [{
      kind: 'retry',
      name: '',
      run: () => resend(ctx, sessionId),
    }]
  }
  if (code === undefined || !RECOVERABLE_FAILURES.has(code)) return []
  watchSelection(ctx, sessionId, remembered, stops, memberLocked)
  const response = await ctx.remote.session.modelCatalog()
  if (!response.ok) return []
  const entry = remembered.get(sessionId) ?? {}
  if (!remembered.has(sessionId)) remembered.set(sessionId, entry)
  if (entry.openingDefault !== undefined) {
    const opening = await entry.openingDefault
    if (opening !== undefined) noteUnrecordedDefault(entry, opening)
  }
  if (entry.previous === undefined) {
    const binding = ctx.sessions.binding(sessionId)
    if (binding !== undefined) {
      const logged = previousRouteFromLog(
        selectionEvents(binding.eventSource.getSnapshot().entries),
        entry.current ?? entry.lastUsed,
      )
      if (logged !== null) entry.previous = logged
    }
  }
  const current = entry.current ?? entry.lastUsed
  return loadTurnErrorOffers({
    code,
    groups: response.value.groups,
    remembered: entry,
    current,
    select: async (route) => {
      const selected = await ctx.remote.session.selectModel({
        sessionId,
        provider: route.provider,
        model: route.model,
        ...(route.reasoningEffort === undefined ? {} : { reasoningEffort: route.reasoningEffort }),
      })
      return selected.ok
    },
    retry: () => resend(ctx, sessionId),
  })
}

async function resend(ctx: Context, sessionId: SessionId): Promise<void> {
  const binding = ctx.sessions.binding(sessionId)
  if (binding === undefined) return
  const content: PromptContentPart[] = []
  await binding.session.prompt(content, 'queue')
}

function noteUnusable(
  entry: RememberedRoute,
  code: string,
  current: RecoveryRoute | undefined,
): void {
  if (current === undefined) return
  const models = entry.unusableModels ?? []
  if (!models.some(model => sameRoute(model, current))) {
    entry.unusableModels = [...models, { provider: current.provider, model: current.model }]
  }
  if (code !== 'AUTH') return
  const providers = entry.unusableProviders ?? []
  if (!providers.includes(current.provider)) entry.unusableProviders = [...providers, current.provider]
}

function blockedRoute(
  model: { readonly provider: string; readonly model: string },
  current: { readonly provider: string; readonly model: string } | undefined,
  blocked: Pick<RememberedRoute, 'unusableModels' | 'unusableProviders'>,
): boolean {
  if (current !== undefined && sameRoute(model, current)) return true
  if (blocked.unusableProviders?.includes(model.provider) === true) return true
  return blocked.unusableModels?.some(item => sameRoute(item, model)) === true
}

function providerRank(id: string): number {
  if (id === 'deepseek-account') return 0
  if (id === 'deepseek-official' || id === 'deepseek') return 1
  return 2
}

function sameRoute(
  left: { readonly provider: string; readonly model: string },
  right: { readonly provider: string; readonly model: string },
): boolean {
  return left.provider === right.provider && left.model === right.model
}

function modelName(groups: readonly RecoveryGroup[], route: RecoveryRoute): string | undefined {
  return groups.find(group => group.id === route.provider)?.models.find(model => model.id === route.model)?.name
}

async function selectAndRetry(
  select: (route: RecoveryRoute) => Promise<boolean>,
  retry: () => Promise<void>,
  route: RecoveryRoute,
): Promise<void> {
  if (!await select(route)) return
  await retry()
}

function watchSelection(
  ctx: Context,
  sessionId: SessionId,
  remembered: Map<string, RememberedRoute>,
  stops: Set<() => void>,
  memberLocked: { readonly getSnapshot: () => boolean },
): void {
  const existing = remembered.get(sessionId)
  if (existing?.watched === true) return
  const binding = ctx.sessions.binding(sessionId)
  if (binding === undefined) return
  const face = binding.session.projections.faceOf('modelSelection')
  const entry: RememberedRoute = { watched: true, ...existing }
  remembered.set(sessionId, entry)
  const sync = (): void => {
    const view = readProjection(face.getSnapshot())
    observeSelection(entry, view.next)
    if (view.lastUsed !== undefined) entry.lastUsed = view.lastUsed
    if (!memberLocked.getSnapshot()
      && (entry.openedWithoutSelection === true || entry.captureDefaultAsPrevious === true)) {
      entry.openingDefault ??= readCatalogDefault(ctx)
    }
  }
  sync()
  stops.add(face.subscribe(sync))
}

/**
 * Start watching model selection for one open chat.
 * The first observation runs before a later manual switch, so restore can
 * offer the model that was in use when the chat opened.
 * @param ctx - Client context with the session remote and the model-selection projection.
 * @param sessionId - Session whose transcript is showing.
 * @param remembered - per-Session routes captured across selection changes.
 * @param stops - projection subscriptions released with the Chat plugin.
 * @param memberLocked - live member lock. Members do not read the catalog default.
 */
export function watchTurnErrorSelection(
  ctx: Context,
  sessionId: SessionId,
  remembered: Map<string, RememberedRoute>,
  stops: Set<() => void>,
  memberLocked: { readonly getSnapshot: () => boolean },
): void {
  watchSelection(ctx, sessionId, remembered, stops, memberLocked)
}

function selectionEvents(entries: readonly SessionEventLikeEntry[]): readonly SelectionLogEvent[] {
  const logged: SelectionLogEvent[] = []
  for (const item of entries) {
    if (item.type !== 'event') continue
    const event = item.event
    if (event.type === 'model/selection') {
      const route = readRoute(event.data)
      if (route !== undefined) logged.push({ type: 'model/selection', route })
    } else if (event.type === 'request/header') {
      const route = readRoute(event.data.header.config)
      if (route !== undefined) logged.push({ type: 'request/header', route })
    }
  }
  return logged
}

function listed(groups: readonly RecoveryGroup[], route: RecoveryRoute): boolean {
  return groups.some(group => group.id === route.provider
    && group.models.some(model => model.id === route.model))
}

function readCatalogDefault(ctx: Context): Promise<RecoveryRoute | undefined> {
  return Promise.resolve()
    .then(() => ctx.remote.session.modelCatalog())
    .then(
      (response) => response.ok ? readRoute(response.value.default) : undefined,
      (error: unknown) => {
        // The catalog only supplies the unrecorded starting model. A missed read leaves restore to recorded changes.
        void error
        return undefined
      },
    )
}

function readProjection(value: unknown): { next?: RecoveryRoute; lastUsed?: RecoveryRoute } {
  if (typeof value !== 'object' || value === null) return {}
  const next = 'next' in value ? readRoute(value.next) : undefined
  const lastUsed = 'lastUsed' in value ? readRoute(value.lastUsed) : undefined
  return {
    ...(next === undefined ? {} : { next }),
    ...(lastUsed === undefined ? {} : { lastUsed }),
  }
}

function readRoute(value: unknown): RecoveryRoute | undefined {
  if (typeof value !== 'object' || value === null) return undefined
  if (!('provider' in value) || !('model' in value)) return undefined
  if (typeof value.provider !== 'string' || typeof value.model !== 'string') return undefined
  const reasoningEffort = 'reasoningEffort' in value && typeof value.reasoningEffort === 'string'
    ? value.reasoningEffort
    : undefined
  return {
    provider: value.provider,
    model: value.model,
    ...(reasoningEffort === undefined ? {} : { reasoningEffort }),
  }
}
