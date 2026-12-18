/** Workspace archive and directory UI capability. */

import { Service, type Context } from '@deepseek-ai/cordis'
import type { AccessEffect, RemoteEndpoint } from '@deepseek-ai/dsh-api-remote-access/client'
import type { ClientRemote, DirectoryListing, RemoteFailure } from '@deepseek-ai/dsh-api-remotes/client'
import type {
  ISessions,
  SessionCreateError,
  SessionBinding,
  SessionReference,
  SessionTarget,
  SessionListState,
} from '@deepseek-ai/dsh-api-session-controller/client'
// Type-only: pulls the `agentPreset` Session projection value into this program.
import type {} from '@deepseek-ai/dsh-agent-preset-registry/types'
import { createSnapshotStore, type ObservableSnapshot } from '@deepseek-ai/dsh-client-store'
import type {} from '@deepseek-ai/dsh-client-ui-session-status/client'
import type { SubagentAddress } from '@deepseek-ai/dsh-subagent/client'
import type {
  IWorkspaces, WorkspaceId, WorkspaceSnapshot, WorkspaceView,
} from '@deepseek-ai/dsh-api-workspace-controller/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type {} from '@deepseek-ai/dsh-client-ui-layout/client'
import type { DraftInitializationOptions } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { RowToast } from './contract/slots.ts'
import { pinOrderAccounts, pinOrderSource } from './pin-order.ts'
import { RecentSessionViews } from './recent-views.ts'
import type { WorkspaceViewStoreActions } from './stores.ts'

interface MainSelection {
  readonly sessionId?: SessionId
  readonly subagentAddress?: SubagentAddress
}

/** Content preparation and Agent preset for a Workspace Session. */
export interface StartSessionOptions extends DraftInitializationOptions {
  /** Agent preset the Session runs; the Host default when omitted. */
  readonly agentPreset?: string
}

