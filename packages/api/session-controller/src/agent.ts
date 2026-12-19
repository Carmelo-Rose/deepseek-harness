/** Agent activation, composition, and initial model route owned by API Session. */

import type {} from '@deepseek-ai/dsh-fs'
import { randomUUID } from 'node:crypto'
import { mkdir } from 'node:fs/promises'
import type { Context } from '@deepseek-ai/cordis'
import type { Agent, AgentOptions, AgentSetup, ModelSelection as AgentModelSelection } from '@deepseek-ai/dsh-agent'
import type {} from '@deepseek-ai/dsh-agent-default-model'
import { installModelSelection } from '@deepseek-ai/dsh-agent'
import type {} from '@deepseek-ai/dsh-agent-preset-registry'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { Session, SessionId } from '@deepseek-ai/dsh-session'
import type { SessionInspection } from '@deepseek-ai/dsh-session-persistence'
import { isSessionListActivity, SessionQueryError, type SessionObservation } from '@deepseek-ai/dsh-session-query'
import { RemoteError, remoteErrorOf } from '@deepseek-ai/dsh-typert-protocol'
import { LlmError, ReasoningEffortId } from '@deepseek-ai/dsh-llm'
import {
  allowedConversationRoute, bindManagedConversationRequest, conversationSelection,
  readConversationChoices, readManagedConversation, type ManagedConversationBinding,
} from '@deepseek-ai/dsh-util-values/managed-model-routing'
import type {} from '@deepseek-ai/dsh-typert-registry'
import { isSharedFreePoolModel } from '@deepseek-ai/dsh-api-settings-controller/model-choice'
import type { ModelCatalog, ModelSelection } from './types.ts'

function agentSelection(selection: ModelSelection): AgentModelSelection {
  const effort = selection.reasoningEffort
  return {
    provider: selection.provider,
    model: selection.model,
    ...(effort === undefined ? {} : { reasoningEffort: ReasoningEffortId(effort) }),
  }
}

function sameRoute(left: ModelSelection, right: ModelSelection): boolean {
  return left.provider === right.provider
    && left.model === right.model
    && left.reasoningEffort === right.reasoningEffort
}

/** Apply a deployment selection once, before each ordinary conversation turn. */
function installManagedModelSelection(ctx: Context, defaultSelection: () => AgentModelSelection): void {
  let active: { turn: number; binding: ManagedConversationBinding; provider: string } | { turn: number; error: LlmError } | undefined
  const rejectedRequests = new WeakMap<AbortSignal, LlmError>()
  ctx.on('agent/turn-starting', ({ agent, turn }) => {
    active = undefined
    try {
      const access = readConversationChoices()
      const choices = access === 'disabled' ? undefined : access
      const previous = agent.model.current()
      const retained = choices && allowedConversationRoute(choices, previous)
      const binding = readManagedConversation(retained ?? choices?.defaultModel)
      const wasManaged = previous?.provider === 'baoluo-qianwen' || previous?.provider === 'baoluo-qianwen-plan'
      let replacement: AgentModelSelection | undefined
      if (binding !== undefined) {
        const selected = conversationSelection(binding.route)
        if (retained && previous) agent.model.select(previous)
        else replacement = selected
        active = { turn, binding, provider: selected.provider }
      } else if (wasManaged) {
        replacement = defaultSelection()
      }
      if (replacement) {
        agent.model.select(replacement)
        if (access && previous && wasManaged && !sameRoute(previous, replacement)) {
          ctx.emit('api-session/model-selection-revoked', agent.id, previous, replacement)
        }
      }
    } catch (cause: unknown) {
      active = { turn, error: new LlmError('Cannot use the published conversation model. Check the model configuration in BC.', 'INVALID_CONFIG', { cause }) }
    }
  })
  ctx.on('agent/request', async ({ turn, signal }, next) => {
    const config = await next()
    let binding: ManagedConversationBinding | undefined
    if (active?.turn === turn && 'error' in active) rejectedRequests.set(signal, active.error)
    if (active?.turn === turn && 'binding' in active) {
      if (active.provider === config.provider && active.binding.route.model === config.model) {
        binding = active.binding
      } else {
        // A user can select a different model while a tool step is running.
        // Bind its published credential before the next request in this turn.
        const access = readConversationChoices()
        if (access) {
          const route = access === 'disabled' ? undefined : allowedConversationRoute(access, config)
          if (!route) throw new LlmError('The selected conversation model is no longer authorized.', 'INVALID_CONFIG')
          binding = readManagedConversation(route)
        }
      }
    }
    bindManagedConversationRequest(signal, binding)
    return config
  })
  // The loop returns an uncommitted inbox claim when preparation throws. Report
  // the policy failure as a stream outcome after admission so that input is settled once.
  ctx.on('llm/stream', (options, next) => {
    const { signal } = options
    if (signal === undefined) return next()
    const failure = rejectedRequests.get(signal)
    if (failure === undefined) return next()
    rejectedRequests.delete(signal)
    return {
      [Symbol.asyncIterator]: () => {
        let emitted = false
        return {
          next: () => {
            if (emitted) return Promise.resolve({ done: true as const, value: undefined })
            emitted = true
            const chunk = {
              type: 'finish' as const,
              reason: { kind: 'error' as const, failure: failure.failure },
            }
            return Promise.resolve({ done: false as const, value: chunk })
          },
        }
      },
    }
  })
  ctx.on('agent/turn-stopping', ({ signal }) => {
    active = undefined
    bindManagedConversationRequest(signal, undefined)
  })
}

