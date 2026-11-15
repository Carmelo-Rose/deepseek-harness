/**
 * Browser entry registering the recruitment matching composer `ModeChip`
 * and interactive tool-result leaderboard cards.
 * @module @deepseek-ai/dsh-ui-recruitment/client
 */

import type { Context } from '@deepseek-ai/cordis'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-tool/client'
import { RECRUITMENT_TOOL_ID } from './constants.ts'
import { de, en, es, fr, ja, NS, pt, ru, zh } from './locales.ts'
import { RecruitmentChip, type RecruitmentChipInjected } from './RecruitmentChip.tsx'
import { RecruitmentLeaderboardCard } from './RecruitmentLeaderboardCard.tsx'

export type { RecruitmentLocaleKey } from './locales.ts'
export type { RecruitmentChipInjected } from './RecruitmentChip.tsx'
export type { RecruitmentCardProps } from './RecruitmentLeaderboardCard.tsx'

/** Browser services required by `ui-recruitment`. */
export const inject = ['slots', 'conversation', 'locale']

/**
 * Register recruitment dictionaries, composer mode chip, and tool-call leaderboard views.
 * @param ctx - browser Client context.
 */
export function apply(ctx: Context): void {
  ctx.effect(() => ctx.locale.register(NS, {
    zh, en, ja, es, fr, de, ru, pt,
  }), 'ui-recruitment: dictionaries')
  const t = ctx.locale.bind(NS)
  const toolRoster = ctx.conversation.composerToolRoster()

  ctx.slots.inject('conversation.input.left', () => ctx.slots.register({
    name: 'conversation.input.left',
    id: RECRUITMENT_TOOL_ID,
    order: 44,
    locale: NS,
    label: () => t('chip.label'),
    tag: () => t('chip.beta'),
    inject: (sessionId: SessionId): RecruitmentChipInjected => ({
      hooks: {
        toolFocus: ctx.conversation.toolFocus.storeFor(sessionId),
        toolRoster,
      },
      setFocus: (id: string | null) => { ctx.conversation.toolFocus.set(sessionId, id) },
      setPlaceholder: (text: string | null) => { ctx.conversation.toolPlaceholder.set(sessionId, text) },
      registerSubmitInterceptor: interceptor => ctx.conversation.registerSubmitInterceptor(sessionId, interceptor),
    }),
  }, RecruitmentChip))

  ctx.slots.inject('tool.call.toolview', () => ctx.slots.register(
    { name: 'tool.call.toolview', key: 'recruitment_match', locale: NS },
    RecruitmentLeaderboardCard,
  ))
  ctx.slots.inject('tool.call.toolview', () => ctx.slots.register(
    { name: 'tool.call.toolview', key: 'recruitment_report', locale: NS },
    RecruitmentLeaderboardCard,
  ))
  ctx.slots.inject('tool.call.toolview', () => ctx.slots.register(
    { name: 'tool.call.toolview', key: 'recruitment_job', locale: NS },
    RecruitmentLeaderboardCard,
  ))
}