/** Workspace archive and directory operations consumed by Client UI domains. */
export interface UiWorkspace {
  /**
   * Read the currently selected main Session without retaining or opening it.
   * @returns selected main Session id, or undefined while no main Session is selected.
   */
  currentSessionId(): SessionId | undefined
  /**
   * Select a Session and show its Conversation, superseding unfinished navigation.
   * @param target - known Session identity or durable direct-parent subagent address to display.
   */
  openSession(target: SessionTarget): void
  /**
   * Connect a Workspace and open its Session unless a later navigation supersedes it.
   * @param workspaceId - target Workspace.
   * @param beforeOpen - optional synchronous preparation for the selected Session,
   * skipped after supersession; a throw aborts the open and releases the retained reference.
   * @param options - choices for the Session the connection creates or reuses.
   * @returns completion; a superseded request may create a Session but does not open it.
   * @throws on failure; a refused creation is also shown through the Workspace
   * notice unless a later navigation or disposal superseded the request.
   */
  openWorkspace(
    workspaceId: WorkspaceId,
    beforeOpen?: (sessionId: SessionId) => void,
    options?: Pick<StartSessionOptions, 'agentPreset'>,
  ): Promise<void>
  /**
   * Fork a Session without changing the current selection.
   * @param sessionId - source Session.
   * @param onCreated - observer before the optional child-title update.
   * @param options - optional migration permission (omission keeps the Host default) and inclusive event cut.
   * @returns the child SessionId after creation and inherited-title increment.
   */
  forkSession(
    sessionId: SessionId,
    onCreated?: (childId: SessionId) => void,
    options?: Pick<Parameters<ISessions['fork']>[0], 'allowMigration' | 'atSeq'>,
  ): Promise<SessionId>
  /**
   * Resolve the Session for a new conversation in a Workspace: navigation names the first reusable
   * blank member — listed in the Workspace, not archived, and listing no preset or the requested one —
   * and the Host reuses it under the requested preset or its default, creating another Session when it
   * reuses none. Concurrent calls for the same Workspace and preset share one attempt.
   * @param workspaceId - target Workspace.
   * @param options - choices for the created or reused Session.
   * @returns a Session already addressable through the Session Controller.
   */
  connectWorkspace(workspaceId: WorkspaceId, options?: Pick<StartSessionOptions, 'agentPreset'>): Promise<SessionId>
  /**
   * Create a Session with no Workspace so managed deployments allocate scratch.
   * @returns a Session allocated outside every Workspace.
   */
  connectScratch(): Promise<SessionId>
  /**
   * Start a fresh Session and wait for navigation to commit.
   * @param workspaceId - explicit target; absent inherits the current or most recent Workspace.
   * @param options - draft content, Agent preset, and `fresh: true` to create instead of reuse.
   * @returns the selected Session id, or undefined when another navigation supersedes this request.
   * @throws when creation or draft initialization fails.
   */
  startSession(
    workspaceId: WorkspaceId | undefined,
    options: StartSessionOptions & { readonly fresh: true },
  ): Promise<SessionId | undefined>
  /**
   * Start a Workspace conversation with the ordinary blank-reuse behavior.
   * @param workspaceId - explicit target; absent inherits the current or most recent Workspace.
   * @param options - initial content and the blank's Agent preset. Without `fresh: true`, existing
   * blank selection and request-sharing behavior applies.
   */
  startSession(workspaceId?: WorkspaceId, options?: StartSessionOptions): void
  /** Create and open a Session explicitly outside every Workspace. */
  startScratchSession(): void
  /**
   * Archive a Session and clear it when it is the current selection.
   * @param sessionId - Session to archive.
   * @param options - `stopActivity` asks the Host to stop the Session's running work instead of refusing.
   */
  archiveSession(sessionId: SessionId, options?: { readonly stopActivity?: boolean }): Promise<void>
  /**
   * Unarchive a Session, restoring it to its recorded Workspace position.
   * @param sessionId - Session to unarchive.
   */
  unarchiveSession(sessionId: SessionId): Promise<void>
  /**
   * Archive every Session in a Workspace and clear the current selection when it is among them.
   * @param workspaceId - Workspace whose Sessions are archived.
   * @returns the Sessions archived by the Host.
   */
  archiveAllSessions(workspaceId: WorkspaceId): Promise<readonly SessionId[]>
  /**
   * Pin a Session on the Host, then lead it in its accounts' saved orders
   * (its Workspace group or Ungrouped, and the flat list). The order write
   * reads the memberships current at completion, so reorders that landed
   * while the Host call was pending keep their positions.
   * @param sessionId - Session to pin.
   */
  pinSession(sessionId: SessionId): Promise<void>
  /**
   * Unpin a Session on the Host; saved positions stay as they are.
   * @param sessionId - Session to unpin.
   */
  unpinSession(sessionId: SessionId): Promise<void>
  /**
   * Open the Host-native directory picker; rejects when the composition has no picker Remote.
   * @returns the selected directory, or null when cancelled.
   */
  pickDirectory(): Promise<string | null>
  /**
   * List one Host directory level.
   * @param path - directory path; absent selects the Host home.
   * @param signal - cancellation for a superseded scan.
   * @returns directory entries and breadcrumb ancestry; rejects when the composition has no picker Remote.
   */
  listDirectory(path?: string, signal?: AbortSignal): Promise<DirectoryListing>
  /**
   * Create a child directory.
   * @param path - existing parent directory.
   * @param name - child directory name.
   * @returns created absolute path; rejects when the composition has no picker Remote.
   */
  createDirectory(path: string, name: string): Promise<string>
  /**
   * Keep `callback`'s effects installed while the current Peer may call
   * `action` on one Workspace resource, with the semantics of
   * `ctx.remoteAccess.whenAccess`: `useWorkspaceAccess` answers the same
   * question during render.
   * @param workspaceId - the Workspace resource the guarded effects depend on.
   * @param action - endpoint action the guarded effects depend on.
   * @param callback - creates one disposer or an iterable of disposers.
   * @returns idempotent disposer owned by the caller's Cordis fiber.
   */
  whenAccess(workspaceId: WorkspaceId, action: RemoteEndpoint, callback: () => AccessEffect): () => void
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    /** Cross-Controller Workspace navigation and directory UI capability. */
    uiWorkspace: UiWorkspace
  }
}

/** Structured directory failure exposed to directory UI consumers. */
export class DirectoryBrowseError extends Error {
  override readonly name = 'DirectoryBrowseError'

  /** @param rpcError - Host directory business failure. */
  constructor(readonly rpcError: RemoteFailure) {
    super(`directory browse failed: ${rpcError.code}: ${rpcError.message}`)
  }
}

/** Implements Workspace archive and directory UI operations. */
class UiWorkspaceService extends Service implements UiWorkspace {
  /** The latest in-flight connection per Workspace; a request joins it only when both name the same preset. */
  private readonly connecting = new Map<WorkspaceId, {
    readonly agentPreset: string | undefined
    readonly attempt: Promise<SessionId>
  }>()
  private readonly recentViews: RecentSessionViews
  private readonly lifetime = new AbortController()
  private readonly selection = createSnapshotStore<MainSelection>(
    {}, { persist: { name: 'dsh.sessions.current' } },
  )
  private mainReference: SessionReference | undefined
  private manualStart: object | undefined
  private manualStartEpoch = 0
  private reconcileStartup: (() => void) | undefined
  private restorationNavigation: AbortSignal | undefined

