import { describe, expect, it } from 'vitest'
import { PartialArguments } from '@deepseek-ai/dsh-util-values'
import type { ToolCallViewProps } from '../src/client/contract/slots.ts'
import { toolCallResultText } from '../src/client/result-text.ts'

describe('toolCallResultText', () => {
  it('joins visible text and formats structured blocks in result order', () => {
    const block = {
      kind: 'tool-result',
      seq: 1,
      time: 1,
      callId: 'call-1',
      name: '', args: PartialArguments.EMPTY,
      call: null,
      callTime: null,
      content: [
        { type: 'text', text: 'first' },
        { type: 'reasoning', text: 'structured' },
      ],
      isError: false,
      subCalls: [],
    } satisfies ToolCallViewProps['block']

    expect(toolCallResultText(block)).toBe('first\n{\n  "type": "reasoning",\n  "text": "structured"\n}')
  })

  it('uses the error label only when a result has no content', () => {
    const block = {
      kind: 'tool-result',
      seq: 1,
      time: 1,
      callId: 'call-1',
      name: '', args: PartialArguments.EMPTY,
      call: null,
      callTime: null,
      content: [],
      isError: true,
      error: { name: 'ToolError', code: 'FAILED' },
      subCalls: [],
    } satisfies ToolCallViewProps['block']

    expect(toolCallResultText(block)).toBe('ToolError: FAILED')
  })

  it('returns null for running calls and empty results', () => {
    const running = {
      callId: 'call-1', name: 'tool', phase: 'start', args: PartialArguments.fromText('{}'), argsRaw: '{}', turn: 1, step: 1, time: 1, subCalls: [],
    } satisfies ToolCallViewProps['block']
    const empty = {
      kind: 'tool-result',
      seq: 1,
      time: 1,
      callId: 'call-1',
      name: '', args: PartialArguments.EMPTY,
      call: null,
      callTime: null,
      content: [],
      isError: false,
      subCalls: [],
    } satisfies ToolCallViewProps['block']

    expect(toolCallResultText(running)).toBeNull()
    expect(toolCallResultText(empty)).toBeNull()
  })
})
