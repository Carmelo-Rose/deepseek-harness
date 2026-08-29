// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render } from '@testing-library/react'
import type { ToolResultNode } from '@deepseek-ai/dsh-client-ui-conversation/client'
import { makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import { zh as commonZh } from '@deepseek-ai/dsh-client-locale/src/locales/zh.ts'
import { zh } from '@deepseek-ai/dsh-client-ui-conversation/src/client/locales.ts'
import { ImagePromptRow } from '../src/client/tool/toolviews/image-prompt-row.tsx'

const t = makeTranslate(zh, commonZh)

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

function result(over: Partial<ToolResultNode> = {}): ToolResultNode {
  return {
    kind: 'tool-result',
    seq: 3,
    time: 3_000,
    callId: 'image-prompt-1',
    call: { name: 'image_to_prompt', argsRaw: '{"focus":"构图"}' },
    callTime: 2_000,
    content: [{ type: 'text', text: '暖色客厅，木质家具，柔和自然光。' }],
    isError: false,
    callView: null,
    resultView: null,
    subCalls: [],
    ...over,
  }
}

function props(block: ToolResultNode): Parameters<typeof ImagePromptRow>[0] {
  return {
    callId: block.callId,
    toolName: 'image_to_prompt',
    block,
    openFile: vi.fn(),
    t,
    renderSlot: () => null,
  } as Parameters<typeof ImagePromptRow>[0]
}

describe('ImagePromptRow', () => {
  it('adds a copy button only to a successful prompt output', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    vi.stubGlobal('navigator', { clipboard: { writeText } })
    const view = renderRow(result())

    expect(view.queryByRole('button', { name: '复制' })).toBeNull()
    fireEvent.click(view.getByRole('button', { name: /Tool call/ }))
    const copy = view.getByRole('button', { name: '复制' })
    fireEvent.click(copy)

    expect(writeText).toHaveBeenCalledWith('暖色客厅，木质家具，柔和自然光。')
    expect(await view.findByRole('button', { name: '复制成功' })).toBeTruthy()
  })

  it('opens the extra output-actions hole with the reverse-engineered prompt', () => {
    const renderSlot = vi.fn(() => <button type="button">用它生图</button>)
    const view = render(<ImagePromptRow {...props(result())} renderSlot={renderSlot} />)
    fireEvent.click(view.getByRole('button', { name: /Tool call/ }))
    expect(renderSlot).toHaveBeenCalledWith('tool.call.imagePrompt.actions', {
      prompt: '暖色客厅，木质家具，柔和自然光。',
    })
    expect(view.getByRole('button', { name: '用它生图' })).toBeTruthy()
  })

  it('does not expose copy while the call is running or failed', () => {
    const running = {
      callId: 'image-prompt-1',
      name: 'image_to_prompt',
      argsRaw: '{"focus":"构图"}',
      turn: 1,
      step: 1,
      time: 1_000,
      callView: null,
      subCalls: [],
    }
    const runningView = render(
      <ImagePromptRow
        {...props(result())}
        block={running}
      />,
    )
    fireEvent.click(runningView.getByRole('button', { name: /Tool call/ }))
    expect(runningView.queryByRole('button', { name: '复制' })).toBeNull()
    runningView.unmount()

    const failedView = renderRow(result({ isError: true }))
    fireEvent.click(failedView.getByRole('button', { name: /Tool call/ }))
    expect(failedView.queryByRole('button', { name: '复制' })).toBeNull()
  })

  it('keeps the copy action idle when the host rejects clipboard access', async () => {
    const writeText = vi.fn().mockRejectedValue(new Error('denied'))
    vi.stubGlobal('navigator', { clipboard: { writeText } })
    const view = renderRow(result())

    fireEvent.click(view.getByRole('button', { name: /Tool call/ }))
    fireEvent.click(view.getByRole('button', { name: '复制' }))
    await vi.waitFor(() => { expect(writeText).toHaveBeenCalledTimes(1) })
    expect(view.getByRole('button', { name: '复制' })).toBeTruthy()
    expect(view.queryByRole('button', { name: '复制成功' })).toBeNull()
  })
})

function renderRow(block: ToolResultNode) {
  return render(<ImagePromptRow {...props(block)} />)
}