/** Cold Session identity absent from persistence. */
export class ApiSessionNotFound extends Error {}

/**
 * Inspect one cold Session without repairing, resuming, or publishing it.
 * Baoluo fork: the durable session-attachment route proves its Session
 * references the requested attachment through this read.
 * @param ctx - Host context carrying Session persistence.
 * @param sessionId - durable Session identity.
 * @param signal - optional cancellation for persistence reads.
 * @returns the persisted header and complete event prefix.
 */
export async function inspectApiSession(
  ctx: Context,
  sessionId: SessionId,
  signal?: AbortSignal,
): Promise<SessionInspection> {
  try {
    using observation = await ctx.sessionQuery.observeSession(sessionId, {
      ...(signal === undefined ? {} : { signal }),
      projectionMode: 'none',
    })
    if (observation.header.cwd === undefined) {
      throw new ApiSessionNotFound(`session "${sessionId}" not found`)
    }
    return {
      meta: observation.header,
      inheritedEventCount: observation.inheritedEventCount,
      events: [...await observation.data.readEvents()],
    }
  } catch (error: unknown) {
    if (error instanceof SessionQueryError
      && error.code === 'SESSION_QUERY_SESSION_NOT_FOUND') {
      throw new ApiSessionNotFound(`session "${sessionId}" not found`)
    }
    throw error
  }
}

/** Session identity whose lifecycle belongs to subagent routing. */
export class ApiSessionSubagentOwnership extends Error {
  /** @param sessionId - identity reserved to subagent routing. */
  constructor(readonly sessionId: SessionId) {
    super(`session "${sessionId}" is a subagent session; use subagent delivery`)
  }
}

/** Explicit-id creation attempted to adopt a Session under another cwd. */
export class ApiSessionCwdConflict extends Error {
  constructor(
    readonly sessionId: SessionId,
    readonly requestedCwd: string,
    readonly existingCwd: string | undefined,
  ) {
    super(
      existingCwd === undefined
        ? `session "${sessionId}" records no cwd and cannot be adopted for "${requestedCwd}"`
        : `session "${sessionId}" belongs to "${existingCwd}", not "${requestedCwd}"`,
    )
  }
}

/** Reuse of a Session named an Agent preset while the deployment composes no preset roster. */
export class ApiSessionPresetConflict extends Error {
  constructor(
    readonly sessionId: SessionId,
    readonly requestedPreset: string,
  ) {
    super(`the deployment composes no agent preset roster, so session "${sessionId}" cannot run preset "${requestedPreset}"`)
  }
}

/** A blank Session chosen for reuse became active before this Host acquired its writer. */
class ApiSessionStartedSinceObserved extends Error {}

