/** Service Definition for deployment-owned managed workspaces. @module @deepseek-ai/dsh-managed-workspaces */

import { Context, Service } from '@deepseek-ai/cordis'
import type { ManagedWorkspaceOperations } from './types.ts'

export type * from './types.ts'

/** Stable business error codes produced by managed workspace providers. */
export type ManagedWorkspaceErrorCode =
  | 'workspace-name-invalid'
  | 'workspace-name-conflict'
  | 'workspace-candidate-not-found'
  | 'workspace-path-outside-root'
  | 'workspace-in-use'
  | 'workspace-retire-failed'

/** Provider failure with a Remote-safe code and details. */
export class ManagedWorkspaceError extends /* plain-error: package-local error class; no coded public contract. */ Error {
  /**
   * @param code - Stable business code.
   * @param details - JSON-safe error details.
   * @param message - Operator-facing diagnostic.
   */
  constructor(
    readonly code: ManagedWorkspaceErrorCode,
    readonly details: Readonly<Record<string, unknown>>,
    message: string,
  ) {
    super(message)
    this.name = 'ManagedWorkspaceError'
  }
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    managedWorkspaces: ManagedWorkspaces
  }
}

/** One deployment's managed-workspace provider. */
export abstract class ManagedWorkspaces extends Service implements ManagedWorkspaceOperations {
  constructor(ctx: Context) {
    super(ctx, 'managedWorkspaces')
  }

  /**
   * List unregistered real directories directly below the workspace root.
   * @returns the current adoptable candidate directories.
   */
  abstract listCandidates(): ReturnType<ManagedWorkspaceOperations['listCandidates']>

  /**
   * Create and register one empty workspace from a display name.
   * @param name - requested managed workspace display name.
   * @returns the created and registered Workspace.
   */
  abstract create(name: string): ReturnType<ManagedWorkspaceOperations['create']>

  /**
   * Register one candidate returned by {@link listCandidates}.
   * @param candidateId - identity of the candidate to adopt.
   * @returns the adopted Workspace.
   */
  abstract adopt(candidateId: Parameters<ManagedWorkspaceOperations['adopt']>[0]): ReturnType<ManagedWorkspaceOperations['adopt']>

  /**
   * Allocate the stable scratch directory for one Session.
   * @param sessionId - Session identity needing scratch storage.
   * @returns the allocated scratch directory path.
   */
  abstract scratch(sessionId: Parameters<ManagedWorkspaceOperations['scratch']>[0]): ReturnType<ManagedWorkspaceOperations['scratch']>

  /**
   * Move, archive, and unregister one workspace through the retirement journal.
   * @param workspaceId - Workspace identity to retire.
   * @returns the retirement receipt.
   */
  abstract retire(workspaceId: Parameters<ManagedWorkspaceOperations['retire']>[0]): ReturnType<ManagedWorkspaceOperations['retire']>
}

export default ManagedWorkspaces
