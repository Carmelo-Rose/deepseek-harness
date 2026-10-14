/** Register the release-note dialog and the General settings changelog. */
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-layout/client'
import type {} from '@deepseek-ai/dsh-client-ui-settings/client'
import type { ReleaseNoteScope } from '../types.ts'
import { decideReleasePrompt } from './account.ts'
import { en, zh, type ReleaseNoteKey } from './locales.ts'
import { bundledLatestConfirmedId, bundledReleaseNotes } from './notes.ts'
import { ReleaseNotesOverlay, ReleaseNotesRow, type ReleaseNotesInjected } from './ReleaseNotes.tsx'
import { writeSeen } from './seen.ts'
import { createReleaseNotesStore } from './store.ts'

export type { createReleaseNotesStore } from './store.ts'
export { bundledLatestConfirmedId } from './notes.ts'
export { RELEASE_NOTES_BROWSER_SEEN_KEY } from './seen.ts'

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface LocaleNamespaceMap {
    /** Release note dialog and changelog chrome. */
    'release-notes': ReleaseNoteKey
  }
}

/** UI registration and typed locale service dependencies. */
export const inject = ['slots', 'locale']

/**
 * Register the startup dialog and the General changelog for the bundled notes.
 * @param ctx - browser plugin context.
 */
export function apply(ctx: Context): void {
  const store = createReleaseNotesStore()
  const language = {
    getSnapshot: () => ctx.locale.getSnapshot().active,
    subscribe: (onStoreChange: () => void) => ctx.locale.subscribe(() => { onStoreChange() }),
  }
  const prepare = (signal: AbortSignal) => decideReleasePrompt(fetch, signal, bundledLatestConfirmedId, localStorage)
  const remember = (scope: ReleaseNoteScope, id: string) => { writeSeen(localStorage, scope, id) }
  const injected = (): ReleaseNotesInjected => ({
    notes: bundledReleaseNotes,
    prepare,
    remember,
    hooks: { language },
  })
  ctx.effect(() => ctx.locale.register('release-notes', { zh, en }), 'ui-release-notes: dictionaries')
  ctx.slots.inject('settings.general.item', () => ctx.slots.register({
    name: 'settings.general.item', id: 'release-notes', order: 101, locale: 'release-notes', store, inject: injected,
  }, ReleaseNotesRow))
  ctx.slots.inject('shell.overlay', () => ctx.slots.register({
    name: 'shell.overlay', id: 'release-notes', locale: 'release-notes', store, inject: injected,
  }, ReleaseNotesOverlay))
}