/** Placement and Agent preset for one Session created for a new conversation. */
export interface ApiSessionCreateRequest {
  /** Blank Session to reuse, or the identity of a new Session when none is stored under it. */
  readonly sessionId?: SessionId
  /** Directory the Session owns. */
  readonly cwd: string
  /** Preset the Session runs; the configured default when omitted. */
  readonly agentPreset?: string
  /**
   * Placement rule the caller owns, such as Workspace membership and archive state.
   * @param sessionId - existing Session named by the request.
   * @returns whether that Session may be reused.
   */
  readonly reusable: (sessionId: SessionId) => boolean
}

/** The Session one creation request created or reused. */
export interface ApiSessionCreated {
  /** Live Agent of the Session. */
  readonly agent: Agent
  /** Preset the Session ran when the request finished, before a later request for the same identity; absent without a roster. */
  readonly agentPreset: string | undefined
}

/** Resolved preset and pre-publication Agent setup for one create or resume. */
interface ApiSessionComposition {
  readonly agentPreset?: string
  readonly setup: AgentSetup
}

/** Failures produced while resolving one ordinary Session identity to its live Agent. */
export type ApiSessionAgentError = RemoteError<'session/not-found' | 'session/agent-busy' | 'session/writer-held' | 'gateway/internal'>

/** Result of resolving one ordinary Session identity to its live Agent. */
export type ApiSessionAgentResult =
  | { readonly agent: Agent }
  | { readonly error: ApiSessionAgentError }

/**
 * Test whether generic Session routing must leave an identity to subagent routing.
 * @param session - Attached or live Session whose origin is tested.
 * @returns whether subagent routing owns the Session identity.
 */
export function hasApiSessionSubagentOwner(session: Pick<Session, 'header'>): boolean {
  return session.header.origin === 'subagent'
}

/**
 * Build the stable caller-facing subagent ownership rejection.
 * @param sessionId - Session identity owned by subagent routing.
 * @returns a stable Session-domain failure.
 */
export function apiSessionSubagentOwnershipError(sessionId: SessionId): ApiSessionAgentError {
  return new RemoteError(
    'session/agent-busy',
    `session "${sessionId}" is owned by subagent routing`,
    { reason: 'use subagent delivery for this child session' },
  )
}

/** Owns every operation that may create, resume, or configure a Web Agent. */
export class ApiSessionAgentController {
  private readonly resumes = new Map<SessionId, Promise<Agent>>()
  private readonly claims = new Map<SessionId, Promise<void>>()
  private readonly imageAdmissionChains = new WeakMap<Agent, Promise<void>>()
  /** Route used when the deployment default is a shared free-pool model and a non-free model is listed. */
  private stableDefault: AgentModelSelection | undefined
  /** Catalog default recorded by the latest `modelCatalog` call, including when it matches the deployment default. */
  private catalogDefault: AgentModelSelection | undefined
  /** Whether the last catalog listed a model outside the shared free pool. */
  private catalogHasNonFree = false

  /**
   * @param ctx - Host context carrying Agent, model, persistence, and Typert services.
   * @param blankOf - reads the owning Session list's blank state for reuse decisions.
   */
  constructor(private readonly ctx: Context, private readonly blankOf: (session: Session) => boolean) {}

  /**
   * Configure Session and Agent lookups for Typert.
   */
  initialize(): void {
    const ctx = this.ctx
    ctx.typert.lookups.configure('agent', async (sessionId: SessionId) => {
      const found = await this.resolveAgent(sessionId)
      if ('error' in found) throw found.error
      return found.agent
    })
    ctx.typert.lookups.configure('session', async (sessionId: SessionId) => {
      const found = await this.resolveAgent(sessionId)
      if ('error' in found) throw found.error
      return found.agent.session
    })
    ctx.typert.contexts.configureHost('agent', async (sessionId: SessionId) => {
      const found = await this.resolveAgent(sessionId)
      if ('error' in found) throw found.error
      return found.agent.ctx
    })
  }

  /**
   * Resolve or resume one ordinary Session, deduplicating concurrent resumes.
   * @param sessionId - ordinary Session identity.
   * @returns the live Agent or a stable Session-domain failure.
   */
  async resolveAgent(sessionId: SessionId): Promise<ApiSessionAgentResult> {
    return this.resolve(sessionId)
  }

