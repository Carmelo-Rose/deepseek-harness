/** Workspace command implementation and stable Remote failure mapping. */

import type { Context } from '@deepseek-ai/cordis'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { WorkspaceId } from '@deepseek-ai/dsh-workspace/types'
import type { Workspace } from '@deepseek-ai/dsh-workspace'
import { ManagedWorkspaceError } from '@deepseek-ai/dsh-managed-workspaces'
import {
  WorkspaceActiveSessionError,
  WorkspaceActiveSessionsError,
  WorkspaceArchivedSessionPinError,
  WorkspaceMoveInvalidError,
  WorkspaceMoveTargetError,
  WorkspaceOrderInvalidError,
  WorkspaceUnknownSessionError,
} from '@deepseek-ai/dsh-workspace'
import { errorMessage } from '@deepseek-ai/dsh-error'
import { RemoteError, remoteErrorOf } from '@deepseek-ai/dsh-typert-protocol'
import { workspaceView } from './feed.ts'
import type {
  WorkspaceArchiveSessionRequest,
  WorkspaceArchiveValue,
  WorkspaceArchiveAllSessionsRequest,
  WorkspaceArchiveAllSessionsValue,
  WorkspaceCreateRequest,
  WorkspaceCreateValue,
  WorkspaceDeleteRequest,
  WorkspaceDeleteValue,
  WorkspaceInsertBeforeRequest,
  WorkspaceInsertSessionBeforeRequest,
  WorkspaceMoveSessionRequest,
  WorkspaceMoveSessionValue,
  WorkspaceOrderValue,
  WorkspacePinSessionRequest,
  WorkspacePinValue,
  WorkspaceRenameRequest,
  WorkspaceUnarchiveSessionRequest,
  WorkspaceUngroupSessionRequest,
  WorkspaceUnpinSessionRequest,
  WorkspaceValue,
  ManagedWorkspaceCreateRequest,
  ManagedWorkspaceCreateValue,
  ManagedWorkspaceAdoptRequest,
  ManagedWorkspaceAdoptValue,
  ManagedWorkspaceCandidatesValue,
} from './types.ts'

/** Implements Workspace mutations against the authoritative registry. */
export class WorkspaceCommands {
  private operationTail = Promise.resolve()

  /** @param ctx - Host context containing the Workspace registry. */
  constructor(private readonly ctx: Context) {}

  /**
   * Create or resolve one Workspace over an existing directory.
   * @param request - directory path to register.
   * @returns the Workspace and whether this call created it.
   */
  create(request: WorkspaceCreateRequest): Promise<WorkspaceCreateValue> {
    return this.enqueue(async () => {
      if (this.ctx.get('managedWorkspaces') !== undefined) {
        throw new RemoteError(
          'managed-workspace-required',
          'This deployment accepts only managed workspace creation and adoption',
          {},
        )
      }
      try {
        const existing = await this.ctx.workspaceRegistry.resolveByPath(request.path)
        if (existing !== undefined) {
          return { workspace: workspaceView(existing), created: false }
        }
        const workspace = await this.ctx.workspaceRegistry.create(request.path)
        return { workspace: workspaceView(workspace), created: true }
      } catch (error) {
        if (remoteErrorOf(error) !== undefined) throw error
        throw new RemoteError(
          'workspace/invalid-path',
          `cannot create a Workspace at "${request.path}": ${errorMessage(error)}`,
          { path: request.path },
          { cause: error },
        )
      }
    })
  }

  /**
   * List candidates from the composed managed provider.
   * @returns the current candidate list.
   */
  async listManagedCandidates(): Promise<ManagedWorkspaceCandidatesValue> {
    try {
      return { candidates: [...await this.requireManaged().listCandidates()] }
    } catch (error) {
      throw mapManagedError(error)
    }
  }

  /**
   * Create one managed workspace and project it onto the Remote result.
   * @param request - requested display name.
   * @returns the created Workspace projection.
   */
  createManaged(request: ManagedWorkspaceCreateRequest): Promise<ManagedWorkspaceCreateValue> {
    return this.enqueue(async () => {
      try {
        const workspace = await this.requireManaged().create(request.name)
        return { workspace: workspaceView(workspace), created: true }
      } catch (error) {
        throw mapManagedError(error)
      }
    })
  }

