/** Session-list activity shared by summary folding and Session reuse policy. */

import { pluginRecordOf, type SessionEvent } from '@deepseek-ai/dsh-session'
import type {} from '@deepseek-ai/dsh-commands/types'

/**
 * Whether an event makes a Session nonblank for listing and reuse.
 * @param event - committed Session event.
 * @returns whether the event starts a turn, records a direct human message, or records standalone activity.
 */
export function isSessionListActivity(event: SessionEvent): boolean {
  const pluginType = pluginRecordOf(event)?.type
  return event.type === 'turn/start'
    || (event.type === 'user/message' && event.data.source.kind === 'user')
    || (event.type === 'command/run' && event.data.name === 'inventory-reconciliation')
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
