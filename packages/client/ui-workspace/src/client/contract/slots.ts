/**
 * ui-workspace contracts. Two registrations share this package:
 *
 * - WorkspaceBrowser fills the sidebar shell's `sidebar.workspaces` hole —
 *   the whole browsing region (section header, search, grouped/flat session
 *   list, workspace dialogs). It registers this package's viewing store and
 *   consumes the shell's two-fact owner share (wide / expandSidebar).
 * - WorkspacePicker fills the conversation empty-state hole (menu + error
 *   dialog shared with the browser).
 *
 * Each registration also declares one **workspace-add flow hole** (`single`
 * kind): the slot a composed flow package's client half fills. Native and
 * browse flows return a Host path, while managed flows return an already
 * registered Workspace or request a scratch Session. ui-workspace owns the
 * trigger (the "Add workspace…" entry, present only while the hole is
 * occupied), adopts path outcomes, and selects registered outcomes after the
 * Workspace projection refreshes. An unoccupied hole leaves the surface with
 * no add affordance.
 * Two holes exist because the two menu surfaces are independent slot entries
 * and a hole has exactly one declaring entry — they carry the same owner
 * contract and the same occupant.
 */
import type { ConnectionGenerationState } from '@deepseek-ai/dsh-client-connection/client'
import type { HostObservable, PropsHooks, PropsLocale, PropsRenderSlots, PropsRuntime, PropsStore } from '@deepseek-ai/dsh-client-ui-slots'
// Type-only: pull the owner SlotMap merges into programs that resolve the
// runtime shares below.
import type {} from '@deepseek-ai/dsh-client-ui-sidebar/client'
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { SessionSearchResultItem } from '@deepseek-ai/dsh-api-session-controller/client'
import type { WorkspaceId, WorkspaceView } from '@deepseek-ai/dsh-api-workspace-controller/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { createWorkspaceViewStore } from '../stores.ts'

/**
 * Owner share of the workspace-add holes: the complete conversation between
 * the trigger surface and the composed interaction. The occupant reads
 * `open` to run/render its interaction and reports one outcome per open.
 */
export type WorkspaceAddFlowOutcome =
  | { readonly kind: 'workspace'; readonly selection: { readonly kind: 'path'; readonly path: string } }
  | { readonly kind: 'workspace'; readonly selection: { readonly kind: 'registered'; readonly workspaceId: WorkspaceId } }
  | { readonly kind: 'scratch' }

/** Owner conversation for one composed workspace-add interaction. */
export interface WorkspaceAddFlowOwnerProps {
  /** True while a picking interaction is requested; flipping back to false withdraws the request. */
  open: boolean
  /** True while the owner adopts a picked path (`createWorkspace` in flight); occupants disable their commit affordances. */
  busy: boolean
  /** The interaction selected or created a Workspace, or requested a scratch Session. */
  onOutcome: (outcome: WorkspaceAddFlowOutcome) => void
  /** The operator dismissed the interaction; the owner just closes the flow. */
  onCancel: () => void
  /** The interaction itself failed (chooser missing, listing denied); the owner shows its error surface. */
  onError: (message: string) => void
}

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface SlotMap {
    /** Workspace-add flow under the conversation empty-state picker. */
    'conversation.hero.workspace.addFlow': { kind: 'single'; scope: 'root'; owner: WorkspaceAddFlowOwnerProps }
    /** Workspace-add flow under the sidebar browsing region. */
    'sidebar.workspaces.addFlow': { kind: 'single'; scope: 'root'; owner: WorkspaceAddFlowOwnerProps }
  }
}

/** The two workspace-add holes; a flow package registers its component into both. */
export type WorkspaceAddFlowSlotName =
  | 'conversation.hero.workspace.addFlow'
  | 'sidebar.workspaces.addFlow'

/**
 * Workspace-add share both trigger surfaces consume. Occupancy rides the
 * inject face's reserved `hooks` compartment: the renderer binds the source
 * into the `workspaceAddFlow` selector hook, so an empty hole hides the
 * "Add workspace…" entry reactively and the surface withdraws an open
 * flow whose occupant unloaded mid-interaction (nobody is left to cancel).
 */
export type WorkspaceAddingInjected = {
  hooks: {
    /** True while this surface's workspace-add hole is occupied. */
    workspaceAddFlow: HostObservable<boolean>
  }
}

/** Component-side view of the picking share: the bound occupancy selector hook. */
export type WorkspaceAddingHooks = PropsHooks<WorkspaceAddingInjected['hooks']>