  /**
   * Adopt one provider-issued candidate and project it onto the Remote result.
   * @param request - provider-issued candidate identity.
   * @returns the adopted Workspace projection.
   */
  adoptManaged(request: ManagedWorkspaceAdoptRequest): Promise<ManagedWorkspaceAdoptValue> {
    return this.enqueue(async () => {
      try {
        const workspace = await this.requireManaged().adopt(request.candidateId)
        return { workspace: workspaceView(workspace), created: true }
      } catch (error) {
        throw mapManagedError(error)
      }
    })
  }

  /**
   * Rename one Workspace after serializing title ownership checks.
   * @param request - Workspace identity and proposed title.
   * @returns the updated Workspace projection.
   */
  rename(request: WorkspaceRenameRequest): Promise<WorkspaceValue> {
    const title = request.title.trim()
    if (title === '') {
      return Promise.reject(new RemoteError('gateway/bad-request', 'Workspace rename requires a non-blank title', {}))
    }
    return this.enqueue(async () => {
      const workspace = this.requireWorkspace(request.workspaceId)
      if (title !== workspace.title) {
        if (this.ctx.workspaceRegistry.list().some(candidate =>
          candidate.id !== workspace.id && candidate.title === title)) {
          throw new RemoteError(
            'workspace/name-conflict',
            `Workspace name '${title}' is already in use`,
            { name: title },
          )
        }
        await workspace.setTitle(title)
      }
      return { workspace: workspaceView(workspace) }
    })
  }

  /**
   * Remove one Workspace through the active deployment's deletion policy.
   * @param request - Workspace identity to remove.
   * @returns deletion confirmation.
   */
  delete(request: WorkspaceDeleteRequest): Promise<WorkspaceDeleteValue> {
    return this.enqueue(async () => {
      const managed = this.ctx.get('managedWorkspaces')
      if (managed !== undefined) {
        try {
          await managed.retire(brandString<WorkspaceId>(request.workspaceId))
          return { deleted: true }
        } catch (error) {
          throw mapManagedError(error, 'workspace-retire-failed', { workspaceId: request.workspaceId })
        }
      }
      if (!await this.ctx.workspaceRegistry.delete(brandString<WorkspaceId>(request.workspaceId))) {
        throw workspaceNotFound(request.workspaceId)
      }
      return { deleted: true }
    })
  }

  private requireManaged() {
    const managed = this.ctx.get('managedWorkspaces')
    if (managed === undefined) {
      throw new RemoteError('managed-workspace-unavailable', 'This deployment has no managed workspace provider', {})
    }
    return managed
  }

  /**
   * Move one Workspace within the durable registry order.
   * @param request - moved Workspace and optional anchor.
   * @returns the complete resulting Workspace order.
   */
  async insertBefore(request: WorkspaceInsertBeforeRequest): Promise<WorkspaceOrderValue> {
    try {
      const workspaceIds = await this.ctx.workspaceRegistry.insertBefore(
        brandString<WorkspaceId>(request.workspaceId),
        request.beforeWorkspaceId === undefined
          ? undefined
          : brandString<WorkspaceId>(request.beforeWorkspaceId),
      )
      return { workspaceIds: [...workspaceIds] }
    } catch (error) {
      if (!(error instanceof WorkspaceOrderInvalidError)) throw error
      throw workspaceNotFound(error.workspaceId)
    }
  }

  /**
   * File one known Session under a Workspace by hand. The Session's header and
   * working directory stay as they are; only grouping changes, so the Session
   * may be live. The reply carries every Workspace whose Session list changed
   * so a client never shows the Session in two groups while pushes catch up.
   * @param request - Target Workspace, Session, and optional anchor identities.
   * @returns the target Workspace projection followed by each Workspace the Session left.
   */
  async moveSession(request: WorkspaceMoveSessionRequest): Promise<WorkspaceMoveSessionValue> {
    const target = this.requireWorkspace(request.workspaceId)
    const registry = this.ctx.workspaceRegistry
    const sources = registry.list().filter(workspace =>
      workspace.id !== target.id
      && registry.accountedSessionIds(workspace.id)?.includes(request.sessionId) === true)
    try {
      await registry.moveSession(request.sessionId, target.id, request.beforeSessionId)
    } catch (error) {
      if (error instanceof WorkspaceUnknownSessionError) {
        throw new RemoteError('session/not-found', error.message, { sessionId: request.sessionId }, { cause: error })
      }
      if (error instanceof WorkspaceMoveTargetError) throw workspaceNotFound(request.workspaceId)
      if (!(error instanceof WorkspaceMoveInvalidError)) throw error
      throw moveInvalid(request, error)
    }
    return { workspaces: [target, ...sources].map(workspaceView) }
  }

