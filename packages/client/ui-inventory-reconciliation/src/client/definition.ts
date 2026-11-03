/** Chat node for a recorded browser inventory calculation. */
import type { ConversationNodeDefinition } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { ChatConversationViewNode } from '@deepseek-ai/dsh-client-ui-chat/client'
import type { InventoryRecord } from '../types.ts'
import { INVENTORY_TOOL_ID } from './constants.ts'

declare module '@deepseek-ai/dsh-client-ui-chat/client' {
  interface ChatNodeDataMap {
    /** User request and latest inventory calculation checkpoint. */
    'inventory-reconciliation': InventoryRecord
  }
}

/** Fold the recorded checkpoints for each workbook into one Chat node. */
export const inventoryDefinition: ConversationNodeDefinition<InventoryRecord> = {
  kind: INVENTORY_TOOL_ID,
  target: 'chat',
  match: event => event.type === 'inventory/reconciliation' ? { id: event.data.id, role: 'start' } : null,
  start: (_context, match) => {
    if (match.event.type !== 'inventory/reconciliation') throw new Error('Expected an inventory checkpoint')
    return match.event.data
  },
  update: (context, match) => match.event.type === 'inventory/reconciliation' ? match.event.data : context.state,
  buildViewNode: (context): ChatConversationViewNode | null => {
    if (context.state === undefined || context.start === undefined) return null
    return {
      key: context.key,
      id: context.id,
      kind: INVENTORY_TOOL_ID,
      target: 'chat',
      anchorSeq: context.start.event.seq,
      location: { kind: 'session' },
      visibility: 'visible',
      data: context.state,
    }
  },
}
