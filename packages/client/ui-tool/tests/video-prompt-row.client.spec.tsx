// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render } from '@testing-library/react'
import type { ToolResultNode } from '@deepseek-ai/dsh-client-ui-conversation/client'
import { makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import { zh as commonZh } from '@deepseek-ai/dsh-client-locale/src/locales/zh.ts'
import { zh } from '@deepseek-ai/dsh-client-ui-conversation/src/client/locales.ts'
import { VideoPromptRow } from '../src/client/tool/toolviews/video-prompt-row.tsx'

const t = makeTranslate(zh, commonZh)

const REUSABLE = '一位短发女孩在黄昏街头转头，暖光勾勒侧脸，镜头由特写缓慢推进到中景。'

const ANALYSIS = `[CN]
## 逐镜头拉片
| 镜号 | 景别/角度 | 运动 | 画面内容 | 音频 | 时长(秒) |
| 1 | 特写/正面 | 固定 | 女孩转头 | 钢琴前奏 | 2.5 |

## 可复用视频生成提示词
${REUSABLE}`

const META = {
  shots: [
    { shot: '1', framing: '特写/正面', movement: '固定', visual: '女孩转头', audio: '钢琴前奏', duration: '2.5' },
    { shot: '2', framing: '中景/仰视', movement: '缓慢推进', visual: '霓虹招牌入画', audio: '鼓点进入', duration: '3' },
  ],
  summary: '暖色调，柔和自然光。',
  reusablePrompt: REUSABLE,
}

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

function result(over: Partial<ToolResultNode> = {}): ToolResultNode {
  return {
    kind: 'tool-result',
    seq: 3,
    time: 3_000,
    callId: 'video-prompt-1',
    call: { name: 'video_to_prompt', argsRaw: '{"videoUrl":"https://cdn.example/clip.mp4"}' },
    callTime: 2_000,
    content: [{ type: 'text', text: ANALYSIS }],
    isError: false,
    meta: META,
    subCalls: [],
    ...over,
  }
}

function props(block: ToolResultNode): Parameters<typeof VideoPromptRow>[0] {
  return {
    callId: block.callId,
    toolName: 'video_to_prompt',
    block,
    openFile: vi.fn(),
    t,
    renderSlot: () => null,
  } as Parameters<typeof VideoPromptRow>[0]
}

function renderRow(block: ToolResultNode) {
  return render(<VideoPromptRow {...props(block)} />)
}

describe('VideoPromptRow action bar', () => {
  it('pins a copy button carrying the reusable prompt, no expand needed', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    vi.stubGlobal('navigator', { clipboard: { writeText } })
    const view = renderRow(result())

    fireEvent.click(view.getByRole('button', { name: '复制' }))

    expect(writeText).toHaveBeenCalledWith(REUSABLE)
    expect(await view.findByRole('button', { name: '复制成功' })).toBeTruthy()
  })

  it('feeds the video handoff slot with the reusable prompt without expanding', () => {
    const renderSlot = vi.fn(() => <button type="button">用它生视频</button>)
    const view = render(<VideoPromptRow {...props(result())} renderSlot={renderSlot} />)
    expect(renderSlot).toHaveBeenCalledWith('tool.call.videoPrompt.actions', { prompt: REUSABLE })
    expect(view.getByRole('button', { name: '用它生视频' })).toBeTruthy()
  })

  it('pins nothing while the call is running or failed', () => {
    const renderSlot = vi.fn(() => <button type="button">用它生视频</button>)
    const running = {
      callId: 'video-prompt-1',
      name: 'video_to_prompt',
      argsRaw: '{"videoUrl":"https://cdn.example/clip.mp4"}',
      turn: 1,
      step: 1,
      time: 1_000,
      callView: null,
      subCalls: [],
    }
    const runningView = render(
      <VideoPromptRow {...props(result())} block={running} renderSlot={renderSlot} />,
    )
    expect(runningView.queryByRole('button', { name: '复制' })).toBeNull()
    runningView.unmount()

    const failedView = render(
      <VideoPromptRow {...props(result({ isError: true }))} renderSlot={renderSlot} />,
    )
    expect(failedView.queryByRole('button', { name: '复制' })).toBeNull()
    expect(renderSlot).not.toHaveBeenCalled()
  })

  it('falls back to the whole answer when the vendor emitted no reusable prompt', () => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    vi.stubGlobal('navigator', { clipboard: { writeText } })
    const view = renderRow(result({ meta: { ...META, reusablePrompt: '' } }))

    fireEvent.click(view.getByRole('button', { name: '复制' }))

    expect(writeText).toHaveBeenCalledWith(ANALYSIS)
  })
})

describe('VideoPromptRow shot table', () => {
  it('keeps the table out of the collapsed row and renders it once expanded', () => {
    const view = renderRow(result())
    expect(view.queryByRole('table')).toBeNull()

    fireEvent.click(view.getByText('工具调用'))

    const table = view.getByRole('table')
    expect(table).toBeTruthy()
    // Header row plus one row per parsed shot.
    expect(view.getAllByRole('row')).toHaveLength(3)
    expect(view.getByText('霓虹招牌入画')).toBeTruthy()
    expect(view.getByText('逐镜头拉片')).toBeTruthy()
  })

  it('summarizes shot count and total runtime on the collapsed row', () => {
    const view = renderRow(result())
    expect(view.getByText('2 个镜头 · 5.5 秒')).toBeTruthy()
  })

  it('drops the duration from the summary when no cell carries a number', () => {
    const view = renderRow(result({
      meta: { ...META, shots: META.shots.map(shot => ({ ...shot, duration: '未检测到' })) },
    }))
    expect(view.getByText('2 个镜头')).toBeTruthy()
  })

  it('renders no table and no summary suffix when the parse degraded to zero shots', () => {
    const view = renderRow(result({ meta: { shots: [], summary: '', reusablePrompt: '' } }))
    expect(view.queryByText(/个镜头/)).toBeNull()

    fireEvent.click(view.getByText('工具调用'))

    expect(view.queryByRole('table')).toBeNull()
    // The answer text still survives as the row's generic output. Asserted on
    // textContent because getByText normalizes the answer's blank lines away.
    expect(view.container.textContent).toContain(REUSABLE)
  })

  it('renders no table when the result carries no presentation meta at all', () => {
    const view = renderRow(result({ meta: undefined }))

    fireEvent.click(view.getByText('工具调用'))

    expect(view.queryByRole('table')).toBeNull()
    expect(view.container.textContent).toContain(REUSABLE)
  })
})
