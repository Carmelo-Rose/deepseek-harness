/** Browser plugin filling both workspace-add slots with the managed interaction. */
import { Service, type Context } from '@deepseek-ai/cordis'
import type { IWorkspaces } from '@deepseek-ai/dsh-api-workspace-controller/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type { ManagedWorkspacePresentation } from '@deepseek-ai/dsh-client-ui-workspace/client'
import { ManagedWorkspaceFlow } from './ManagedWorkspaceFlow.tsx'
import { en, zh, type ManagedWorkspaceKey } from './locales.ts'

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface LocaleNamespaceMap { managedWorkspace: ManagedWorkspaceKey }
}

export const inject = ['slots', 'workspaces', 'locale']

/** Fiber-owned managed deletion presentation. */
class ManagedWorkspacePresentationService extends Service implements ManagedWorkspacePresentation {
  /**
   * @param ctx - Client root Context.
   * @param renderDeleteDescription - localized description renderer.
   */
  constructor(ctx: Context, private readonly renderDeleteDescription: (name: string) => string) {
    super(ctx, 'managedWorkspacePresentation')
  }

  /**
   * @param title - Workspace title.
   * @returns localized managed deletion text.
   */
  deleteDescription(title: string): string {
    return this.renderDeleteDescription(title)
  }
}

/** Register the localized managed add flow into both root surfaces. */
export function apply(ctx: Context): void {
  const workspaces = ctx.get('workspaces') as IWorkspaces
  ctx.effect(() => ctx.locale.register('managedWorkspace', { zh, en }), 'ui-workspace-managed: dictionaries')
  const t = ctx.locale.bind('managedWorkspace')
  new ManagedWorkspacePresentationService(ctx, name => t('delete.desc', { name }))
  const injected = () => ({ workspaces })
  ctx.slots.inject('conversation.hero.workspace.addFlow', () =>
    ctx.slots.inject('sidebar.workspaces.addFlow', function* () {
      yield ctx.slots.register({ name: 'conversation.hero.workspace.addFlow', inject: injected, locale: 'managedWorkspace' }, ManagedWorkspaceFlow)
      yield ctx.slots.register({ name: 'sidebar.workspaces.addFlow', inject: injected, locale: 'managedWorkspace' }, ManagedWorkspaceFlow)
    }))
}
