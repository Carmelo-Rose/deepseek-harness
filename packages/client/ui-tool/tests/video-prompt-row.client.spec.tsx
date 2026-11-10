// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render } from '@testing-library/react'
import type { RunningToolCall } from '@deepseek-ai/dsh-client-ui-chat/client'
import { useDisclosure } from '@deepseek-ai/dsh-client-ui-chat/src/client/chat/use-disclosure.ts'
import type { ToolResultNode } from '@deepseek-ai/dsh-client-ui-conversation/client'
import { makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import { zh as commonZh } from '@deepseek-ai/dsh-client-locale/src/locales/zh.ts'
import { zh } from '@deepseek-ai/dsh-client-ui-conversation/src/client/locales.ts'
import { PartialArguments } from '@deepseek-ai/dsh-util-values'
import { VideoPromptRow } from '../src/client/tool/toolviews/video-prompt-row.tsx'

const t = makeTranslate(zh, commonZh)

const REUSABLE = '一位短发女孩在黄昏街头转头，暖光勾勒侧脸，镜头由特写缓慢推进到中景。'

const STORYBOARD = `## 逐镜头拉片
| 镜号 | 景别/角度 | 运动 | 画面内容 | 音频 | 时长(秒) |
| 1 | 特写/正面 | 固定 | 女孩转头 | 钢琴前奏 | 2.5 |`

const SUMMARY = `## 总结
**画面风格：** 暖色调，柔和自然光。
**音频风格：** 钢琴为主，节奏舒缓。
**人物与场景锚点：** 短发女孩；黄昏街头霓虹。

## 可复用视频生成提示词
${REUSABLE}`

const ANALYSIS = `[CN]
${STORYBOARD}

${SUMMARY}

[EN]
## Shot Breakdown
| Shot | Framing/Angle | Movement | Visual Content | Audio | Duration(s) |
| 1 | close-up/front | static | girl turns | piano | 2.5 |

## Summary
**Visual Style:** warm tones.

## Reusable Video Generation Prompt
A short-haired girl turns on a dusk street.`

const META = {
  shots: [
    { shot: '1', framing: '特写/正面', movement: '固定', visual: '女孩转头', audio: '钢琴前奏', duration: '2.5' },
    { shot: '2', framing: '中景/仰视', movement: '缓慢推进', visual: '霓虹招牌入画', audio: '鼓点进入', duration: '3' },
  ],
  storyboard: STORYBOARD,
  summary: SUMMARY,
  reusablePrompt: REUSABLE,
}

const SCRIPT = 'S1：（无人声）\nS2：这个真的绝了，姐妹们冲。'
const FEASIBILITY = '整体可行性：中。真人特写口型是主要风险。\nS2：真人正面说话 → 改用原素材'
const GROUPS = [
  { from: '1', to: '2', seconds: 6, prompt: '以下 2 个镜头为一段连续生成，总时长 6 秒。\n<人物> 转头。' },
  { from: '3', to: '3', seconds: 4, prompt: '以下 1 个镜头为一段连续生成，总时长 4 秒。\n全景走向窗边。' },
]

/** A complete answer: every appended field the host lifts into meta. */
const SEGMENTED = { ...META, script: SCRIPT, feasibility: FEASIBILITY, aspect: 'portrait', groups: GROUPS }

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

function result(over: Partial<ToolResultNode> = {}): ToolResultNode {
  const call = over.call === undefined ? { name: 'video_to_prompt', argsRaw: '{"videoUrl":"https://cdn.example/clip.mp4"}' } : over.call
  return {
    kind: 'tool-result',
    seq: 3,
    time: 3_000,
    callId: 'video-prompt-1',
    name: call?.name ?? '', args: call === null ? PartialArguments.EMPTY : PartialArguments.fromText(call.argsRaw),
    call,
    callTime: 2_000,
    content: [{ type: 'text', text: ANALYSIS }],
    isError: false,
    meta: META,
    subCalls: [],
    ...over,
  }
}

function props(block: ToolResultNode | RunningToolCall): Parameters<typeof VideoPromptRow>[0] {
  return {
    useDisclosure,
    callId: block.callId,
    toolName: 'video_to_prompt',
    ...('kind' in block ? { phase: 'result' as const, block: block } : { phase: block.phase, block: block }),
    openFile: vi.fn(),
    t,
    renderSlot: () => null,
  } as Parameters<typeof VideoPromptRow>[0]
}

function renderRow(block: ToolResultNode) {
  return render(<VideoPromptRow {...props(block)} />)
}

describe('VideoPromptRow output modules', () => {
  it('pins both blocks with their own copy actions, no expand needed', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    vi.stubGlobal('navigator', { clipboard: { writeText } })
    const view = renderRow(result())

    expect(view.getByText('音画总结')).toBeTruthy()
    expect(view.getByText('逐镜分析')).toBeTruthy()

    const summaryCopy = view.getByRole('button', { name: '复制总结' })
    expect(summaryCopy.textContent).toContain('复制总结')
    const shotsCopy = view.getByRole('button', { name: '复制逐镜' })
    expect(shotsCopy.textContent).toContain('复制逐镜')

    fireEvent.click(summaryCopy)
    expect(writeText).toHaveBeenCalledWith(SUMMARY)
    expect(await view.findByRole('button', { name: '复制成功' })).toBeTruthy()

    fireEvent.click(shotsCopy)
    expect(writeText).toHaveBeenCalledWith(STORYBOARD)
  })

  it('holds copy success feedback for 1000ms', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const writeText = vi.fn().mockResolvedValue(undefined)
    vi.stubGlobal('navigator', { clipboard: { writeText } })
    const view = renderRow(result())

    fireEvent.click(view.getByRole('button', { name: '复制总结' }))
    // Flush the clipboard promise without relying on waitFor's setTimeout
    // (this case fakes setTimeout to pin the 1000ms echo).
    await act(async () => { await Promise.resolve() })
    expect(view.getByRole('button', { name: '复制成功' })).toBeTruthy()

    act(() => { vi.advanceTimersByTime(999) })
    expect(view.getByRole('button', { name: '复制成功' })).toBeTruthy()

    act(() => { vi.advanceTimersByTime(1) })
    expect(view.getByRole('button', { name: '复制总结' })).toBeTruthy()
  })

  it('renders labeled summary fields instead of the raw Markdown wall', () => {
    const view = renderRow(result())

    expect(view.getByText('画面风格')).toBeTruthy()
    expect(view.getByText('音频风格')).toBeTruthy()
    expect(view.getByText('人物与场景')).toBeTruthy()
    expect(view.getByText('可复用提示词')).toBeTruthy()
    expect(view.getByText('暖色调，柔和自然光。')).toBeTruthy()
    expect(view.getByText(REUSABLE)).toBeTruthy()
    expect(view.getByText('可复用提示词').querySelector('svg')).toBeTruthy()
    expect(view.queryByText(/## 总结/)).toBeNull()
    expect(view.queryByText(/\*\*画面风格：\*\*/)).toBeNull()
  })

  it('keeps column headers short and plain', () => {
    const view = renderRow(result())
    expect(view.getByRole('columnheader', { name: '画面' })).toBeTruthy()
    expect(view.getByRole('columnheader', { name: '声音' })).toBeTruthy()
    expect(view.getByRole('columnheader', { name: '时长(s)' })).toBeTruthy()
  })

  it('hides the bilingual ToolRow dump when the product modules are present', () => {
    const view = renderRow(result())
    fireEvent.click(view.getByText('工具调用'))
    expect(view.container.textContent).not.toContain('[EN]')
    expect(view.container.textContent).not.toContain('Shot Breakdown')
  })

  it('renders the shot table inside the breakdown module without expanding the row', () => {
    const view = renderRow(result())

    const table = view.getByRole('table')
    expect(table).toBeTruthy()
    // Header row plus one row per parsed shot.
    expect(view.getAllByRole('row')).toHaveLength(3)
    expect(view.getByText('霓虹招牌入画')).toBeTruthy()
  })

  it('feeds the video handoff slot from the summary module only', () => {
    const renderSlot = vi.fn(() => <button type="button">用它生视频</button>)
    const view = render(<VideoPromptRow {...props(result())} renderSlot={renderSlot} />)

    expect(renderSlot).toHaveBeenCalledTimes(1)
    expect(renderSlot).toHaveBeenCalledWith('tool.call.videoPrompt.actions', { prompt: REUSABLE })
    expect(view.getByRole('button', { name: '用它生视频' })).toBeTruthy()
  })

  it('hands the summary block to the slot when no reusable prompt was parsed', () => {
    const renderSlot = vi.fn(() => null)
    render(
      <VideoPromptRow
        {...props(result({ meta: { ...META, reusablePrompt: '' } }))}
        renderSlot={renderSlot}
      />,
    )

    expect(renderSlot).toHaveBeenCalledWith('tool.call.videoPrompt.actions', { prompt: SUMMARY })
  })

  it('pins nothing while the call is running or failed', () => {
    const renderSlot = vi.fn(() => <button type="button">用它生视频</button>)
    const running = {
      callId: 'video-prompt-1',
      name: 'video_to_prompt',
      argsRaw: '{"videoUrl":"https://cdn.example/clip.mp4"}',
      args: PartialArguments.fromText('{"videoUrl":"https://cdn.example/clip.mp4"}'),
      turn: 1,
      step: 1,
      time: 1_000,
      phase: 'start' as const,
      subCalls: [],
    }
    const runningView = render(
      <VideoPromptRow {...props(running)} renderSlot={renderSlot} />,
    )
    expect(runningView.queryByText('音画总结')).toBeNull()
    runningView.unmount()

    const failedView = render(
      <VideoPromptRow {...props(result({ isError: true }))} renderSlot={renderSlot} />,
    )
    expect(failedView.queryByText('音画总结')).toBeNull()
    expect(renderSlot).not.toHaveBeenCalled()
  })

  it('renders the breakdown module as text when the table failed to parse', () => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    vi.stubGlobal('navigator', { clipboard: { writeText } })
    const view = renderRow(result({ meta: { ...META, shots: [] } }))

    expect(view.queryByRole('table')).toBeNull()
    // The block text stands in for the table it could not build.
    expect(view.container.textContent).toContain('女孩转头')
    fireEvent.click(view.getByRole('button', { name: '复制逐镜' }))
    expect(writeText).toHaveBeenCalledWith(STORYBOARD)
  })
})

