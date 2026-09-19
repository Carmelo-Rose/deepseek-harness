/** Browser plugin for the keyed `generate_video` result card. */

import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-tool/client'
import type { Context } from '@deepseek-ai/cordis'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { GenerateVideoRow } from './GenerateVideoRow.tsx'
import { en, zh } from './locales.ts'

/** Services required by the browser plugin. */
export const inject = ['slots', 'locale']

/** Register dictionaries and the generate_video keyed toolview. */
export function apply(ctx: Context): void {
  ctx.effect(() => ctx.locale.register('generateVideo', { zh, en }), 'ui-generate-video: dictionaries')
  ctx.slots.inject('tool.call.toolview', () => ctx.slots.register({
    name: 'tool.call.toolview',
    key: 'generate_video',
    locale: 'generateVideo',
    inject: (sessionId: SessionId) => ({ sessionId }),
  }, GenerateVideoRow))
}

export { GenerateVideoRow } from './GenerateVideoRow.tsx'
export { videoOf } from './meta.ts'
