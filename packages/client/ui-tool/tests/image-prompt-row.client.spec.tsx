// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render } from '@testing-library/react'
import type { RunningToolCall } from '@deepseek-ai/dsh-client-ui-chat/client'
import { useDisclosure } from '@deepseek-ai/dsh-client-ui-chat/src/client/chat/use-disclosure.ts'
import type { ToolResultNode } from '@deepseek-ai/dsh-client-ui-conversation/client'
import { makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import { zh as commonZh } from '@deepseek-ai/dsh-client-locale/src/locales/zh.ts'
import { zh } from '@deepseek-ai/dsh-client-ui-conversation/src/client/locales.ts'
import { PartialArguments } from '@deepseek-ai/dsh-util-values'
import { ImagePromptRow } from '../src/client/tool/toolviews/image-prompt-row.tsx'

const t = makeTranslate(zh, commonZh)

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

function result(over: Partial<ToolResultNode> = {}): ToolResultNode {
  const call = over.call === undefined ? { name: 'image_to_prompt', argsRaw: '{"focus":"构图"}' } : over.call
  return {
    kind: 'tool-result',
    seq: 3,
    time: 3_000,
    callId: 'image-prompt-1',
    name: call?.name ?? '', args: call === null ? PartialArguments.EMPTY : PartialArguments.fromText(call.argsRaw),
    call,
    callTime: 2_000,
    content: [{ type: 'text', text: '暖色客厅，木质家具，柔和自然光。' }],
    isError: false,
    subCalls: [],
    ...over,
  }
}

function props(block: ToolResultNode | RunningToolCall): Parameters<typeof ImagePromptRow>[0] {
  return {
    useDisclosure,
    callId: block.callId,
    toolName: 'image_to_prompt',
    ...('kind' in block ? { phase: 'result' as const, block: block } : { phase: block.phase, block: block }),
    openFile: vi.fn(),
    t,
    renderSlot: () => null,
  } as Parameters<typeof ImagePromptRow>[0]
}

describe('ImagePromptRow', () => {
  it('feeds the reverse-prompt handoff slot without expanding', () => {
    const renderSlot = vi.fn(() => <button type="button">用它生图</button>)
    const view = render(<ImagePromptRow {...props(result())} renderSlot={renderSlot} />)
    expect(renderSlot).toHaveBeenCalledWith('tool.call.imagePrompt.actions', {
      prompt: '暖色客厅，木质家具，柔和自然光。',
    })
    expect(view.getByRole('button', { name: '用它生图' })).toBeTruthy()
  })

  it('shows and copies the complete prompt without opening tool details', () => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    vi.stubGlobal('navigator', { clipboard: { writeText } })
    const view = render(<ImagePromptRow {...props(result())} />)
    expect(view.getByText('暖色客厅，木质家具，柔和自然光。')).toBeTruthy()
    fireEvent.click(view.getByRole('button', { name: '复制' }))
    expect(writeText).toHaveBeenCalledWith('暖色客厅，木质家具，柔和自然光。')
  })

  it('pins nothing while the call is running or failed', () => {
    const renderSlot = vi.fn(() => <button type="button">用它生图</button>)
    const running = {
      callId: 'image-prompt-1',
      name: 'image_to_prompt',
      argsRaw: '{"focus":"构图"}',
      args: PartialArguments.fromText('{"focus":"构图"}'),
      turn: 1,
      step: 1,
      time: 1_000,
      phase: 'start' as const,
      subCalls: [],
    }
    const runningView = render(
      <ImagePromptRow
        {...props(running)}
        renderSlot={renderSlot}
      />,
    )
    expect(runningView.queryByRole('button', { name: '用它生图' })).toBeNull()
    runningView.unmount()

    const failedView = render(
      <ImagePromptRow {...props(result({ isError: true }))} renderSlot={renderSlot} />,
    )
    expect(failedView.queryByRole('button', { name: '用它生图' })).toBeNull()
    expect(renderSlot).not.toHaveBeenCalled()
  })
})