describe('VideoPromptRow segmented answer', () => {
  const FIRST_PROMPT = GROUPS[0]?.prompt ?? ''
  const SECOND_PROMPT = GROUPS[1]?.prompt ?? ''

  /** A handoff-slot mock whose owner props stay typed for assertion. */
  const handoffSlot = () => vi.fn((_key: string, _owner: object) => <button type="button">用它生视频</button>)

  it('renders one handoff per segment, carrying orientation and duration', () => {
    const renderSlot = handoffSlot()
    const view = render(<VideoPromptRow {...props(result({ meta: SEGMENTED }))} renderSlot={renderSlot} />)

    expect(view.getByText('分组生成')).toBeTruthy()
    expect(view.getByText('第 1 组 · 镜 1–2 · 6 秒')).toBeTruthy()
    expect(view.getByText('第 2 组 · 镜 3–3 · 4 秒')).toBeTruthy()
    // The assembled prompt is visible, so the producer reads what the button stages.
    expect(view.container.textContent).toContain(FIRST_PROMPT)
    expect(view.container.textContent).toContain(SECOND_PROMPT)
    // One per segment plus the whole-video handoff on the summary module.
    expect(view.getAllByRole('button', { name: '用它生视频' })).toHaveLength(3)
    expect(renderSlot.mock.calls.map(call => call[1])).toEqual([
      { prompt: REUSABLE, aspectRatio: 'portrait' },
      { prompt: FIRST_PROMPT, durationSeconds: 6, aspectRatio: 'portrait' },
      { prompt: SECOND_PROMPT, durationSeconds: 4, aspectRatio: 'portrait' },
    ])
  })

  it('gives the transcript its own module and copy action', () => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    vi.stubGlobal('navigator', { clipboard: { writeText } })
    const view = render(<VideoPromptRow {...props(result({ meta: SEGMENTED }))} renderSlot={() => null} />)

    expect(view.getByText('口播文案')).toBeTruthy()
    fireEvent.click(view.getByRole('button', { name: '复制文案' }))
    expect(writeText).toHaveBeenCalledWith(SCRIPT)
  })

  it('paints the feasibility verdict as a labeled summary field', () => {
    const view = render(<VideoPromptRow {...props(result({ meta: SEGMENTED }))} renderSlot={() => null} />)

    expect(view.getByText('复刻可行性')).toBeTruthy()
    expect(view.container.textContent).toContain(FEASIBILITY)
  })

  it('treats an unreported orientation as no prefill at all', () => {
    const renderSlot = handoffSlot()
    render(<VideoPromptRow {...props(result({ meta: { ...SEGMENTED, aspect: '' } }))} renderSlot={renderSlot} />)

    expect(renderSlot.mock.calls.map(call => call[1])).toEqual([
      { prompt: REUSABLE },
      { prompt: FIRST_PROMPT, durationSeconds: 6 },
      { prompt: SECOND_PROMPT, durationSeconds: 4 },
    ])
  })

  it('omits the segment and transcript modules when the answer carried neither', () => {
    const renderSlot = vi.fn(() => null)
    const view = render(<VideoPromptRow {...props(result())} renderSlot={renderSlot} />)

    expect(view.queryByText('分组生成')).toBeNull()
    expect(view.queryByText('口播文案')).toBeNull()
    expect(view.queryByText('复刻可行性')).toBeNull()
    expect(renderSlot).toHaveBeenCalledTimes(1)
  })

  it('drops a segment whose duration the generator cannot accept', () => {
    const meta = {
      ...SEGMENTED,
      groups: [
        { from: '1', to: '9', seconds: 16, prompt: '太长的一段。' },
        { from: '1', to: '2', seconds: 6, prompt: '正常的一段。' },
      ],
    }
    const view = render(<VideoPromptRow {...props(result({ meta }))} renderSlot={() => null} />)

    expect(view.queryByText('太长的一段。')).toBeNull()
    expect(view.getByText('正常的一段。')).toBeTruthy()
  })

  it('drops group entries that are not usable rows', () => {
    const meta = {
      ...SEGMENTED,
      groups: ['x', null, [], { from: '1', to: '2', seconds: 6 }, { from: '1', to: '2', seconds: 0, prompt: '零秒。' }],
    }
    const view = render(<VideoPromptRow {...props(result({ meta }))} renderSlot={() => null} />)

    expect(view.queryByText('分组生成')).toBeNull()
  })

  it('ignores a groups field that is not an array', () => {
    const view = render(
      <VideoPromptRow {...props(result({ meta: { ...SEGMENTED, groups: 'nope' } }))} renderSlot={() => null} />,
    )

    expect(view.queryByText('分组生成')).toBeNull()
    expect(view.getByText('口播文案')).toBeTruthy()
  })
})

