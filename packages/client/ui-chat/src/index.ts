/** Host registration for browser Chat preferences. */
import type {} from '@deepseek-ai/dsh-settings'

import type { Volatile, Context } from '@deepseek-ai/cordis'
import type { ChatSettings, CollapseTiming, FoldedReplies, LinkOpening, PerformanceUsageMode } from './chat-settings.ts'
import z from '@deepseek-ai/schemastery'
import { TRANSCRIPT_VIEW_FIELD } from './chat-settings.ts'
import {
  configWithoutMemberGeneralLock, gatewayMemberLocksGeneralSettings, MEMBER_GENERAL_LOCKED_FIELD,
} from './member-general-lock.ts'

import { ChatSettingsFields } from './chat-settings.ts'

export {
  CHAT_SETTINGS_NAMESPACE, DEFAULT_TRANSCRIPT_VIEW_MODE, LEGACY_TRANSCRIPT_VIEW_MODE,
  LEGACY_EXPANDED_TRANSCRIPT_VIEW_MODE, TRANSCRIPT_VIEW_FIELD,
  TRANSCRIPT_VIEW_MODES, type ChatSettings, type TranscriptViewMode,
} from './chat-settings.ts'

/** Runtime preferences projected to the browser. */
export interface Config {
  /** Completed turn transcript presentation. */
  transcriptView: Volatile<ChatSettings['transcriptView']>
  /** When completed work details return to their historical presentation. */
  collapseTiming: Volatile<CollapseTiming>
  /** Assistant replies kept visible while a completed Turn folds its process. */
  foldedReplies: Volatile<FoldedReplies>
  /** Performance and usage detail level. */
  performanceUsage: Volatile<PerformanceUsageMode>
  /** Default destination for Chat HTTP(S) links. */
  linkOpening: Volatile<LinkOpening>
  /**
   * Whether this tenant process locks the six General settings.
   * The launch value of `DSH_GATEWAY_ADMIN` supplies it. A stored copy is ignored.
   */
  memberGeneralLocked: Volatile<boolean>
}

/** Live preferences projected to the browser. */
export const Config = z.object({
  [TRANSCRIPT_VIEW_FIELD]: ChatSettingsFields[TRANSCRIPT_VIEW_FIELD].volatile(),
  collapseTiming: ChatSettingsFields.collapseTiming.volatile(),
  foldedReplies: ChatSettingsFields.foldedReplies.volatile(),
  performanceUsage: ChatSettingsFields['performanceUsage'].volatile(),
  linkOpening: ChatSettingsFields.linkOpening.volatile(),
  [MEMBER_GENERAL_LOCKED_FIELD]: z.boolean().default(
    gatewayMemberLocksGeneralSettings(process.env.DSH_GATEWAY_ADMIN),
  ).volatile(),
})

// Validation ignores a stored copy of the lock and keeps the launch default.
// oxlint-disable-next-line typescript/unbound-method -- invoked below with the schema as an explicit receiver.
const readStandard = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(Config), '~standard')?.get
/* v8 ignore next 3 -- Schema.prototype defines ~standard on every schema */
if (readStandard === undefined) {
  throw /* plain-error: module throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('ui-chat: Config schema has no standard validator')
}
Object.defineProperty(Config, '~standard', {
  configurable: true,
  enumerable: false,
  get() {
    const standard = readStandard.call(this) as {
      version: number
      vendor: string
      validate: (value: unknown) => { value: unknown } | { issues: readonly { message: string }[] }
    }
    return {
      ...standard,
      validate: (value: unknown) => standard.validate(configWithoutMemberGeneralLock(value)),
    }
  },
})

/** Host preferences are consumed through the configuration form projection.
 * @param ctx Plugin context used for optional settings presentation.
 */
export function apply(ctx: Context): void {
  ctx.inject(['settings'], (child) => { child.effect(() => child.settings.configure({ auto: false }, ctx.fiber)) })
}