  /**
   * File one known Session under no Workspace by hand. The Session's header and
   * working directory stay as they are; only grouping changes, so the Session
   * may be live. The reply carries every Workspace the Session left so a
   * client never shows it in two places while pushes catch up.
   * @param request - Session identity to ungroup.
   * @returns each Workspace whose Session list lost the Session; empty when it was already ungrouped.
   */
  async ungroupSession(request: WorkspaceUngroupSessionRequest): Promise<WorkspaceMoveSessionValue> {
    const registry = this.ctx.workspaceRegistry
    const sources = registry.list().filter(workspace =>
      registry.accountedSessionIds(workspace.id)?.includes(request.sessionId) === true)
    try {
      await registry.ungroupSession(request.sessionId)
    } catch (error) {
      if (error instanceof WorkspaceUnknownSessionError) {
        throw new RemoteError('session/not-found', error.message, { sessionId: request.sessionId }, { cause: error })
      }
      throw error
    }
    return { workspaces: sources.map(workspaceView) }
  }

  /**
   * Move one accounted Session within a Workspace's manual order.
   * @param request - Workspace, Session, and optional anchor identities.
   * @returns the updated Workspace projection.
   */
  async insertSessionBefore(request: WorkspaceInsertSessionBeforeRequest): Promise<WorkspaceValue> {
    const workspace = this.requireWorkspace(request.workspaceId)
    try {
      await workspace.insertSessionBefore(request.sessionId, request.beforeSessionId)
    } catch (error) {
      if (!(error instanceof WorkspaceMoveInvalidError)) throw error
      throw moveInvalid(request, error)
    }
    return { workspace: workspaceView(workspace) }
  }

  /**
   * Add one known Session to the registry-global archive set. Without
   * `stopActivity` a Session with running work is refused as
   * `workspace/session-active` with the activity the registry's providers
   * reported; with it, the providers stop that work first.
   * @param request - Session identity to archive and whether to stop its work.
   * @returns the complete resulting archive set.
   */
  async archiveSession(request: WorkspaceArchiveSessionRequest): Promise<WorkspaceArchiveValue> {
    try {
      await this.ctx.workspaceRegistry.archiveSession(
        request.sessionId,
        request.stopActivity === true ? { stopActivity: true } : {},
      )
    } catch (error) {
      if (error instanceof WorkspaceUnknownSessionError) {
        throw new RemoteError('session/not-found', error.message, { sessionId: request.sessionId }, { cause: error })
      }
      if (error instanceof WorkspaceActiveSessionError) {
        throw new RemoteError(
          'workspace/session-active',
          error.message,
          { sessionId: request.sessionId, activity: error.activity },
          { cause: error },
        )
      }
      throw error
    }
    return { archivedSessionIds: [...this.ctx.workspaceRegistry.archivedSessionIds] }
  }

  /**
   * Archive every unarchived Session one Workspace accounts. When any of them
   * has running work the call is refused as `workspace/sessions-active`
   * without a write, naming every active Session.
   * @param request - Workspace identity.
   * @returns the complete resulting archive set and the Sessions this call archived.
   */
  async archiveAllSessions(
    request: WorkspaceArchiveAllSessionsRequest,
  ): Promise<WorkspaceArchiveAllSessionsValue> {
    let archived: readonly SessionId[] | undefined
    try {
      archived = await this.ctx.workspaceRegistry.archiveAllSessions(
        brandString<WorkspaceId>(request.workspaceId),
      )
    } catch (error) {
      if (!(error instanceof WorkspaceActiveSessionsError)) throw error
      throw new RemoteError(
        'workspace/sessions-active',
        error.message,
        { workspaceId: request.workspaceId, sessions: error.sessions },
        { cause: error },
      )
    }
    if (archived === undefined) throw workspaceNotFound(request.workspaceId)
    return {
      archivedSessionIds: [...this.ctx.workspaceRegistry.archivedSessionIds],
      newlyArchivedSessionIds: [...archived],
    }
  }