  /**
   * Resolve one ordinary Session from an already-retained exact observation.
   * @param observation - Host-owned observation whose preparation stays pinned through setup.
   * @returns the live Agent or a stable Session-domain failure.
   */
  async resolveObservedAgent(observation: SessionObservation): Promise<ApiSessionAgentResult> {
    return this.resolve(observation.header.id, observation)
  }

  private async resolve(
    sessionId: SessionId,
    observation?: SessionObservation,
  ): Promise<ApiSessionAgentResult> {
    const live = this.liveAgent(sessionId)
    if (live !== undefined) return live
    const attached = this.ctx.sessions.get(sessionId)
    if (attached !== undefined && hasApiSessionSubagentOwner(attached)) {
      return { error: apiSessionSubagentOwnershipError(sessionId) }
    }

    let resume = this.resumes.get(sessionId)
    if (resume === undefined) {
      resume = this.resume(sessionId, observation).finally(() => { this.resumes.delete(sessionId) })
      this.resumes.set(sessionId, resume)
    }
    try {
      const agent = await resume
      // A shared resume can publish an identity that subagent routing adopts
      // before every waiter observes it; apply the live ownership policy again.
      const published = this.liveAgent(sessionId)
      return published ?? { agent }
    } catch (error: unknown) {
      if (error instanceof ApiSessionNotFound) {
        return { error: new RemoteError('session/not-found', error.message, { sessionId }) }
      }
      if (error instanceof ApiSessionSubagentOwnership) {
        return { error: apiSessionSubagentOwnershipError(error.sessionId) }
      }
      const raced = this.liveAgent(sessionId)
      if (raced !== undefined) return raced
      const racedSession = this.ctx.sessions.get(sessionId)
      if (racedSession !== undefined && hasApiSessionSubagentOwner(racedSession)) {
        return { error: apiSessionSubagentOwnershipError(sessionId) }
      }
      if (error instanceof Error && error.name === 'SessionAlreadyOwnedError') {
        return { error: new RemoteError('session/writer-held', error.message, { sessionId }) }
      }
      return {
        error: new RemoteError(
          'gateway/internal',
          `resume failed for session "${sessionId}": ${String(error)}`,
          {},
        ),
      }
    }
  }

  /**
   * Create a Session for a new conversation, reusing the named blank Session
   * while it is still reusable. A reused Session runs the requested preset, or
   * the configured default when the request names none; the preset it recorded
   * is not resolved, and a change is logged as `agent-preset/selected` before
   * the Agent is published. A reused blank Session whose recorded model differs
   * from the catalog default is selected onto that default. A named
   * Session that has started a turn, fails the caller's placement rule, or is
   * written by another owner stays unchanged, and a new Session is created
   * instead. Requests naming one identity run in
   * arrival order, including their preset resolution, and check the named
   * Session's directory and ownership before resolving the preset.
   * @param request - optional Session to reuse, directory, preset, and placement rule.
   * @returns the reused or created Session and the preset it ran when this request finished.
   * @throws ApiSessionCwdConflict when the named Session belongs to another directory.
   * @throws ApiSessionSubagentOwnership when subagent routing owns the named Session.
   * @throws RemoteError `agent-preset/no-default` when a preset is required but none was selected or configured,
   * or `agent-preset/not-found` or `agent-preset/invalid` for an unavailable preset.
   * @throws ApiSessionPresetConflict when no roster is composed and the request names a preset for a reused Session.
   */
  async createSession(request: ApiSessionCreateRequest): Promise<ApiSessionCreated> {
    const named = request.sessionId
    if (named === undefined) return this.created(await this.createMinted(request.cwd, await this.composeAgent(request.agentPreset)))
    return this.inOrder(named, async () => this.created(await this.claim(named, request)))
  }

  /**
   * Read the current Agent preset from the Session projection.
   * @param session - live Session whose projection state is available.
   * @returns the current preset, or undefined without a preset service or recorded selection.
   */
  presetForSession(session: Session): string | undefined {
    return this.ctx.get('agentPresets')?.presetForSession(session) ?? undefined
  }

