/**
 * Shares one lazily created ModelDirectory between the composer and /model for each Session ID. Release
 * the directory when its owning scope ends.
 * @see [Understand the implementation](../../README.md#understand-the-implementation)
 */
import type {} from '@deepseek-ai/dsh-client-product-analytics/client'
import { Service } from '@deepseek-ai/cordis'
import type { Context } from '@deepseek-ai/cordis'
import type { SessionBinding } from '@deepseek-ai/dsh-api-session-controller/client'
import type { ModelSelection } from '@deepseek-ai/dsh-api-session-controller/types'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { WeakMapWithValues } from '@deepseek-ai/dsh-util-values'
import { ModelCatalogDirectory } from './catalog.ts'
import { ModelDirectory } from './directory.ts'

declare module '@deepseek-ai/cordis' {
  interface Context {
    modelDirectories: ModelDirectoryResolver
  }
}

/** Live mutable state in one holder (service methods run behind the caller-ctx tracker). */
interface LiveState {
  /** Directories keyed by Client binding, removed by their scope disposer. */
  readonly directories: WeakMapWithValues<SessionBinding, ModelDirectory>
}

/** The `ctx.modelDirectories` session model-selection service. */
export class ModelDirectoryResolver extends Service {
  static inject = ['sessions', 'remote', 'remote.session', 'remote.models', 'remote.subagents']

  private readonly live: LiveState = { directories: new WeakMapWithValues() }
  private readonly catalog: ModelCatalogDirectory

  /**
   * @param ctx - owning root context (the service registers itself as `models`).
   */
  constructor(ctx: Context) {
    super(ctx, 'modelDirectories')
    this.catalog = new ModelCatalogDirectory(ctx)
    void this.catalog.load().catch(() => { /* selectors expose the shared error */ })
    ctx.on('connection/reset', () => {
      this.catalog.resetGeneration()
      for (const directory of this.live.directories.values) directory.resetConnected()
    })
    ctx.remote.$on('llm/adapters-updated', () => { this.catalog.refresh() })
    ctx.remote.$on('llm/models-updated', () => { this.catalog.refresh() })
    ctx.remote.$on('settings/document-updated', () => { this.catalog.refresh() })
    ctx.remote.$on('credentials/record-updated', () => { this.catalog.refresh() })
    ctx.remote.$on('credentials/reference-updated', () => { this.catalog.refresh() })
    ctx.effect(() => ctx.remote.$on('api-session/model-selection-revoked', () => {
      this.catalog.refresh()
    }), 'ui-model-selection: revoked model refresh')
    ctx.effect(() => {
      if (typeof window === 'undefined' || typeof document === 'undefined') return () => { /* SSR */ }
      const refreshManagedCatalog = (): void => {
        if (document.visibilityState !== 'visible') return
        const value = this.catalog.store.getSnapshot().value
        if (value !== null && value.tenantSelection === undefined) return
        this.catalog.refresh()
      }
      const onVisibilityChange = (): void => { refreshManagedCatalog() }
      window.addEventListener('focus', refreshManagedCatalog)
      document.addEventListener('visibilitychange', onVisibilityChange)
      return () => {
        window.removeEventListener('focus', refreshManagedCatalog)
        document.removeEventListener('visibilitychange', onVisibilityChange)
      }
    }, 'ui-model-selection: tenant authorization refresh')
  }

  /**
   * Resolve the per-session shared directory (lazy; the scope disposer
   * removes and disposes it). Unknown sessions fail loud.
   * @param sessionId - the owning session.
   * @returns the resident directory both entries share.
   */
  directoryFor(sessionId: SessionId): ModelDirectory {
    const { live } = this
    const sessions = this.ctx.sessions
    const actx = sessions.scope(sessionId)
    if (actx === undefined) throw new Error(`ui-model-selection: session "${String(sessionId)}" resolved no scope`)
    const binding = sessions.binding(sessionId)
    if (binding === undefined) throw new Error(`ui-model-selection: session "${String(sessionId)}" resolved no binding`)
    const existing = live.directories.get(binding)
    if (existing !== undefined) return existing
    const directory = new ModelDirectory(
      (selection) => {
        const address = sessions.subagentAddress(sessionId)
        return address === undefined
          ? this.ctx.remote.session.selectModel({ sessionId, ...selection })
          : this.ctx.remote.subagents.selectModelByUser({
            childSessionId: sessionId, ...selection,
          })
      },
      sessionId,
      () => sessions.subagentAddress(sessionId),
      this.catalog,
      binding.session.projections.faceOf('modelSelection'),
      () => binding.session.getSnapshot().blank,
      (name, attributes) => this.ctx.get('productAnalytics')?.track(name, attributes),
    )
    live.directories.set(binding, directory)
    actx.effect(() => () => {
      directory.dispose()
      live.directories.delete(binding)
    }, 'ui-model-selection: session directory')
    return directory
  }

  /**
   * Resolve a current catalog name for a Host-selected route.
   * @param selection - provider and model selected by the Host.
   * @returns the catalog name, or the stable model id when it is not listed.
   */
  modelNameFor(selection: ModelSelection): string {
    const model = this.catalog.store.getSnapshot().value?.groups
      .find(group => group.id === selection.provider)?.models
      .find(candidate => candidate.id === selection.model)
    return model?.name ?? selection.model
  }
}
