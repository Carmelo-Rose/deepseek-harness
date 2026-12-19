/** Register the release-note dialog and the General settings changelog. */
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-layout/client'
import type {} from '@deepseek-ai/dsh-client-ui-settings/client'
import type { ReleaseNoteScope } from '../types.ts'
import { bundledDemos } from '../notes/release-demos.ts'
import { accountDemos, visibleDemos } from './audience.ts'
import type { DemoAccess } from './demos.ts'
import { decideReleasePrompt } from './account.ts'
import { en, zh, ja, es, fr, de, ru, pt, type ReleaseNoteKey } from './locales.ts'
import { bundledLatestConfirmedId, bundledReleaseNotes } from './notes.ts'
import { ReleaseNotesOverlay, ReleaseNotesRow, type ReleaseNotesInjected } from './ReleaseNotes.tsx'
import { writeSeen } from './seen.ts'
import { createReleaseNotesStore } from './store.ts'

export type { createReleaseNotesStore } from './store.ts'

declare module '@deepseek-ai/dsh-client-ui-slots/client' {
  interface LocaleNamespaceMap {
    /** Release note dialog and changelog chrome. */
    'release-notes': ReleaseNoteKey
  }
}

/** UI registration and typed locale service dependencies. */
export const inject = ['slots', 'locale']

/**
 * Whether this lookup was aborted.
 * @param signal - abort signal for the current lookup.
 * @returns true when the caller aborted.
 */
function readAborted(signal: AbortSignal): boolean {
  return signal.aborted
}

/**
 * Register the startup dialog and the General changelog for the bundled notes.
 * @param ctx - browser plugin context.
 */
export function apply(ctx: Context): void {
  const store = createReleaseNotesStore()
  const settings: NonNullable<ReleaseNotesInjected['settings']> = { close: undefined }
  // Electron marks the document in preload, as in the shortcuts runtime.
  const catalog = document.documentElement.dataset.platform === undefined ? bundledDemos : new Map<string, never>()
  let allowed = visibleDemos(catalog, new Set())
  const demos: DemoAccess = {
    get releases() { return allowed },
    available: async action => ctx.get('productReleaseExperience')?.resolveAvailable(action) ?? false,
    launch: async (action, signal) => {
      const service = ctx.get('productReleaseExperience')
      if (!service?.available(action)) throw /* plain-error: apply throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('Release action unavailable')
      await service.launch(action, signal)
    },
  }
  const language = {
    getSnapshot: () => ctx.locale.getSnapshot().active,
    subscribe: (onStoreChange: () => void) => ctx.locale.subscribe(() => { onStoreChange() }),
  }
  const prepare = async (signal: AbortSignal) => {
    const decision = await decideReleasePrompt(fetch, signal, bundledLatestConfirmedId, localStorage)
    if (decision === undefined || signal.aborted) return undefined
    const resolved = await accountDemos(catalog, signal)
    if (readAborted(signal)) return undefined
    allowed = resolved
    return decision
  }
  const remember = (scope: ReleaseNoteScope, id: string) => { writeSeen(localStorage, scope, id) }
  const injected = (): ReleaseNotesInjected => ({
    notes: bundledReleaseNotes,
    settings,
    demos,
    prepare,
    remember,
    hooks: { language },
  })
  ctx.effect(() => ctx.locale.register('release-notes', {
    zh, en, ja, es, fr, de, ru, pt,
  }), 'ui-release-notes: dictionaries')
  ctx.slots.inject('settings.general.group.updates.item', () => ctx.slots.register({
    name: 'settings.general.group.updates.item', id: 'release-notes', order: 102, locale: 'release-notes', store, inject: injected,
  }, ReleaseNotesRow))
  ctx.slots.inject('shell.overlay', () => ctx.slots.register({
    name: 'shell.overlay', id: 'release-notes', locale: 'release-notes', store, inject: injected,
  }, ReleaseNotesOverlay))
}