  /**
   * @param ctx - Client root Context.
   * @param directoryPicker - optional directory-picking Remote namespace.
   * @param workspaces - pure Workspace Controller.
   * @param sessions - pure Session Controller.
   * @param view - the browser's viewing-store write set (one instance shared with its registration).
   * @param notify - show one notice through the Workspace notice channel.
   * @param recentViewLimit - Host-synced count of recently viewed Sessions needing no attention kept
   * besides the main-view Session; absent until a value arrives, and followed while it changes.
   * @param autoStartScratch - optional Host-synced flag enabling an ungrouped blank Session fallback at startup when no Workspace exists.
   */
  constructor(
    ctx: Context,
    private readonly directoryPicker: ClientRemote['directoryPicker'] | undefined,
    private readonly workspaces: IWorkspaces,
    private readonly sessions: ISessions,
    private readonly view: Pick<WorkspaceViewStoreActions, 'pinSessionOrder' | 'placeForkOrder'>,
    private readonly notify: (toast: RowToast) => void,
    recentViewLimit: ObservableSnapshot<number | undefined>,
    private readonly autoStartScratch?: ObservableSnapshot<boolean>,
  ) {
    super(ctx, 'uiWorkspace')
    this.recentViews = new RecentSessionViews(sessions, workspaces, ctx.uiSession.sessionStatus, recentViewLimit)
    ctx.effect(() => {
      const stop = this.watchNavigation()
      const stopRecentViews = this.recentViews.start()
      return () => {
        stop()
        this.lifetime.abort()
        const reference = this.mainReference
        this.mainReference = undefined
        reference?.release()
        stopRecentViews()
      }
    }, 'ui-workspace: Workspace navigation policy')
  }

  currentSessionId(): SessionId | undefined {
    return this.mainReference?.sessionId
  }

  connectWorkspace(workspaceId: WorkspaceId, options: Pick<StartSessionOptions, 'agentPreset'> = {}): Promise<SessionId> {
    return this.connectBlank(workspaceId, options)
  }

  /**
   * @param reuse - preset for the reused or created blank.
   */
  private async connectBlank(
    workspaceId: WorkspaceId,
    reuse: Pick<StartSessionOptions, 'agentPreset'>,
  ): Promise<SessionId> {
    const workspace = this.workspaces.list.getSnapshot().items
      .find(item => item.workspaceId === workspaceId)
    if (workspace === undefined) {
      throw new Error(`uiWorkspace.connectWorkspace: unknown workspace ${workspaceId}`)
    }
    const inflight = this.connecting.get(workspaceId)
    if (inflight !== undefined && inflight.agentPreset === reuse.agentPreset) return inflight.attempt

    const attempt = this.createInWorkspace(workspace, reuse).finally(() => {
      if (this.connecting.get(workspaceId)?.attempt === attempt) this.connecting.delete(workspaceId)
    })
    this.connecting.set(workspaceId, { agentPreset: reuse.agentPreset, attempt })
    return attempt
  }

  async connectScratch(): Promise<SessionId> {
    return await this.sessions.create({})
  }

  /** Name the first reusable member blank; a requested preset also skips blanks listing another preset. */
  private createInWorkspace(workspace: WorkspaceView, options: Pick<StartSessionOptions, 'agentPreset'>): Promise<SessionId> {
    const archived = this.workspaces.list.getSnapshot().archivedSessionIds
    const sessions = this.sessions.list.getSnapshot()
    const blank = sessions.ids.find((id) => {
      const summary = sessions.byId[id]
      const listed = summary?.projectionValues?.agentPreset
      return summary !== undefined && summary.blank && summary.cwd === workspace.path
        && workspace.sessionIds.includes(id) && !archived.includes(id)
        && (options.agentPreset === undefined || typeof listed !== 'string' || listed === options.agentPreset)
    })
    return this.createNamed({
      workspaceId: workspace.workspaceId,
      ...(blank === undefined ? {} : { sessionId: blank }),
      ...(options.agentPreset === undefined ? {} : { agentPreset: options.agentPreset }),
    })
  }

  /**
   * Create through the Host. A named blank the Host declined may still read as
   * blank from stale cached list metadata, which hides it from the Session tree;
   * its projections are reloaded so the row reflects its log.
   */
  private async createNamed(request: {
    readonly workspaceId: WorkspaceId
    readonly sessionId?: SessionId
    readonly agentPreset?: string
  }): Promise<SessionId> {
    const sessionId = await this.sessions.create(request)
    const named = request.sessionId
    if (named !== undefined && named !== sessionId) {
      void this.sessions.refreshProjections(named).catch((reason: unknown) => {
        console.warn('declined blank Session projection reload failed:', reason)
      })
    }
    return sessionId
  }

