/** Fixed V3 event vocabulary and namespaced historical opaque events. */

import type { SessionFormatEvent } from '@deepseek-ai/dsh-session-format'

// This historical list must not inherit additions or removals from the current Session event list.
/* jscpd:ignore-start */
/** First-party event names understood by the released V3 reader, independent of the installed writer. */
export const RELEASED_V3_EVENT_TYPES: ReadonlySet<string> = new Set([
  'agent-preset/selected',
  'agent/inbox/spliced',
  'approval/asked',
  'approval/decided',
  'approval/policy',
  'assistant/attempt',
  'assistant/message',
  'command/done',
  'command/run',
  'compaction/end',
  'compaction/prune',
  'compaction/start',
  'compaction/summary',
  'deliverables/presented',
  'feedback/message-delete',
  'feedback/message-put',
  'feedback/record',
  'goal/change',
  'hook/invoked',
  'hook/result',
  'image/offload',
  'llm/retry',
  'llm/retry-started',
  'model/selection',
  'permission/preset',
  'plan/mode',
  'request/context',
  'request/header',
  'sandbox/mode',
  'schedule/change',
  'session-log-deepseek/delivery-accepted',
  'session/end-seed',
  'session/title',
  'session/title-llm-request',
  'step/end',
  'step/start',
  'subagent/catalog',
  'subagent/descriptor',
  'subagent/model-selection-policy',
  'system/message',
  'team/member',
  'team/message/delivered',
  'team/message/queued',
  'team/task',
  'todo/write',
  'tool-workflow/agent-end',
  'tool-workflow/agent-start',
  'tool-workflow/run-end',
  'tool-workflow/run-start',
  'tool/call',
  'tool/ptc-dispatch',
  'tool/ptc-dispatch-start',
  'tool/result',
  'turn/end',
  'turn/start',
  'user/message',
  'web/deepseek-search-llm-request',
  'workspace/changes',
])
/* jscpd:ignore-end */

/**
 * Fork plugin event families written into V3 logs without the `ignorable`
 * marker: Image2 jobs and splits, and published Luopan report cards. Their
 * producers are installed on every fork deployment and native V4 admits them
 * through the installed vocabulary, so they cross unchanged instead of being
 * refused as unknown first-party events.
 */
const FORK_V3_PLUGIN_EVENT = /^(?:image2|luopan)\//

/**
 * Whether one V3 event belongs to a fork plugin family that crosses to V4 unchanged.
 * @param type - V3 event type.
 * @returns true for a non-released `image2/*` or `luopan/*` event.
 */
export function isForkV3PluginEvent(type: string): boolean {
  return FORK_V3_PLUGIN_EVENT.test(type) && !RELEASED_V3_EVENT_TYPES.has(type)
}

/**
 * Re-own the fork's Image2 date title. image2-mode logged `生成图片-MMDD` as a
 * `fallback` title with no source messages, which V4 reserves for user
 * renames; it is a fixed, never-regenerated name, so it becomes the user
 * rename it behaves as.
 * @param event - original V3 event.
 * @returns the same event, or its title event re-owned by the user.
 */
export function repairForkV3Title(event: SessionFormatEvent): SessionFormatEvent {
  if (event.type !== 'session/title') return event
  const data = event.data as { messageSeqs?: unknown; source?: { kind?: unknown } } | null
  if (data === null || typeof data !== 'object') return event
  if (!Array.isArray(data.messageSeqs) || data.messageSeqs.length !== 0 || data.source?.kind !== 'fallback') return event
  return { ...event, data: { ...event.data as object, source: { kind: 'user' } } } as SessionFormatEvent
}

/**
 * Keep unknown ignorable events opaque after header promotion.
 * @param event - original V3 event; this incoming identity conversion is applied once.
 * @returns the same event or an ignorable namespaced event retaining its payload and coordinates.
 */
export function namespaceV3OpaqueEvent(event: SessionFormatEvent): SessionFormatEvent {
  return event['ignorable'] === true && !RELEASED_V3_EVENT_TYPES.has(event.type)
    ? { ...event, type: `plugin:${event.type}`, ignorable: true }
    : event
}
