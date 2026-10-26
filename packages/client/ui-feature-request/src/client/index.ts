/** Register the hosted feature request footer and stable form overlay. */
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar/client'
import type {} from '@deepseek-ai/dsh-client-ui-layout/client'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { FeatureRequestAvailability } from '../types.ts'
import { createRequestStore } from './store.ts'
import { RequestFooter, RequestForm, type FeatureRequestFormInjected } from './RequestForm.tsx'
import { availability, submit } from './transport.ts'
import { en, zh, ja, es, fr, de, ru, pt, type FeatureRequestKey } from './locales.ts'

export type { createRequestStore } from './store.ts'

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface LocaleNamespaceMap {
    /** Hosted feature request form copy. */
    'feature-request': FeatureRequestKey
  }
}

/** UI registration and typed locale service dependencies. */
export const inject = ['slots', 'locale']

/**
 * Register hidden-until-authorized footer and overlay entries sharing one page-memory draft.
 * @param ctx - browser plugin context.
 */
export function apply(ctx: Context): void {
  const store = createRequestStore()
  const state = createSnapshotStore<FeatureRequestAvailability | null>(null)
  const lifecycle = new AbortController()
  let active = true
  let read: Promise<void> | null = null
  const refresh = (): Promise<void> => {
    if (read !== null) return read
    read = availability(fetch, lifecycle.signal).then((value) => {
      if (active) state.set(value)
    }).finally(() => { read = null })
    return read
  }
  ctx.effect(() => ctx.locale.register('feature-request', {
    zh, en, ja, es, fr, de, ru, pt,
  }), 'feature-request: dictionaries')
  ctx.effect(() => () => { active = false; lifecycle.abort() }, 'feature-request: HTTP lifecycle')
  void refresh()
  const injected = (): FeatureRequestFormInjected => ({
    hooks: { availability: state },
    refresh,
    submit: async (input) => {
      const limits = state.getSnapshot()
      if (limits === null) return { ok: false, code: 'unavailable' }
      const result = await submit(input, fetch, AbortSignal.any([
        lifecycle.signal, AbortSignal.timeout(limits.timeoutMs * 2),
      ]))
      if (!result.ok && result.code === 'unavailable') state.set(null)
      return result
    },
  })
  ctx.slots.inject('sidebar.footer.action', () => ctx.slots.register({
    name: 'sidebar.footer.action', id: 'feature-request', locale: 'feature-request', store, inject: injected,
  }, RequestFooter))
  ctx.slots.inject('shell.overlay', () => ctx.slots.register({
    name: 'shell.overlay', id: 'feature-request', locale: 'feature-request', store, inject: injected,
  }, RequestForm))
}