  /**
   * Reopen a saved blank Session under the preset its log recorded, or under
   * the Host default once that preset no longer activates. Listed values are
   * cached hints that can lag the log after an unclean Host exit, so the
   * Session's projections are reloaded before the preset is read; a Session
   * that still awaits a format migration reloads only those cached hints.
   */
  private async restoreBlank(workspaceId: WorkspaceId, sessionId: SessionId): Promise<SessionId> {
    await this.sessions.refreshProjections(sessionId)
    const recorded = this.sessions.list.getSnapshot().byId[sessionId]?.projectionValues?.agentPreset
    const request = { workspaceId, sessionId }
    if (typeof recorded !== 'string') return this.createNamed(request)
    try {
      return await this.createNamed({ ...request, agentPreset: recorded })
    } catch (error: unknown) {
      const code = sessionCreateErrorOf(error)?.rpcError.code
      if (code !== 'agent-preset/not-found' && code !== 'agent-preset/invalid') throw error
      return this.createNamed(request)
    }
  }

  openSession(target: SessionTarget): void {
    const navigation = AbortSignal.any([this.ctx.layout.beginNavigation(), this.lifetime.signal])
    this.replaceMain(target, navigation, 'reveal')
  }

  /**
   * @param manualStart - token of a start the caller already began, which then owns completing
   * it; omission begins one here and finishes it when the open settles.
   */
  openWorkspace(
    workspaceId: WorkspaceId,
    beforeOpen?: (sessionId: SessionId) => void,
    options: Pick<StartSessionOptions, 'agentPreset'> = {},
    manualStart?: object,
  ): Promise<void> {
    const request = manualStart ?? this.beginManualStart()
    const opening = this.openWorkspaceSession(workspaceId, beforeOpen, options, request)
    if (manualStart === undefined) {
      void opening.then(
        () => { this.finishManualStart(request) },
        () => { this.finishManualStart(request) },
      )
    }
    return opening
  }

  private async openWorkspaceSession(
    workspaceId: WorkspaceId,
    beforeOpen: ((sessionId: SessionId) => void) | undefined,
    reuse: Pick<StartSessionOptions, 'agentPreset'>,
    manualStart: object,
  ): Promise<void> {
    const navigation = this.beginNavigation(manualStart)
    let sessionId: SessionId
    try {
      sessionId = await this.connectBlank(workspaceId, reuse)
    } catch (error: unknown) {
      // Reported here, not in connectWorkspace: startup restoration calls that
      // directly and stays console-only.
      if (!navigation.aborted) this.notify({ kind: 'createFailed', message: creationFailureMessage(error) })
      throw error
    }
    if (navigation.aborted) return
    this.replaceMain(sessionId, navigation, 'reveal', beforeOpen)
  }

  async forkSession(
    sessionId: SessionId,
    onCreated?: (childId: SessionId) => void,
    options?: Pick<Parameters<ISessions['fork']>[0], 'allowMigration' | 'atSeq'>,
  ): Promise<SessionId> {
    return this.sessions.fork({
      sessionId,
      increaseTitle: true,
      onCreated: (childId) => {
        onCreated?.(childId)
        this.placeFork(childId, sessionId)
      },
      ...options?.allowMigration === undefined ? {} : { allowMigration: options.allowMigration },
      ...options?.atSeq === undefined ? {} : { atSeq: options.atSeq },
    })
  }

  startSession(
    workspaceId: WorkspaceId | undefined,
    options: StartSessionOptions & { readonly fresh: true },
  ): Promise<SessionId | undefined>
  startSession(workspaceId?: WorkspaceId, options?: StartSessionOptions): void
  startSession(
    workspaceId?: WorkspaceId,
    options?: StartSessionOptions & { readonly fresh?: true },
  ): void | Promise<SessionId | undefined> {
    const { agentPreset, fresh, ...draft } = options ?? {}
    const manualStart = this.beginManualStart()
    const draftOptions = options === undefined ? undefined : draft
    const initializeDraft = draftOptions !== undefined && (draftOptions.prompt !== undefined
      || (draftOptions.whenDraftExists ?? (draftOptions.clearPreviousDraft === true ? 'replace' : 'keep')) === 'replace')
    if (fresh === true) {
      return this.openFreshSession(workspaceId, agentPreset, initializeDraft ? draftOptions : undefined, manualStart)
    }
    const workspace = this.workspaces.list.getSnapshot()
    const sessions = this.sessions.list.getSnapshot()
    const target = workspaceId ?? this.currentWorkspaceId(workspace) ?? this.recentWorkspace(workspace, sessions)
    if (target === undefined) {
      if (this.catalogsCanProvideWorkspace(workspace, sessions)) {
        this.startWhenCatalogsReady(options, manualStart)
        return
      }
      if (initializeDraft) {
        this.notify({ kind: 'createFailed', message: this.ctx.locale.bind('workspace')('draft.workspaceRequired') })
        this.finishManualStart(manualStart)
        return
      }
      this.startScratchSession(manualStart)
      return
    }
    const opening = this.openWorkspace(target, initializeDraft ? (id) => {
      const binding = this.sessions.binding(id)
      if (binding === undefined) this.draftPreparationFailed()
      this.prepareDraft(binding, draftOptions)
    } : undefined, agentPreset === undefined ? {} : { agentPreset }, manualStart)
    void opening.then(
      () => { this.finishManualStart(manualStart) },
      () => { this.finishManualStart(manualStart) },
    )
    void opening.catch(
      (reason: unknown) => { console.warn('new session failed:', reason) },
    )
  }

