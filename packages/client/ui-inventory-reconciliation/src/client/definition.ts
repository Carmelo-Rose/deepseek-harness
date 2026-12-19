/** Chat node for a recorded browser inventory calculation. */
import type { ConversationNodeDefinition } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { ChatConversationViewNode } from '@deepseek-ai/dsh-client-ui-chat/client'
import type { SessionEvent } from '@deepseek-ai/dsh-session/types'
import type { InventoryRecord } from '../types.ts'
import { INVENTORY_COMMAND, readInventoryCommand } from '../command.ts'
import { INVENTORY_TOOL_ID } from './constants.ts'
import { submittedInventory, type SubmittedInventory } from './submission.ts'

/** Command input or an inventory record from an earlier version. */
export type InventoryNodeData =
  | { readonly kind: 'command'; readonly filename: string }
  | { readonly kind: 'legacy'; readonly record: InventoryRecord }
  | SubmittedInventory

function submissionOf(message: SessionEvent<'user/message'>['data']): SubmittedInventory | undefined {
  if (message.source.kind !== 'user' || !('rpcId' in message.source)) return undefined
  const text = message.content.find(block => block.type === 'text')
  return text?.type === 'text' ? submittedInventory(text.text, message.source.rpcId) : undefined
}

function submittedFrom(event: Parameters<ConversationNodeDefinition['match']>[0]): SubmittedInventory | undefined {
  if (event.type === 'user/message') return submissionOf(event.data)
  if (event.type === 'agent/inbox/spliced' && event.data.inserted.length === 1) {
    const message = event.data.inserted[0]
    return message === undefined ? undefined : submissionOf(message)
  }
  return undefined
}

declare module '@deepseek-ai/dsh-client-ui-chat/client' {
  interface ChatNodeDataMap {
    /** User request and latest inventory calculation checkpoint. */
    'inventory-reconciliation': InventoryNodeData
  }
}

/** Fold the recorded checkpoints for each workbook into one Chat node. */
export const inventoryDefinition: ConversationNodeDefinition<InventoryNodeData> = {
  kind: INVENTORY_TOOL_ID,
  target: 'chat',
  match: (event) => {
    if (event.type === 'command/run' && event.data.name === INVENTORY_COMMAND) {
      return { id: event.data.commandId, role: 'start' }
    }
    if (event.type === 'inventory/reconciliation') return { id: event.data.id, role: 'start' }
    const record = submittedFrom(event)
    return record === undefined ? null : { id: record.id, role: 'start' }
  },
  start: (_context, match) => {
    if (match.event.type === 'command/run') {
      return { kind: 'command', filename: readInventoryCommand(match.event.data.args ?? null)?.filename ?? '' }
    }
    if (match.event.type === 'inventory/reconciliation') return { kind: 'legacy', record: match.event.data }
    const record = submittedFrom(match.event)
    if (record !== undefined) return record
    throw /* plain-error: module throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('Expected an inventory submission')
  },
  update: (context, match) => match.event.type === 'inventory/reconciliation'
    ? { kind: 'legacy', record: match.event.data } : context.state,
  buildViewNode: (context): ChatConversationViewNode | null => {
    if (context.state === undefined || context.start === undefined) return null
    if (context.state.kind === 'command' && context.state.filename === '') return null
    const admitted = context.state.kind === 'submitted'
      ? context.matches.find(match => match.event.type === 'user/message') : undefined
    const baseSeq = admitted?.event.seq ?? context.start.event.seq
    let anchorOffset = 0
    if (context.state.kind === 'submitted') anchorOffset = 0.1
    else if (context.state.kind === 'command') anchorOffset = -0.1
    return {
      key: context.key,
      id: context.id,
      kind: INVENTORY_TOOL_ID,
      target: 'chat',
      anchorSeq: baseSeq + anchorOffset,
      location: { kind: 'session' },
      visibility: 'visible',
      data: context.state,
    }
  },
}
