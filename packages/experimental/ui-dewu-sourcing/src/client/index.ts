/** Browser entry for the 1688 sourcing composer chip and catalog-result card. */

import type { Context } from '@deepseek-ai/cordis'
import { uiActionRecorderFrom } from '@deepseek-ai/dsh-ui-action-log/src/record.ts'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-tool/client'
import { DEWU_SOURCING_TOOL_ID } from './constants.ts'
import { DewuCatalogCard, type DewuCatalogCardInjected } from './DewuCatalogCard.tsx'
import { DewuResultCard } from './DewuResultCard.tsx'
import { DewuSourcingChip, type DewuSourcingChipInjected } from './DewuSourcingChip.tsx'
import { en, zh, ja, es, fr, de, ru, pt } from './locales.ts'

export type { DewuSourcingKey } from './locales.ts'
export type { DewuSourcingSource, DewuSourcingSourceSummary } from './sources.ts'
export { parseDewuSourcingSources } from './sources.ts'

const NS = 'dewuSourcing'

/** Services required by the browser entry. */
export const inject = ['slots', 'conversation', 'locale']

/** Register the Dewu sourcing composer chip and catalog-selection tool card. */
export function apply(ctx: Context): void {
  const recordUiAction = uiActionRecorderFrom(ctx)
  ctx.effect(() => ctx.locale.register(NS, {
    zh, en, ja, es, fr, de, ru, pt,
  }), 'ui-dewu-sourcing: dictionaries')
  const t = ctx.locale.bind(NS)
  const toolRoster = ctx.conversation.composerToolRoster()
  ctx.slots.inject('conversation.input.left', () => ctx.slots.register({
    name: 'conversation.input.left',
    id: DEWU_SOURCING_TOOL_ID,
    order: 42,
    locale: NS,
    label: () => t('chip.label'),
    tag: () => t('chip.beta'),
    inject: (sessionId: SessionId): DewuSourcingChipInjected => ({
      hooks: {
        toolFocus: ctx.conversation.toolFocus.storeFor(sessionId),
        toolRoster,
      },
      setFocus: (id: string | null) => { ctx.conversation.toolFocus.set(sessionId, id) },
      setPlaceholder: (text: string | null) => { ctx.conversation.toolPlaceholder.set(sessionId, text) },
      registerSubmitInterceptor: interceptor => ctx.conversation.registerSubmitInterceptor(sessionId, interceptor),
    }),
  }, DewuSourcingChip))
  ctx.slots.inject('tool.call.toolview', () => ctx.slots.register({
    name: 'tool.call.toolview',
    key: 'alibaba_catalog',
    locale: NS,
    inject: (sessionId: SessionId): DewuCatalogCardInjected => ({
      clearSourcingFocus: () => { ctx.conversation.toolFocus.set(sessionId, null) },
    }),
  }, DewuCatalogCard))
  // `client-ui-tool` owns the `job_output` key with its generic `DetailsRow` at the
  // default priority 0. A keyed cell holds one entry per priority, and the lowest
  // priority renders, so this shadows that row for every job-output call.
  // `DewuResultCard` keeps non-Dewu jobs readable through its plain-text fallback.
  ctx.slots.inject('tool.call.toolview', () => ctx.slots.register({
    name: 'tool.call.toolview',
    key: 'job_output',
    locale: NS,
    // Lower priority shadows the core `details-toolview` registration for the same
    // key; an equal priority throws at registration time. This card falls back to
    // plain text for non-Dewu job_output, so shadowing it is the intended layering.
    priority: -1,
    inject: () => ({ recordUiAction }),
  }, DewuResultCard))
}