  /** Create one isolated Session and resolve only after its navigation commits. */
  private async openFreshSession(
    workspaceId: WorkspaceId | undefined,
    agentPreset: string | undefined,
    draftOptions: DraftInitializationOptions | undefined,
    manualStart: object,
  ): Promise<SessionId | undefined> {
    try {
      let workspace = this.workspaces.list.getSnapshot()
      let sessions = this.sessions.list.getSnapshot()
      let target = workspaceId ?? this.currentWorkspaceId(workspace) ?? this.recentWorkspace(workspace, sessions)
      let navigation: AbortSignal | undefined
      if (target === undefined && this.catalogsCanProvideWorkspace(workspace, sessions)) {
        navigation = this.beginNavigation(manualStart)
        if (!await this.waitForCatalogsReady(navigation)) return undefined
        if (this.manualStart !== manualStart) return undefined
        workspace = this.workspaces.list.getSnapshot()
        sessions = this.sessions.list.getSnapshot()
        target = workspaceId ?? this.currentWorkspaceId(workspace) ?? this.recentWorkspace(workspace, sessions)
      }
      if (target === undefined && draftOptions !== undefined) {
        const message = this.ctx.locale.bind('workspace')('draft.workspaceRequired')
        this.notify({ kind: 'createFailed', message })
        throw new Error(message)
      }
      navigation ??= this.beginNavigation(manualStart)
      const superseded = (signal: AbortSignal): boolean => signal.aborted || this.manualStart !== manualStart
      if (superseded(navigation)) return undefined

      let sessionId: SessionId
      try {
        sessionId = target === undefined
          ? await this.connectScratch()
          : await this.createFreshInWorkspace(target, agentPreset)
      } catch (error: unknown) {
        if (!navigation.aborted) this.notify({ kind: 'createFailed', message: creationFailureMessage(error) })
        throw error
      }
      if (navigation.aborted || this.manualStart !== manualStart) return undefined

      const beforeOpen = draftOptions === undefined ? undefined : (id: SessionId): void => {
        const binding = this.sessions.binding(id)
        if (binding === undefined) this.draftPreparationFailed()
        this.prepareDraft(binding, draftOptions)
      }
      return this.replaceMain(sessionId, navigation, 'reveal', beforeOpen) ? sessionId : undefined
    } finally {
      this.finishManualStart(manualStart)
    }
  }

  private async createFreshInWorkspace(
    workspaceId: WorkspaceId,
    agentPreset: string | undefined,
  ): Promise<SessionId> {
    const workspace = this.workspaces.list.getSnapshot().items
      .find(item => item.workspaceId === workspaceId)
    if (workspace === undefined) throw new Error(`uiWorkspace.connectWorkspace: unknown workspace ${workspaceId}`)
    return this.createNamed({
      workspaceId,
      ...(agentPreset === undefined ? {} : { agentPreset }),
    })
  }

  private currentWorkspaceId(workspaces: WorkspaceSnapshot): WorkspaceId | undefined {
    const current = this.mainReference?.sessionId
    return current === undefined
      ? undefined
      : workspaces.items.find(item => item.sessionIds.includes(current))?.workspaceId
  }

  private recentWorkspace(workspaces: WorkspaceSnapshot, sessions: SessionListState): WorkspaceId | undefined {
    return workspaces.phase === 'ready' && sessions.phase === 'ready'
      ? recentWorkspace(workspaces.items, sessions.byId)
      : undefined
  }

  private catalogsCanProvideWorkspace(workspaces: WorkspaceSnapshot, sessions: SessionListState): boolean {
    return workspaces.phase !== 'ready' || (workspaces.items.length > 0 && sessions.phase !== 'ready')
  }

