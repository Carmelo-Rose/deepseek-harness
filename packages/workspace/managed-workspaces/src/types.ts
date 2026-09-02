/** Browser-safe managed-workspace identities and projections. @module @deepseek-ai/dsh-managed-workspaces/types */

import type { Branded } from '@deepseek-ai/dsh-brand'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { Workspace, WorkspaceId } from '@deepseek-ai/dsh-workspace/types'

/** Opaque identifier for one currently adoptable first-level directory. */
export type ManagedWorkspaceCandidateId = Branded<'ManagedWorkspaceCandidateId'>

/** One unregistered directory offered by the managed provider. */
export interface ManagedWorkspaceCandidate {
  readonly candidateId: ManagedWorkspaceCandidateId
  readonly name: string
}

/** Durable retirement receipt used by Host commands and recovery tests. */
export interface ManagedWorkspaceRetireResult {
  readonly workspaceId: WorkspaceId
  readonly sessionIds: readonly SessionId[]
}

/** Managed-workspace service contract implemented by a deployment provider. */
export interface ManagedWorkspaceOperations {
  /** List unregistered real directories directly below the workspace root. */
  listCandidates(): Promise<readonly ManagedWorkspaceCandidate[]>
  /** Create and register one empty workspace from a display name. */
  create(name: string): Promise<Workspace>
  /** Register one candidate returned by {@link listCandidates}. */
  adopt(candidateId: ManagedWorkspaceCandidateId): Promise<Workspace>
  /** Allocate the stable scratch directory for one Session. */
  scratch(sessionId: SessionId): Promise<string>
  /** Move, archive, and unregister one workspace through the retirement journal. */
  retire(workspaceId: WorkspaceId): Promise<ManagedWorkspaceRetireResult>
}
