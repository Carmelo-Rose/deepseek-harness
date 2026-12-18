/** Browser conversation preferences. */
import type {} from '@deepseek-ai/dsh-settings'

import type { Context } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import type { ConversationConfig, HeroComposerEffect } from './types.ts'
import { BUSY_ENTER_FIELD } from './submission-settings.ts'

import { ConversationSettingsFields } from './submission-settings.ts'

export {
  BUSY_ENTER_BEHAVIORS, BUSY_ENTER_FIELD, CONVERSATION_SETTINGS_NAMESPACE,
  DEFAULT_BUSY_ENTER_BEHAVIOR, type BusyEnterBehavior, type ConversationSettings,
} from './submission-settings.ts'
export type { HeroComposerEffect }

/** Live preferences projected to the browser. */
export type Config = ConversationConfig

export const Config = z.object({
  pinnedToolIds: ConversationSettingsFields.pinnedToolIds.volatile(),
  [BUSY_ENTER_FIELD]: ConversationSettingsFields[BUSY_ENTER_FIELD].volatile(),
  maxConcurrentFileUploads: z.natural().min(1).default(2).volatile(),
  maxConcurrentImageReads: z.natural().min(1).default(4).volatile(),
  originalImageBudgetBytes: z.natural().min(1).default(64 * 1024 * 1024).volatile(),
  heroComposerEffect: z.union(['none', 'snow']).default('snow').volatile(),
  hideHeroWorkspace: z.boolean().default(true).volatile(),
})

/** Register browser conversation preferences.
 * @param ctx Plugin context used for optional settings presentation.
 */
export function apply(ctx: Context): void {
  ctx.inject(['settings'], (child) => { child.effect(() => child.settings.configure({ auto: false }, ctx.fiber)) })
}