  private waitForCatalogsReady(navigation: AbortSignal): Promise<boolean> {
    if (navigation.aborted) return Promise.resolve(false)
    return new Promise((resolve) => {
      let settled = false
      const disposers = new Set<() => void>()
      const finish = (ready: boolean): void => {
        if (settled) return
        settled = true
        for (const dispose of [...disposers]) dispose()
        disposers.clear()
        navigation.removeEventListener('abort', onAbort)
        resolve(ready)
      }
      const check = (): void => {
        const workspaces = this.workspaces.list.getSnapshot()
        const sessions = this.sessions.list.getSnapshot()
        if (!this.catalogsCanProvideWorkspace(workspaces, sessions)) finish(true)
      }
      const onAbort = (): void => { finish(false) }
      disposers.add(this.workspaces.list.subscribe(check))
      disposers.add(this.sessions.list.subscribe(check))
      navigation.addEventListener('abort', onAbort, { once: true })
      check()
    })
  }

  private beginManualStart(): object {
    const request = {}
    this.manualStart = request
    this.manualStartEpoch++
    return request
  }

  private finishManualStart(request: object): void {
    if (this.manualStart !== request) return
    this.manualStart = undefined
    queueMicrotask(() => { this.reconcileStartup?.() })
  }

  private beginNavigation(manualStart: object): AbortSignal {
    const navigation = AbortSignal.any([this.ctx.layout.beginNavigation(), this.lifetime.signal])
    navigation.addEventListener('abort', () => { this.finishManualStart(manualStart) }, { once: true })
    return navigation
  }

  private startWhenCatalogsReady(options: StartSessionOptions | undefined, manualStart: object): void {
    const navigation = this.beginNavigation(manualStart)
    const disposers = new Set<() => void>()
    const stop = (): void => {
      for (const dispose of [...disposers]) dispose()
      disposers.clear()
      navigation.removeEventListener('abort', stop)
    }
    const resume = (): void => {
      const workspace = this.workspaces.list.getSnapshot()
      const sessions = this.sessions.list.getSnapshot()
      if (workspace.phase !== 'ready' || (workspace.items.length > 0 && sessions.phase !== 'ready')) return
      stop()
      if (!navigation.aborted) this.startSession(undefined, options)
    }
    disposers.add(this.workspaces.list.subscribe(resume))
    disposers.add(this.sessions.list.subscribe(resume))
    navigation.addEventListener('abort', stop, { once: true })
    resume()
  }

  /**
   * @param manualStart - token of the start this call belongs to, defaulting to one begun here;
   * this call finishes it either way.
   */
  startScratchSession(manualStart = this.beginManualStart()): void {
    const opening = this.openScratchSession(manualStart)
    void opening.then(
      () => { this.finishManualStart(manualStart) },
      () => { this.finishManualStart(manualStart) },
    )
    void opening.catch(
      (reason: unknown) => { console.warn('scratch session failed:', reason) },
    )
  }

  private async openScratchSession(manualStart: object): Promise<void> {
    const navigation = this.beginNavigation(manualStart)
    let sessionId: SessionId
    try {
      sessionId = await this.connectScratch()
    } catch (error: unknown) {
      if (!navigation.aborted) this.notify({ kind: 'createFailed', message: creationFailureMessage(error) })
      throw error
    }
    if (navigation.aborted) return
    this.replaceMain(sessionId, navigation, 'reveal')
  }

  private prepareDraft(binding: SessionBinding, options: DraftInitializationOptions): void {
    const conversation = this.ctx.get('conversation')
    if (conversation === undefined) this.draftPreparationFailed()
    if (conversation.input.requestDraftInitialization(binding, options) === 'blocked') this.draftPreparationFailed()
  }

  private draftPreparationFailed(): never {
    const message = this.ctx.locale.bind('workspace')('draft.initializationFailed')
    this.notify({ kind: 'createFailed', message })
    throw new Error(message)
  }

  async archiveSession(sessionId: SessionId, options: { readonly stopActivity?: boolean } = {}): Promise<void> {
    await this.workspaces.archiveSession(sessionId, options)
    if (this.mainReference?.sessionId === sessionId) this.clearMain()
  }

  async unarchiveSession(sessionId: SessionId): Promise<void> {
    await this.workspaces.unarchiveSession(sessionId)
  }

  async archiveAllSessions(workspaceId: WorkspaceId): Promise<readonly SessionId[]> {
    const archived = await this.workspaces.archiveAllSessions(workspaceId)
    const current = this.mainReference?.sessionId
    if (current !== undefined && archived.includes(current)) this.clearMain()
    return archived
  }

  async pinSession(sessionId: SessionId): Promise<void> {
    await this.workspaces.pinSession(sessionId)
    const { items, pinnedSessionIds, archivedSessionIds } = this.workspaces.list.getSnapshot()
    this.view.pinSessionOrder(
      sessionId,
      pinOrderAccounts(items, sessionId),
      pinOrderSource(items, this.sessions.list.getSnapshot(), { pinnedSessionIds, archivedSessionIds }),
    )
  }

