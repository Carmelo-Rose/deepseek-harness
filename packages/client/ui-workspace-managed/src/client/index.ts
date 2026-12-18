/** Browser plugin filling both directory-flow slots with the managed interaction. */
import type { Context } from '@deepseek-ai/cordis'
import type { IWorkspaces } from '@deepseek-ai/dsh-api-workspace-controller/client'
import type { UiWorkspace } from '@deepseek-ai/dsh-client-ui-workspace/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import { ManagedWorkspaceFlow } from './ManagedWorkspaceFlow.tsx'
import { en, zh, ja, es, fr, de, ru, pt, type ManagedWorkspaceKey } from './locales.ts'

declare module '@deepseek-ai/dsh-client-ui-slots/client' {
  interface LocaleNamespaceMap { managedWorkspace: ManagedWorkspaceKey }
}

export const inject = ['slots', 'workspaces', 'uiWorkspace', 'locale']

/** Register the localized managed add flow into both root directory-flow surfaces. */
export function apply(ctx: Context): void {
  const workspaces = ctx.get('workspaces') as IWorkspaces
  const uiWorkspace = ctx.get('uiWorkspace') as UiWorkspace
  ctx.effect(() => ctx.locale.register('managedWorkspace', {
    zh, en, ja, es, fr, de, ru, pt,
  }), 'ui-workspace-managed: dictionaries')
  const injected = () => ({ workspaces, uiWorkspace })
  ctx.slots.inject('conversation.hero.workspace.directoryFlow', () =>
    ctx.slots.inject('sidebar.workspaces.directoryFlow', function* () {
      yield ctx.slots.register({
        name: 'conversation.hero.workspace.directoryFlow', inject: injected, locale: 'managedWorkspace',
      }, ManagedWorkspaceFlow)
      yield ctx.slots.register({
        name: 'sidebar.workspaces.directoryFlow', inject: injected, locale: 'managedWorkspace',
      }, ManagedWorkspaceFlow)
    }))
}