  /**
   * Serialize image admission and model selection for one Agent.
   * @param agent - live Agent that owns the serialization chain.
   * @param operation - asynchronous operation admitted after prior work settles.
   * @returns the operation result or rejection.
   */
  serializeImageAdmission<Value>(agent: Agent, operation: () => Promise<Value>): Promise<Value> {
    const result = (this.imageAdmissionChains.get(agent) ?? Promise.resolve()).then(operation)
    this.imageAdmissionChains.set(agent, result.then(() => undefined, () => undefined))
    return result
  }

  /**
   * Resolve the preset id and pre-publication Agent setup for a create or resume.
   * @param presetId - requested preset or the configured default when omitted.
   * @returns the resolved preset identity and Agent setup callback.
   */
  async composeAgent(presetId: string | undefined): Promise<ApiSessionComposition> {
    const presets = this.ctx.get('agentPresets')
    const prepare = (agentCtx: Context): void => {
      installModelSelection(agentCtx)
      installManagedModelSelection(agentCtx, () => this.ctx.agentDefaultModel.currentSelection())
    }
    if (presets === undefined) {
      return { setup: prepare }
    }
    const resolvedId = (await presets.resolve(presetId)).id
    return {
      agentPreset: resolvedId,
      setup: async (agentCtx) => {
        prepare(agentCtx)
        await presets.mount(agentCtx, resolvedId)
      },
    }
  }

  private liveAgent(sessionId: SessionId): ApiSessionAgentResult | undefined {
    const agent = this.ctx.agents.get(sessionId)
    if (agent === undefined) return undefined
    return hasApiSessionSubagentOwner(agent.session)
      ? { error: apiSessionSubagentOwnershipError(sessionId) }
      : { agent }
  }

  private async resume(sessionId: SessionId, supplied?: SessionObservation): Promise<Agent> {
    if (supplied !== undefined) return this.resumeObserved(sessionId, supplied)
    try {
      using observation = await this.ctx.sessionQuery.observeSession(sessionId)
      return await this.resumeObserved(sessionId, observation)
    } catch (error: unknown) {
      if (error instanceof SessionQueryError
        && error.code === 'SESSION_QUERY_SESSION_NOT_FOUND') {
        throw new ApiSessionNotFound(`session "${sessionId}" not found`)
      }
      throw error
    }
  }

  private async resumeObserved(
    sessionId: SessionId,
    observation: SessionObservation,
  ): Promise<Agent> {
    if (observation.header.id !== sessionId || observation.header.cwd === undefined) {
      throw new ApiSessionNotFound(`session "${sessionId}" not found`)
    }
    if (hasApiSessionSubagentOwner({ header: observation.header })) {
      throw new ApiSessionSubagentOwnership(sessionId)
    }
    const composition = await this.composeAgent(this.presetForObservation(observation))
    const published = this.ctx.sessions.get(sessionId)
    if (published !== undefined && hasApiSessionSubagentOwner(published)) {
      throw new ApiSessionSubagentOwnership(sessionId)
    }
    return (await this.ctx.agents.resume({
      resumeSessionId: sessionId,
      agentOptions: this.agentOptions(),
      setup: composition.setup,
    })).agent
  }

  private async inOrder<Value>(sessionId: SessionId, operation: () => Promise<Value>): Promise<Value> {
    const result = (this.claims.get(sessionId) ?? Promise.resolve()).then(operation)
    const settled = result.then(() => undefined, () => undefined)
    this.claims.set(sessionId, settled)
    try {
      return await result
    } finally {
      if (this.claims.get(sessionId) === settled) this.claims.delete(sessionId)
    }
  }