  /**
   * Drop one Session from the registry-global archive set. An id that is not
   * archived is not an error: the call is idempotent, so a lost race with
   * another surface resolves as a no-op.
   * @param request - Session identity to unarchive.
   * @returns the complete resulting archive set.
   */
  async unarchiveSession(request: WorkspaceUnarchiveSessionRequest): Promise<WorkspaceArchiveValue> {
    await this.ctx.workspaceRegistry.unarchiveSession(request.sessionId)
    return { archivedSessionIds: [...this.ctx.workspaceRegistry.archivedSessionIds] }
  }

  /**
   * Add one known unarchived Session to the registry-global pin set.
   * @param request - Session identity to pin.
   * @returns the complete resulting pin set, most recently pinned first.
   */
  async pinSession(request: WorkspacePinSessionRequest): Promise<WorkspacePinValue> {
    try {
      await this.ctx.workspaceRegistry.pinSession(request.sessionId)
    } catch (error) {
      if (error instanceof WorkspaceUnknownSessionError) {
        throw new RemoteError('session/not-found', error.message, { sessionId: request.sessionId }, { cause: error })
      }
      if (error instanceof WorkspaceArchivedSessionPinError) {
        throw new RemoteError('gateway/bad-request', error.message, {}, { cause: error })
      }
      throw error
    }
    return { pinnedSessionIds: [...this.ctx.workspaceRegistry.pinnedSessionIds] }
  }

  /**
   * Drop one Session from the registry-global pin set. An id that is not
   * pinned is not an error: the call is idempotent, so a lost race with
   * another surface resolves as a no-op.
   * @param request - Session identity to unpin.
   * @returns the complete resulting pin set, most recently pinned first.
   */
  async unpinSession(request: WorkspaceUnpinSessionRequest): Promise<WorkspacePinValue> {
    await this.ctx.workspaceRegistry.unpinSession(request.sessionId)
    return { pinnedSessionIds: [...this.ctx.workspaceRegistry.pinnedSessionIds] }
  }

  private requireWorkspace(workspaceId: WorkspaceId): Workspace {
    const workspace = this.ctx.workspaceRegistry.get(brandString<WorkspaceId>(workspaceId))
    if (workspace === undefined) throw workspaceNotFound(workspaceId)
    return workspace
  }

  private enqueue<T>(operation: () => Promise<T>): Promise<T> {
    const result = this.operationTail.then(operation)
    this.operationTail = result.then(() => undefined, () => undefined)
    return result
  }
}

function workspaceNotFound(workspaceId: WorkspaceId): RemoteError<'workspace/not-found'> {
  return new RemoteError(
    'workspace/not-found',
    `Workspace "${workspaceId}" not found`,
    { workspaceId },
  )
}

/**
 * Build the `workspace/move-invalid` failure for one rejected manual-order request,
 * carrying exactly the identities that request named.
 * @param request - Workspace, Session, and optional anchor identities.
 * @param error - Registry rejection whose message is shown to the caller.
 * @returns the Remote failure with the request identities as details.
 */
function moveInvalid(
  request: WorkspaceMoveSessionRequest | WorkspaceInsertSessionBeforeRequest,
  error: WorkspaceMoveInvalidError,
): RemoteError<'workspace/move-invalid'> {
  return new RemoteError(
    'workspace/move-invalid',
    error.message,
    {
      workspaceId: request.workspaceId,
      sessionId: request.sessionId,
      ...request.beforeSessionId === undefined
        ? {}
        : { beforeSessionId: request.beforeSessionId },
    },
    { cause: error },
  )
}

function mapManagedError(
  error: unknown,
  fallbackCode: 'managed-workspace-unavailable' | 'workspace-retire-failed' = 'managed-workspace-unavailable',
  details: object = {},
): RemoteError {
  const remote = remoteErrorOf(error)
  if (remote !== undefined) return remote
  if (error instanceof ManagedWorkspaceError) {
    return new RemoteError(error.code, error.message, error.details, { cause: error })
  }
  return new RemoteError(fallbackCode, errorMessage(error), details, { cause: error })
}
