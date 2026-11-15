/**
 * Browser entry that registers the luopan events and board list cards.
 * @module @deepseek-ai/dsh-experimental-ui-tool-luopan/client
 */

import type { Context } from '@deepseek-ai/cordis'
import { uiActionRecorderFrom } from '@deepseek-ai/dsh-ui-action-log/src/record.ts'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-tool/client'
import { LuopanListRow } from './LuopanListRow.tsx'
import { en, NS, zh, ja, es, fr, de, ru, pt } from './locales.ts'

export type { LuopanKey } from './locales.ts'

/** Services required by the browser luopan list cards. */
export const inject = ['slots', 'locale']

/**
 * Register locale dictionaries and the keyed toolviews for both list tools.
 * @param ctx - browser client context.
 */
export function apply(ctx: Context): void {
  const recordUiAction = uiActionRecorderFrom(ctx)
  ctx.effect(() => ctx.locale.register(NS, {
    zh, en, ja, es, fr, de, ru, pt,
  }), 'ui-tool-luopan: dictionaries')
  ctx.slots.inject('tool.call.toolview', () => ctx.slots.register(
    { name: 'tool.call.toolview', key: 'luopan_events', locale: NS, inject: () => ({ recordUiAction }) },
    LuopanListRow,
  ))
  ctx.slots.inject('tool.call.toolview', () => ctx.slots.register(
    { name: 'tool.call.toolview', key: 'luopan_board', locale: NS, inject: () => ({ recordUiAction }) },
    LuopanListRow,
  ))
}