  /** @returns the reused Session, a new Session under `sessionId` when none is stored, or a new Session under a minted identity. */
  private async claim(sessionId: SessionId, request: ApiSessionCreateRequest): Promise<Agent> {
    const attached = this.ctx.sessions.get(sessionId)
    const live = this.ctx.agents.get(sessionId)
    if (attached !== undefined && hasApiSessionSubagentOwner(attached)) {
      throw new ApiSessionSubagentOwnership(sessionId)
    }
    if (live !== undefined) {
      if (!await this.namesDirectory(live.session.header.cwd, request.cwd)) {
        throw new ApiSessionCwdConflict(live.id, request.cwd, live.session.header.cwd)
      }
      const composition = await this.composeAgent(request.agentPreset)
      return await this.reuseLive(live, request, composition) ?? this.createMinted(request.cwd, composition)
    }
    let observation: SessionObservation
    try {
      observation = await this.ctx.sessionQuery.observeSession(sessionId)
    } catch (error: unknown) {
      if (!(error instanceof SessionQueryError) || error.code !== 'SESSION_QUERY_SESSION_NOT_FOUND') throw error
      return this.createAgent(sessionId, request.cwd, await this.composeAgent(request.agentPreset))
    }
    let reusable: boolean
    {
      using observed = observation
      if (hasApiSessionSubagentOwner({ header: observed.header })) {
        throw new ApiSessionSubagentOwnership(sessionId)
      }
      if (!await this.namesDirectory(observed.header.cwd, request.cwd)) {
        throw new ApiSessionCwdConflict(sessionId, request.cwd, observed.header.cwd)
      }
      const events = await observed.data.readEvents()
      reusable = request.reusable(sessionId) && !events.some(isSessionListActivity)
    }
    const composition = await this.composeAgent(request.agentPreset)
    if (!reusable) return this.createMinted(request.cwd, composition)
    this.assertPresetApplicable(sessionId, request.agentPreset)
    try {
      const agent = (await this.ctx.agents.resume({
        resumeSessionId: sessionId,
        agentOptions: this.agentOptions(),
        setup: this.reuseSetup(composition),
      })).agent
      return this.alignReusedBlank(agent)
    } catch (error: unknown) {
      if (error instanceof ApiSessionStartedSinceObserved) return this.createMinted(request.cwd, composition)
      if (!(error instanceof Error) || error.name !== 'SessionAlreadyOwnedError') throw error
      // Another resume in this process may hold the writer for the Agent it published.
      return this.ctx.agents.get(sessionId) === undefined
        ? this.createMinted(request.cwd, composition)
        : this.claim(sessionId, request)
    }
  }

  /** @returns the live blank Session under the requested preset, or undefined when it cannot be reused. */
  private async reuseLive(
    live: Agent,
    request: ApiSessionCreateRequest,
    composition: ApiSessionComposition,
  ): Promise<Agent | undefined> {
    if (!request.reusable(live.id) || !this.isBlank(live.session)) return undefined
    this.assertPresetApplicable(live.id, request.agentPreset)
    const current = this.presetForSession(live.session)
    const presets = this.ctx.get('agentPresets')
    const target = composition.agentPreset
    if (presets === undefined || target === undefined || target === current) return this.alignReusedBlank(live)
    try {
      await presets.select(live, target)
    } catch (error: unknown) {
      if (remoteErrorOf(error)?.code !== 'agent-preset/locked') throw error
      return undefined
    }
    return this.alignReusedBlank(live)
  }

  /** Setup that re-checks blankness under the acquired writer, then records a preset change before publication. */
  private reuseSetup(composition: ApiSessionComposition): AgentSetup {
    return async (agentCtx, agent) => {
      if (!this.isBlank(agent.session)) throw new ApiSessionStartedSinceObserved()
      const commit = await composition.setup(agentCtx, agent)
      const target = composition.agentPreset
      if (target !== undefined && this.presetForSession(agent.session) !== target) {
        agent.session.append('agent-preset/selected', { agentPreset: target })
      }
      return commit
    }
  }

  /**
   * Point a reused blank Session at the catalog default.
   * A Session with no recorded selection already follows that route. A recorded
   * choice is replaced only after `modelCatalog` has chosen the default, including
   * when that default already matches the deployment selection.
   * @param agent - blank Session being opened again as a new conversation.
   * @returns the same Agent after any selection write.
   */
  private alignReusedBlank(agent: Agent): Agent {
    const access = readConversationChoices()
    let preferred: AgentModelSelection | undefined
    if (access === 'disabled') preferred = undefined
    else if (access) preferred = conversationSelection(access.defaultModel)
    else preferred = this.catalogDefault
    if (preferred === undefined || !this.isBlank(agent.session)) return agent
    const current = agent.model.current()
    if (current !== undefined && sameRoute(current, preferred)) return agent
    agent.model.select(preferred)
    return agent
  }

