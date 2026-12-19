/** Session-list metadata projection definition registered by `SessionQueryEngine`. */

import type { SessionEvent } from '@deepseek-ai/dsh-session'
import { pluginRecordOf } from '@deepseek-ai/dsh-session-store'
import type { ProjectionDefinition } from '@deepseek-ai/dsh-session-projection'
import { z } from 'zod'
import type { SessionListMetadata } from './types.ts'

const sessionListMetadataSchema: z.ZodType<SessionListMetadata> = z.object({
  blank: z.boolean(),
  lastPromptAt: z.number().nullable(),
})

/**
 * Whether an event makes a Session nonblank for listing and reuse.
 * @param event - committed Session event.
 * @returns whether the event starts a turn, records a direct human message, or records standalone activity.
 */
export function isSessionListActivity(event: SessionEvent): boolean {
  const pluginType = pluginRecordOf(event)?.type
  const type: string = event.type
  return event.type === 'turn/start'
    || (event.type === 'user/message' && event.data.source.kind === 'user')
    || (type === 'command/run' && typeof event.data === 'object'
      && 'name' in event.data && event.data.name === 'inventory-reconciliation')
    || event.type.startsWith('image2/job-start')
    || event.type.startsWith('image2/layer-task')
    || event.type.startsWith('image2/layers')
    || event.type.startsWith('video/generation')
    || event.type.startsWith('inventory/reconciliation')
    || event.type.startsWith('luopan/report-published')
    || event.type.startsWith('luopan/picks-published')
    || event.type.startsWith('productPipeline/logo-removal')
    || event.type.startsWith('job/registered')
    || event.type.startsWith('job/settled')
    || pluginType === 'plugin:video-remake/status-v1'
    || pluginType === 'plugin:video-remake/operator-v1'
}

/**
 * Advance blankness and human-prompt recency without retaining history.
 * @param state - Current metadata fold state.
 * @param event - Committed Session event to apply.
 * @returns Updated blankness and latest human-prompt time.
 */
export function applySessionListMetadata(
  state: SessionListMetadata,
  event: SessionEvent,
): SessionListMetadata {
  const activity = isSessionListActivity(event)
  const blank = state.blank && !activity
  const lastPromptAt = activity && event.type !== 'turn/start' ? event.time : state.lastPromptAt
  return blank === state.blank && lastPromptAt === state.lastPromptAt
    ? state
    : { blank, lastPromptAt }
}

/** Blankness and latest human-prompt time folded per Session; persisted at state version 9. */
export const sessionListMetadataDefinition = {
  key: 'sessionListMetadata',
  stateSchema: sessionListMetadataSchema,
  init: () => ({ blank: true, lastPromptAt: null }),
  apply: applySessionListMetadata,
  wire: { viewSchema: sessionListMetadataSchema, view: state => state },
  stateVersion: 9,
} satisfies ProjectionDefinition<'sessionListMetadata', SessionListMetadata>
