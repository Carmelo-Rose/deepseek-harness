/** Conversation placement for current messages and historical inventory events. */
import { expect, it } from 'vitest'
import { inventoryDefinition } from '../src/client/definition.ts'

const message = {
  role: 'user', id: 'message-id', source: { kind: 'user', rpcId: 'request-id' },
  content: [{ type: 'text', text: '库存往来核对：库存.xlsx\n请核对\n核对完成\n请根据以上核对结果简短回复，结果文件由页面提供下载。' }],
}

it('recognizes the ordinary inbox and user message under the same prompt identity', () => {
  expect(inventoryDefinition.match({ type: 'agent/inbox/spliced', data: { inserted: [message] } } as never))
    .toEqual({ id: 'request-id', role: 'start' })
  expect(inventoryDefinition.match({ type: 'user/message', data: message } as never))
    .toEqual({ id: 'request-id', role: 'start' })
  expect(inventoryDefinition.match({ type: 'user/message', data: { ...message, content: [{ type: 'text', text: 'hello' }] } } as never))
    .toBeNull()
})

it('keeps recognizing historical plugin records', () => {
  expect(inventoryDefinition.match({ type: 'inventory/reconciliation', data: { id: 'legacy-id' } } as never))
    .toEqual({ id: 'legacy-id', role: 'start' })
})