  /** Whether the owning Session list still treats this Session as blank. */
  private isBlank(session: Session): boolean {
    return this.blankOf(session)
  }

  /** Without a roster, reuse cannot apply a named preset. */
  private assertPresetApplicable(sessionId: SessionId, requested: string | undefined): void {
    if (requested === undefined || this.ctx.get('agentPresets') !== undefined) return
    throw new ApiSessionPresetConflict(sessionId, requested)
  }

  private created(agent: Agent): ApiSessionCreated {
    return { agent, agentPreset: this.presetForSession(agent.session) }
  }

  private createMinted(cwd: string, composition: ApiSessionComposition): Promise<Agent> {
    return this.createAgent(brandString<SessionId>(`session-${randomUUID()}`), cwd, composition)
  }

  private async createAgent(sessionId: SessionId, cwd: string, composition: ApiSessionComposition): Promise<Agent> {
    try {
      await mkdir(cwd, { recursive: true })
    } catch (error: unknown) {
      throw new Error(`failed to ensure project directory "${cwd}": ${String(error)}`, { cause: error })
    }
    return (await this.ctx.agents.create({
      sessionId,
      agentOptions: this.agentOptions(),
      meta: {
        cwd: await this.canonical(cwd),
        ...(composition.agentPreset === undefined ? {} : { agentPreset: composition.agentPreset }),
      },
      setup: composition.setup,
    })).agent
  }

  /**
   * Remember the catalog default a Session with no recorded selection should follow.
   * @param catalog - freshly built model catalog.
   */
  noteCatalog(catalog: ModelCatalog): void {
    const configured = this.ctx.agentDefaultModel.currentSelection()
    const preferred = catalog.default
    this.catalogDefault = agentSelection(preferred)
    this.stableDefault = catalog.tenantSelection !== undefined || sameRoute(preferred, configured) ? undefined : this.catalogDefault
    this.catalogHasNonFree = catalog.groups.some(group =>
      group.models.some(model => !isSharedFreePoolModel(model.id)))
  }

  /**
   * Report whether a successful selection may replace the process-wide default.
   * A shared free-pool model stays session-local while a non-free model is listed.
   * @param modelId - model id the Session just selected.
   * @returns whether `saveSelection` should run.
   */
  shouldPersistDefault(modelId: string): boolean {
    return !(isSharedFreePoolModel(modelId) && this.catalogHasNonFree)
  }

  /**
   * Read the route a Session with no recorded selection follows.
   * @returns the stable catalog default, or the configured selection when that default is already stable.
   */
  effectiveSelection(): AgentModelSelection {
    const access = readConversationChoices()
    if (access && access !== 'disabled') return conversationSelection(access.defaultModel)
    return this.stableDefault ?? this.ctx.agentDefaultModel.currentSelection()
  }

  /** The canonical spelling of a project directory, which new headers record; see SessionHeader.cwd. */
  private async canonical(cwd: string): Promise<string> {
    const fs = this.ctx.get('fs')
    return fs === undefined ? cwd : fs.processPath(await fs.resolve(cwd))
  }

  /**
   * Whether a request names the directory a Session header records: by the recorded spelling, or by a
   * spelling such as a symlink whose canonical form the header records.
   */
  private async namesDirectory(recorded: string | undefined, requested: string): Promise<boolean> {
    return recorded === requested || (recorded !== undefined && recorded === await this.canonical(requested))
  }

  /**
   * Options used when creating or resuming an Agent for this Session.
   * @returns live accessors for the effective default selection.
   */
  agentOptions(): AgentOptions {
    const read = (): AgentModelSelection => this.effectiveSelection()
    // A Session that records no selection or request follows this route, including a later catalog refresh.
    return {
      get provider() { return read().provider },
      get model() { return read().model },
      get reasoningEffort() { return read().reasoningEffort },
    }
  }

  /**
   * Read the current Agent preset from an all-projections observation.
   * @param observation - exact Session observation carrying its projection snapshot.
   * @returns the current preset, or undefined when the capability is absent.
   */
  presetForObservation(observation: SessionObservation): string | undefined {
    if (observation.projections === undefined) {
      throw new Error('api-session: Agent activation requires a projected Session observation')
    }
    return observation.projections.values.agentPreset ?? undefined
  }
}