/**
 * Browser-private injected share (arrives via the register inject factory).
 * Data reads use the global framework hooks; these are the Host actions the
 * browsing region drives.
 */
export type WorkspaceBrowserInjected = {
  hooks: WorkspaceAddingInjected['hooks'] & {
    /** Current generation's Host description, bound by the slot renderer. */
    connectionGeneration: ConnectionGenerationState
  }
  /**
   * Start a New Session in a Workspace: reuse-or-create its blank session and
   * open it; without an explicit workspace, inherit the current Session
   * Workspace, then the recent Workspace, or clear into the New Session view.
   */
  startSession: (workspaceId?: WorkspaceId) => void
  /** Create and open a Session explicitly outside every Workspace. */
  startScratchSession: () => void
  /** Open a real Session. */
  open: (sessionId: SessionId) => void
  /**
   * Search current visible conversation messages. The Host fixes the result
   * bound; `hasMore` means the query needs narrowing.
   */
  searchSessions: (
    query: string,
    signal: AbortSignal,
  ) => Promise<{ items: readonly SessionSearchResultItem[]; hasMore: boolean }>
  /** Maximum number of merged rows rendered for one search. */
  searchResultLimit: number
  /** Rename a Session (explicit user title; resolves on host acceptance). */
  renameSession: (sessionId: SessionId, title: string) => Promise<void>
  /** Fork a Session at its last completed turn and open the child. */
  forkSession: (sessionId: SessionId) => void
  /** Rename a Host Workspace (rejects on name conflict; resolves on durability). */
  renameWorkspace: (workspaceId: WorkspaceId, title: string) => Promise<void>
  /** Remove a Workspace through the Host deployment's deletion policy. */
  deleteWorkspace: (workspaceId: WorkspaceId) => Promise<void>
  /** Deployment-owned deletion explanation when retained files leave the user-visible tree. */
  managedDeleteDescription?: ((title: string) => string | undefined) | undefined
  /**
   * Reorder a Workspace in the durable registry display order.
   * Omitted anchor appends to the end.
   */
  insertWorkspaceBefore: (workspaceId: WorkspaceId, beforeWorkspaceId?: WorkspaceId) => Promise<void>
  /**
   * Archive a Session into the registry-global set: hidden from grouping
   * surfaces, log and accounting slot retained. Archiving the current
   * session clears the selection into the New Session view state.
   */
  archiveSession: (sessionId: SessionId) => Promise<void>
  /**
   * Reorder a session inside its Workspace account (DOM-insertBefore
   * semantics: omitted anchor appends to the end). The view refreshes from
   * the Host response/changed frame; failures leave the order unchanged.
   */
  insertSessionBefore: (workspaceId: WorkspaceId, sessionId: SessionId, beforeSessionId?: SessionId) => Promise<void>
  /** Adopt a picked host directory as a real Workspace before targeting a Session. */
  createWorkspace: (input: { path: string }) => Promise<WorkspaceView>
}

/** Full browser props: shell owner share + viewing store + injected actions + the locale seat. */
export type WorkspaceBrowserProps =
  PropsRuntime<'sidebar.workspaces'>
  & PropsRenderSlots<'sidebar.workspaces.addFlow'>
  & PropsStore<ReturnType<typeof createWorkspaceViewStore>>
  & Omit<WorkspaceBrowserInjected, 'hooks'>
  & PropsHooks<WorkspaceBrowserInjected['hooks']>
  & PropsLocale<'workspace'>

/**
 * Picker-private injected share. Pick semantics remain in the owner's onPick
 * callback; this callback creates only the real Host Workspace. A type alias
 * supplies the implicit index signature required by the registry.
 */
export type WorkspacePickerInjected = WorkspaceAddingInjected & {
  /** Adopt a picked host directory as a real Workspace before targeting a Session. */
  createWorkspace: (input: { path: string }) => Promise<WorkspaceView>
}

/**
 * Full picker props: the owner share plus the creation callback and the
 * locale seat. The two picker holes (blank-session hero / New-Session view)
 * share one owner currency, so one composed type serves both registrations.
 */
export type WorkspacePickerProps =
  PropsRuntime<'conversation.hero.workspace'>
  & PropsRenderSlots<'conversation.hero.workspace.addFlow'>
  & Omit<WorkspacePickerInjected, 'hooks'>
  & WorkspaceAddingHooks
  & PropsLocale<'workspace'>