describe('VideoPromptRow collapsed summary', () => {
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
})

describe('VideoPromptRow parse fallback', () => {
  it('falls back to one copy action over the whole answer when both blocks are empty', () => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    vi.stubGlobal('navigator', { clipboard: { writeText } })
    const view = renderRow(result({ meta: { shots: [], storyboard: '', summary: '', reusablePrompt: '' } }))

    expect(view.queryByText(/个镜头/)).toBeNull()
    expect(view.getByText('音画总结')).toBeTruthy()
    expect(view.container.textContent).toContain(REUSABLE)
    fireEvent.click(view.getByRole('button', { name: '复制' }))

    expect(writeText).toHaveBeenCalledWith(ANALYSIS)
  })

  it.each([
    { ...META, shots: [], storyboard: '' },
    { ...META, summary: '', reusablePrompt: '' },
  ])('keeps the complete answer visible when only one output block parsed: %j', (meta) => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    vi.stubGlobal('navigator', { clipboard: { writeText } })
    const view = renderRow(result({ meta }))
    expect(view.container.textContent).toContain(REUSABLE)
    expect(view.container.textContent).toContain('Shot Breakdown')
    fireEvent.click(view.getByRole('button', { name: '复制' }))
    expect(writeText).toHaveBeenCalledWith(ANALYSIS)
  })

  it('falls back the same way when the result carries no presentation meta at all', () => {
    const view = renderRow(result({ meta: undefined }))

    expect(view.queryByRole('table')).toBeNull()
    expect(view.getByRole('button', { name: '复制' })).toBeTruthy()

    expect(view.container.textContent).toContain(REUSABLE)
  })
})