  /** Keep a fork beside its source in each manually ordered account. */
  private placeFork(childId: SessionId, sourceId: SessionId): void {
    const { items, pinnedSessionIds, archivedSessionIds } = this.workspaces.list.getSnapshot()
    this.view.placeForkOrder(
      childId, sourceId, pinOrderAccounts(items, sourceId),
      pinOrderSource(items, this.sessions.list.getSnapshot(), { pinnedSessionIds, archivedSessionIds }),
    )
  }

  async unpinSession(sessionId: SessionId): Promise<void> {
    await this.workspaces.unpinSession(sessionId)
  }

  async pickDirectory(): Promise<string | null> {
    const result = await this.requireDirectoryPicker().pick()
    if (!result.ok) throw new Error(`directory picker failed: ${result.error.message}`)
    return result.value
  }

  async listDirectory(path?: string, signal?: AbortSignal): Promise<DirectoryListing> {
    const result = await this.requireDirectoryPicker().list(path, signal)
    if (!result.ok) throw new DirectoryBrowseError(result.error)
    return result.value
  }

  async createDirectory(path: string, name: string): Promise<string> {
    const result = await this.requireDirectoryPicker().createDirectory(path, name)
    if (!result.ok) throw new DirectoryBrowseError(result.error)
    return result.value
  }

  private requireDirectoryPicker(): ClientRemote['directoryPicker'] {
    // Generated `remote.*` namespaces are not keys of the Context service map,
    // so this optional lookup carries the face the method already returns.
    const provided = this.ctx.get('remote.directoryPicker') as ClientRemote['directoryPicker'] | undefined
    const directoryPicker = this.directoryPicker ?? provided
    if (directoryPicker === undefined) {
      throw new Error('directory picker is unavailable in this composition')
    }
    return directoryPicker
  }

  whenAccess(workspaceId: WorkspaceId, action: RemoteEndpoint, callback: () => AccessEffect): () => void {
    // `ctx.get` traces the service to the caller's Context, which then owns the controller.
    const access = this.ctx.get('remoteAccess')
    /* v8 ignore next -- this plugin injects remoteAccess, so the service is active while uiWorkspace is reachable. */
    if (access === undefined) throw new Error('ui-workspace: whenAccess requires the remoteAccess service')
    return access.whenResourceAccess('workspace', workspaceId, action, callback)
  }

  private watchNavigation(): () => void {
    let initial: 'waiting' | 'connecting' | 'done' = 'waiting'
    const reconcile = (): void => {
      if (this.lifetime.signal.aborted) return
      if (this.clearArchivedCurrent()) return
      if (initial !== 'waiting' || this.restorationNavigation?.aborted === true) return
      if (this.manualStart !== undefined) return
      const workspace = this.workspaces.list.getSnapshot()
      const sessions = this.sessions.list.getSnapshot()
      if (workspace.phase !== 'ready' || sessions.phase !== 'ready') return
      if (this.mainReference !== undefined) {
        initial = 'done'
        return
      }
      initial = 'connecting'
      const epoch = this.manualStartEpoch
      void this.restoreSelection(workspace, sessions).then(
        () => {
          initial = epoch === this.manualStartEpoch ? 'done' : 'waiting'
          if (initial === 'waiting') queueMicrotask(reconcile)
        },
        (reason: unknown) => {
          if (this.lifetime.signal.aborted) return
          initial = 'waiting'
          console.warn('initial Session restoration failed:', reason)
        },
      )
    }

    const disposeWorkspaces = this.workspaces.list.subscribe(reconcile)
    const disposeSessions = this.sessions.list.subscribe(reconcile)
    this.reconcileStartup = reconcile
    reconcile()
    return () => {
      this.reconcileStartup = undefined
      this.lifetime.abort()
      disposeSessions()
      disposeWorkspaces()
    }
  }

