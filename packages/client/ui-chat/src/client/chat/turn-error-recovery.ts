/**
 * Model actions offered from a terminal turn failure.
 * Rate-limit and upstream server failures recommend another model.
 * A failed switch or an unavailable model restores the previous route.
 */

import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-api-remotes/client'
import type {} from '@deepseek-ai/dsh-api-session-controller/client'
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

/** Button a turn-failure row can run. */
export interface TurnErrorAction {
  readonly kind: 'switch' | 'restore'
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
}

/**
 * Classify a failure that can change the model from the turn-error row.
 * @param code - recorded failure code, when the turn ended with one.
 * @returns the action family, or null when this row keeps its existing recovery.
 */
export function recoveryKind(code: string | undefined): 'switch' | 'restore' | null {
  if (code === 'RATE_LIMIT' || code === 'SERVER') return 'switch'
  if (code === 'MODEL_SWITCH_COMPACTION_FAILED' || code === 'MODEL_UNAVAILABLE') return 'restore'
  return null
}

/**
 * Pick another listed model, preferring one outside the shared free pool.
 * @param groups - catalog groups in provider order before this ranking.
 * @param current - route that just failed, when known.
 * @returns the recommended model, or null when no other model is listed.
 */
export function recommendSwitch(
  groups: readonly RecoveryGroup[],
  current: { readonly provider: string; readonly model: string } | undefined,
): RecoveryModel | null {
  const ordered = [...groups].sort((left, right) => providerRank(left.id) - providerRank(right.id))
  const models = ordered.flatMap(group => group.models.map(model => ({
    provider: group.id,
    model: model.id,
    name: model.name,
  })))
  const others = models.filter(model => model.provider !== current?.provider || model.model !== current.model)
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
 * Build the turn-error action for one failure code.
 * @param input - catalog, remembered routes, and the select-then-continue operations.
 * @returns the button action, or null when no other model or previous route applies.
 */
export function loadTurnErrorOffer(input: {
  code: string | undefined
  groups: readonly RecoveryGroup[]
  remembered: RememberedRoute | undefined
  current: RecoveryRoute | undefined
  select: (route: RecoveryRoute) => Promise<boolean>
  retry: () => Promise<void>
}): TurnErrorAction | null {
  const kind = recoveryKind(input.code)
  if (kind === null) return null
  if (kind === 'restore') {
    const target = restoreTarget(input.remembered, input.current)
    if (target !== null) {
      return {
        kind: 'restore',
        name: modelName(input.groups, target) ?? target.model,
        run: () => selectAndRetry(input.select, input.retry, target),
      }
    }
  }
  const next = recommendSwitch(input.groups, input.current)
  if (next === null) return null
  return {
    kind: 'switch',
    name: next.name,
    run: () => selectAndRetry(input.select, input.retry, next),
  }
}

/**
 * Offer a model action for one Session's latest turn failure.
 * @param ctx - Client context with the session remote and the model-selection projection.
 * @param sessionId - Session that owns the failure row.
 * @param code - recorded failure code.
 * @param remembered - per-Session routes captured across selection changes.
 * @param stops - projection subscriptions released with the Chat plugin.
 * @returns the button action, or null when none applies or the catalog cannot be read.
 */
export async function offerTurnErrorRecovery(
  ctx: Context,
  sessionId: SessionId,
  code: string | undefined,
  remembered: Map<string, RememberedRoute>,
  stops: Set<() => void>,
): Promise<TurnErrorAction | null> {
  if (recoveryKind(code) === null) return null
  watchSelection(ctx, sessionId, remembered, stops)
  const response = await ctx.remote.session.modelCatalog()
  if (!response.ok) return null
  const entry = remembered.get(sessionId)
  const current = entry?.current ?? entry?.lastUsed
  return loadTurnErrorOffer({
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
    retry: async () => {
      const binding = ctx.sessions.binding(sessionId)
      if (binding === undefined) return
      const content: PromptContentPart[] = []
      await binding.session.prompt(content, 'queue')
    },
  })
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
): void {
  const existing = remembered.get(sessionId)
  if (existing?.watched === true) return
  const binding = ctx.sessions.binding(sessionId)
  if (binding === undefined) return
  const entry: RememberedRoute = { watched: true, ...existing }
  remembered.set(sessionId, entry)
  const face = binding.session.projections.faceOf('modelSelection')
  const sync = (): void => {
    const view = readProjection(face.getSnapshot())
    if (view.next !== undefined && entry.current !== undefined && !sameRoute(entry.current, view.next)) {
      entry.previous = entry.current
    }
    if (view.next !== undefined) entry.current = view.next
    if (view.lastUsed !== undefined) entry.lastUsed = view.lastUsed
  }
  sync()
  stops.add(face.subscribe(sync))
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