  private async restoreSelection(workspaces: WorkspaceSnapshot, sessions: SessionListState): Promise<void> {
    const saved = this.selection.getSnapshot()
    if (saved.subagentAddress !== undefined) {
      this.replaceMain(saved.subagentAddress, this.lifetime.signal, 'preserve')
      return
    }
    const summary = saved.sessionId === undefined ? undefined : sessions.byId[saved.sessionId]
    const workspace = summary === undefined ? undefined
      : workspaces.items.find(item => item.sessionIds.includes(summary.id))
    if (summary !== undefined && (!summary.blank || workspace === undefined)) {
      this.replaceMain(summary.id, this.lifetime.signal, 'preserve')
      return
    }
    const navigation = AbortSignal.any([this.ctx.layout.beginNavigation(), this.lifetime.signal])
    this.restorationNavigation = navigation
    let sessionId: SessionId | undefined
    if (summary !== undefined && workspace !== undefined && summary.cwd === workspace.path
      && !workspaces.archivedSessionIds.includes(summary.id)) {
      sessionId = await this.restoreBlank(workspace.workspaceId, summary.id)
    }
    let target = workspace?.workspaceId ?? recentWorkspace(workspaces.items, sessions.byId)
    if (target === undefined && workspaces.items.length === 0 && sessions.ids.length === 0) {
      const prepared = await this.initializeDefaultWorkspace(navigation)
      if (navigation.aborted) return
      target = prepared?.workspaceId
    }
    if (sessionId === undefined && target !== undefined) sessionId = await this.connectWorkspace(target)
    if (sessionId === undefined && target === undefined && !navigation.aborted && this.autoStartScratch?.getSnapshot() === true) {
      const workspaceSessions = new Set(workspaces.items.flatMap(item => item.sessionIds))
      const reusableScratch = sessions.ids.find((id) => {
        const candidate = sessions.byId[id]
        return candidate !== undefined && candidate.blank
          && !workspaces.archivedSessionIds.includes(id)
          && !workspaceSessions.has(id)
      })
      sessionId = reusableScratch ?? await this.connectScratch()
    }
    if (sessionId !== undefined && !navigation.aborted) {
      this.replaceMain(sessionId, navigation, 'preserve')
    }
  }

  private async initializeDefaultWorkspace(signal: AbortSignal): Promise<WorkspaceView | undefined> {
    try {
      return await this.workspaces.initializeDefault(signal)
    } catch (_error: unknown) {
      if (!signal.aborted) this.notify({ kind: 'defaultWorkspaceFailed' })
      return undefined
    }
  }

  /** @returns true when an archived current selection was cleared. */
  private clearArchivedCurrent(): boolean {
    const current = this.mainReference?.sessionId
    if (current === undefined
      || !this.workspaces.list.getSnapshot().archivedSessionIds.includes(current)) return false
    this.clearMain()
    return true
  }

  private clearMain(): void {
    const previous = this.mainReference
    this.mainReference = undefined
    this.selection.set({})
    this.recentViews.show(undefined)
    previous?.release()
    this.ctx.layout.selectPanel(null)
  }

  private replaceMain(
    target: SessionTarget,
    signal: AbortSignal,
    panel: 'reveal' | 'preserve',
    beforeOpen?: (sessionId: SessionId) => void,
  ): boolean {
    signal.throwIfAborted()
    const reference = this.sessions.retain(target, { source: 'mainView', facets: { conversation: true } })
    try {
      signal.throwIfAborted()
      beforeOpen?.(reference.sessionId)
      if (signal.aborted) {
        reference.release()
        return false
      }
      const subagentAddress = typeof target === 'string'
        ? this.sessions.subagentAddress(reference.sessionId)
        : target
      this.selection.set({
        sessionId: reference.sessionId,
        ...(subagentAddress === undefined ? {} : { subagentAddress }),
      })
    } catch (error: unknown) {
      reference.release()
      throw error
    }
    const previous = this.mainReference
    this.mainReference = reference
    // Both main references are held here, so the previous Session moves to the recent views without a gap.
    this.recentViews.show(reference.sessionId)
    previous?.release()
    if (panel === 'reveal') this.ctx.layout.selectPanel(null)
    return true
  }

}

/**
 * `error` as the Session Controller's creation failure, or undefined when it
 * is not one. Client plugin bundles do not share error-class identity, so the
 * name decides.
 */
function sessionCreateErrorOf(error: unknown): SessionCreateError | undefined {
  return error instanceof Error && error.name === 'SessionCreateError' ? error as SessionCreateError : undefined
}

/**
 * The words a failed Session creation is reported in: a Host refusal keeps its
 * stable code and message; any other failure keeps its own message.
 */
function creationFailureMessage(error: unknown): string {
  const refused = sessionCreateErrorOf(error)
  if (refused !== undefined) return `${refused.rpcError.code}: ${refused.rpcError.message}`
  return error instanceof Error ? error.message : String(error)
}

/** Stable tie-breaking follows Host Workspace order. */
function recentWorkspace(
  workspaces: readonly WorkspaceView[],
  sessions: SessionListState['byId'],
): WorkspaceId | undefined {
  let selected: WorkspaceId | undefined
  let selectedTime = Number.NEGATIVE_INFINITY
  for (const workspace of workspaces) {
    let latest = Number.NEGATIVE_INFINITY
    for (const sessionId of workspace.sessionIds) {
      const session = sessions[sessionId]
      if (session !== undefined) latest = Math.max(latest, session.updatedAt)
    }
    if (latest === Number.NEGATIVE_INFINITY) latest = Date.parse(workspace.createdAt)
    if (selected === undefined || latest > selectedTime) {
      selected = workspace.workspaceId
      selectedTime = latest
    }
  }
  return selected
}

export { UiWorkspaceService }
