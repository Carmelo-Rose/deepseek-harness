// @vitest-environment jsdom
import { contextMenuHook } from '@deepseek-ai/dsh-client-test-runtime'
import { Context } from '@deepseek-ai/cordis'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { zh as commonZh } from '@deepseek-ai/dsh-client-locale/src/locales/zh.ts'
import type { SnapshotSelectorHook } from '@deepseek-ai/dsh-client-store'
import type {
  ComposerSubmitInterceptor,
  InputActions,
  InputState,
} from '@deepseek-ai/dsh-client-ui-conversation/client'
import { SlotRegistry } from '@deepseek-ai/dsh-client-ui-renderer/client'
import type { ToolCallViewProps } from '@deepseek-ai/dsh-client-ui-tool/client'
import { SessionId } from '@deepseek-ai/dsh-session/types'
import * as HostPlugin from '../src/index.ts'
import { apply as nodeApply, inject as nodeInject, name as nodeName } from '../src/index.ts'
import { apply as clientApply, inject as clientInject } from '../src/client/index.ts'
import { parseRecruitmentMeta } from '../src/client/card-model.ts'
import { RECRUITMENT_TOOL_ID } from '../src/client/constants.ts'
import { de, en, es, fr, ja, NS, pt, ru, zh } from '../src/client/locales.ts'
import { RecruitmentChip, type RecruitmentChipProps } from '../src/client/RecruitmentChip.tsx'
import { RecruitmentLeaderboardCard } from '../src/client/RecruitmentLeaderboardCard.tsx'

const copy = new Map<string, string>([...Object.entries(commonZh), ...Object.entries(zh)])
const t: RecruitmentChipProps['t'] = (key, params) => Object.entries(params ?? {}).reduce(
  (text, [name, value]) => text.replaceAll(`{${name}}`, String(value)),
  copy.get(key) ?? key,
)

function hookOf<T>(snapshot: T): SnapshotSelectorHook<T> {
  return <S,>(select: (state: T) => S): S => select(snapshot)
}

function inputState(draft: string): InputState {
  return { draft, attachmentIds: [], draftRev: 0, phase: 'plain', occurrences: [], queue: [] }
}

const baseInputActions: InputActions = {
  captureInsertion: () => ({ start: 0, end: 0, draftRev: 0 }),
  insertText: () => false,
  insertQuote: () => false,
  setDraft: () => undefined,
  persistDraft: () => undefined,
  addAttachments: () => false,
  removeAttachment: () => undefined,
  pruneAttachments: () => undefined,
  submit: () => undefined,
}

function unused(): never {
  throw new Error('unused framework seat in recruitment UI spec')
}

const chipBaseSeats: Omit<RecruitmentChipProps, 'inputActions' | 'useInput' | 'useToolFocus' | 'setFocus'> = {
  sessionId: SessionId('rec-ui-spec'),
  pickAttachments: () => undefined,
  useConversation: unused,
  useChat: unused,
  useSession: unused,
  useSessions: unused,
  useSessionStatus: unused,
  useSessionRetainInfo: unused,
  useProjection: unused,
  useWorkspaces: unused,
  useTrajectory: unused,
  usePanelInfo: unused,
  useResource: unused,
  useToolRoster: unused,
  setPlaceholder: () => undefined,
  registerActivation: () => () => undefined,
  registerSubmitInterceptor: () => () => undefined,
  useRemoteAccess: () => true,
  useAccess: () => true,
  useSessionAccess: () => true,
  useWorkspaceAccess: () => true,
  useContextMenu: contextMenuHook(),
  t,
}

afterEach(() => {
  cleanup()
})

describe('ui-recruitment dictionaries and plugin registration', () => {
  it('provides complete keys across all eight shipped locales and keeps Host entry inert', () => {
    const expectedKeys = Object.keys(zh).sort()
    for (const dict of [en, ja, es, fr, de, ru, pt]) {
      expect(Object.keys(dict).sort()).toEqual(expectedKeys)
    }
    expect(nodeName).toBe('ui-recruitment')
    expect(nodeInject).toEqual([])
    expect('default' in HostPlugin).toBe(false)
    expect(() => { nodeApply(new Context()) }).not.toThrow()
  })

  it('registers composer chip and all three keyed toolviews, cleaning up on fiber disposal', async () => {
    expect(clientInject).toEqual(['slots', 'conversation', 'locale'])
    const ctx = new Context()
    const slots = new SlotRegistry(ctx)
    slots.register({
      name: 'root',
      children: {
        'conversation.input.left': { kind: 'multi', scope: 'session' },
        'tool.call.toolview': { kind: 'keyed', scope: 'session' },
      },
    } as never, () => null)

    const registeredDictionaries: string[] = []
    ctx.provide('locale', {
      register(ns: string) {
        registeredDictionaries.push(ns)
        return () => undefined
      },
      bind() {
        return (key: string) => zh[key as keyof typeof zh] ?? key
      },
    })
    const focusSet = vi.fn()
    const placeholderSet = vi.fn()
    const interceptorReg = vi.fn(() => () => undefined)
    ctx.provide('conversation', {
      composerToolRoster: () => ({ getSnapshot: () => [], subscribe: () => () => undefined }),
      toolFocus: {
        storeFor: () => ({ getSnapshot: () => null, subscribe: () => () => undefined }),
        set: focusSet,
      },
      toolPlaceholder: { set: placeholderSet },
      registerSubmitInterceptor: interceptorReg,
    })

    const fiber = ctx.plugin({ inject: [...clientInject], apply: clientApply })
    await fiber.await()

    expect(registeredDictionaries).toEqual([NS])
    const chipEntries = slots.entries('conversation.input.left')
    expect(chipEntries).toHaveLength(1)
    const chipOpts = chipEntries[0]?.options as { label?: () => string; tag?: () => string } | undefined
    expect(chipOpts?.label?.()).toBe(zh['chip.label'])
    expect(chipOpts?.tag?.()).toBe(zh['chip.beta'])
    const injectChip = chipEntries[0]?.inject as ((sessionId: SessionId) => {
      setFocus: (id: string | null) => void
      setPlaceholder: (text: string | null) => void
      registerSubmitInterceptor: (fn: ComposerSubmitInterceptor) => () => void
    }) | undefined
    const injectedChip = injectChip?.(SessionId('s1'))
    expect(injectedChip).toBeDefined()
    injectedChip?.setFocus(RECRUITMENT_TOOL_ID)
    injectedChip?.setPlaceholder('p')
    injectedChip?.registerSubmitInterceptor(async () => null)
    expect(focusSet).toHaveBeenCalledWith(SessionId('s1'), RECRUITMENT_TOOL_ID)
    expect(placeholderSet).toHaveBeenCalledWith(SessionId('s1'), 'p')
    expect(interceptorReg).toHaveBeenCalled()

    const toolEntries = slots.entries('tool.call.toolview')
    expect(toolEntries.map(entry => (entry.options as { key?: string }).key).sort()).toEqual([
      'recruitment_job',
      'recruitment_match',
      'recruitment_report',
    ])

    await fiber.dispose()
    expect(slots.entries('conversation.input.left')).toHaveLength(0)
    expect(slots.entries('tool.call.toolview')).toHaveLength(0)
  })
})

describe('RecruitmentChip composer behavior', () => {
  it('activates on click, hides when another tool holds focus, applies templates, and intercepts empty submits', async () => {
    const setFocus = vi.fn()
    const setDraft = vi.fn()
    let interceptor: ComposerSubmitInterceptor | undefined

    const { rerender } = render(
      <RecruitmentChip
        {...chipBaseSeats}
        useToolFocus={hookOf<string | null>('other-tool')}
        useInput={hookOf(inputState(''))}
        inputActions={{ ...baseInputActions, setDraft }}
        setFocus={setFocus}
      />,
    )
    expect(screen.queryByText(zh['chip.label'])).toBeNull()

    rerender(
      <RecruitmentChip
        {...chipBaseSeats}
        useToolFocus={hookOf<string | null>(null)}
        useInput={hookOf(inputState(''))}
        inputActions={{ ...baseInputActions, setDraft }}
        setFocus={setFocus}
      />,
    )
    fireEvent.click(screen.getByText(zh['chip.label']))
    expect(setFocus).toHaveBeenCalledWith(RECRUITMENT_TOOL_ID)

    rerender(
      <RecruitmentChip
        {...chipBaseSeats}
        useToolFocus={hookOf<string | null>(RECRUITMENT_TOOL_ID)}
        useInput={hookOf(inputState('已有岗位说明'))}
        inputActions={{ ...baseInputActions, setDraft }}
        setFocus={setFocus}
        registerSubmitInterceptor={(fn) => {
          interceptor = fn
          return () => undefined
        }}
      />,
    )

    // Open template menu, close via Escape, and pick match, rubric, and export templates
    fireEvent.click(screen.getByText(zh['chip.template.match']))
    fireEvent.keyDown(document, { key: 'Escape' })
    fireEvent.click(screen.getByText(zh['chip.template.match']))
    fireEvent.click(screen.getAllByText(zh['chip.template.match']).at(-1)!)
    fireEvent.click(screen.getByText(zh['chip.template.match']))
    fireEvent.click(screen.getByText(zh['chip.template.rubric']))
    expect(setDraft).toHaveBeenCalledWith(expect.stringContaining(zh['prompt.rubric']))

    // Re-applying rubric when draft already starts with prompt.rubric is a no-op
    rerender(
      <RecruitmentChip
        {...chipBaseSeats}
        useToolFocus={hookOf<string | null>(RECRUITMENT_TOOL_ID)}
        useInput={hookOf(inputState(`${zh['prompt.rubric']}\n后端`))}
        inputActions={{ ...baseInputActions, setDraft }}
        setFocus={setFocus}
        registerSubmitInterceptor={(fn) => {
          interceptor = fn
          return () => undefined
        }}
      />,
    )
    fireEvent.click(screen.getByText(zh['chip.template.rubric']))
    fireEvent.click(screen.getAllByText(zh['chip.template.rubric']).at(-1)!)

    rerender(
      <RecruitmentChip
        {...chipBaseSeats}
        useToolFocus={hookOf<string | null>(RECRUITMENT_TOOL_ID)}
        useInput={hookOf(inputState(''))}
        inputActions={{ ...baseInputActions, setDraft }}
        setFocus={setFocus}
        registerSubmitInterceptor={(fn) => {
          interceptor = fn
          return () => undefined
        }}
      />,
    )
    fireEvent.click(screen.getByText(zh['chip.template.rubric']))
    fireEvent.click(screen.getByText(zh['chip.template.match']))
    fireEvent.click(screen.getByText(zh['chip.template.match']))
    fireEvent.click(screen.getByText(zh['chip.template.export']))
    expect(setDraft).toHaveBeenCalledWith(zh['prompt.export'])

    // Submit interceptor without composerFocus falls back to active state
    expect(await interceptor?.({
      text: '   ',
      attachmentIds: [],
    } as never)).toEqual({ kind: 'error', text: zh['submit.empty'] })

    expect(await interceptor?.({
      text: '高级后端工程师 JD...',
      attachmentIds: [],
      composerFocus: { id: RECRUITMENT_TOOL_ID, label: '招聘匹配' },
    } as never)).toBeNull()

    expect(await interceptor?.({
      text: '',
      attachmentIds: [],
      composerFocus: { id: 'other-mode', label: 'Other' },
    } as never)).toBeNull()

    fireEvent.click(screen.getByLabelText(zh['chip.close.aria']))
    expect(setFocus).toHaveBeenCalledWith(null)
  })
})

describe('RecruitmentLeaderboardCard and wire narrowing', () => {
  it('narrows valid leaderboard, background, job_list, and malformed metadata safely', () => {
    expect(parseRecruitmentMeta(null)).toBeNull()
    expect(parseRecruitmentMeta({ recruitment: { kind: 'unknown' } })).toBeNull()
    expect(parseRecruitmentMeta({ recruitment: { kind: 'leaderboard', counts: null } })).toBeNull()
    expect(parseRecruitmentMeta({ recruitment: { kind: 'leaderboard', counts: {} } })).toBeNull()
    expect(parseRecruitmentMeta({ recruitment: { kind: 'background' } })).toBeNull()
    expect(parseRecruitmentMeta({ recruitment: { kind: 'background', batchId: 'b-min' } }))
      .toMatchObject({ kind: 'background', total: 0 })
    expect(parseRecruitmentMeta({ recruitment: { kind: 'background', batchId: 'b-1', jobTitle: '后端', rubricVersion: 2, counts: { total: 8, processed: 0, strongMatch: 0, potential: 0, mismatch: 0, unchecked: 0, duplicatesSkipped: 0 } } }))
      .toMatchObject({ kind: 'background', total: 8 })
    expect(parseRecruitmentMeta({
      recruitment: {
        kind: 'leaderboard',
        batchId: 'b-rows',
        counts: { total: 1 },
        candidates: [
          null,
          { candidateId: 1 },
          { candidateId: 'c1', candidateName: 'A', tier: 'invalid_tier' },
          { candidateId: 'c2', candidateName: 'B', tier: 'potential', topQuotes: [{ label: 'L', quote: 'Q' }] },
          { candidateId: 'c3', candidateName: 'C', tier: 'mismatch', topQuotes: 'not-an-array' },
        ],
      },
    })).toMatchObject({ kind: 'leaderboard', candidates: [{ candidateId: 'c2' }, { candidateId: 'c3' }] })
    expect(parseRecruitmentMeta({
      recruitment: {
        kind: 'job_list',
        jobs: [
          { jobId: 'j-1', title: '算法工程师', department: 'AI', rubricVersion: 1, status: 'active', mustHaveCount: 4, knockoutCount: 1 },
          { jobId: 'j-2', title: '前端工程师', status: 'archived' },
        ],
      },
    })).toMatchObject({ kind: 'job_list' })
  })

  it('renders running, error, stopped, fallback, background, job_list, and interactive leaderboard states', () => {
    const cardSeats: Omit<ToolCallViewProps, 'block'> & { t: RecruitmentChipProps['t'] } = {
      ...({
        sessionId: SessionId('s-card'),
        loadImage: Object.assign(async () => '', { peek: () => undefined }),
      } as never as Omit<ToolCallViewProps, 'block'>),
      t,
    }

    // 1. Running
    const { rerender } = render(
      <RecruitmentLeaderboardCard
        {...cardSeats}
        block={{ callId: 'c1' as never, name: 'recruitment_match', args: {} } as never}
      />,
    )
    expect(screen.getByText(zh['card.running'])).toBeTruthy()

    // 2. Error & Stopped
    rerender(
      <RecruitmentLeaderboardCard
        {...cardSeats}
        block={{
          kind: 'settled',
          callId: 'c1' as never,
          name: 'recruitment_match',
          args: {},
          isError: true,
          content: [{ type: 'text', text: 'Job missing\ndetail' }],
        } as never}
      />,
    )
    expect(screen.getByText(zh['card.failed'])).toBeTruthy()
    expect(screen.getByText('Job missing')).toBeTruthy()

    rerender(
      <RecruitmentLeaderboardCard
        {...cardSeats}
        block={{
          kind: 'settled',
          callId: 'c-stop' as never,
          name: 'recruitment_match',
          args: {},
          isError: true,
          error: { name: 'AbortError', code: 'interrupted' },
          content: [{ type: 'text', text: 'Stopped single line' }],
        } as never}
      />,
    )
    expect(screen.getByText(zh['card.stopped'])).toBeTruthy()

    rerender(
      <RecruitmentLeaderboardCard
        {...cardSeats}
        block={{
          kind: 'settled',
          callId: 'c-stop-empty' as never,
          name: 'recruitment_match',
          args: {},
          isError: true,
          content: [],
        } as never}
      />,
    )
    expect(screen.getByText(zh['card.failed'])).toBeTruthy()

    // 3. Fallback when meta is absent
    rerender(
      <RecruitmentLeaderboardCard
        {...cardSeats}
        block={{
          kind: 'settled',
          callId: 'c2' as never,
          name: 'recruitment_report',
          args: {},
          isError: false,
          content: [{ type: 'text', text: 'Plain report output' }],
        } as never}
      />,
    )
    expect(screen.getByText('Plain report output')).toBeTruthy()

    // 4. Background card
    rerender(
      <RecruitmentLeaderboardCard
        {...cardSeats}
        block={{
          kind: 'settled',
          callId: 'c3' as never,
          name: 'recruitment_match',
          args: {},
          isError: false,
          content: [],
          meta: {
            recruitment: {
              kind: 'background',
              batchId: 'b-bg',
              backgroundJobId: 'recruitment-match-1',
              jobTitle: '高级后端',
              rubricVersion: 1,
              counts: { total: 12, processed: 0, strongMatch: 0, potential: 0, mismatch: 0, unchecked: 0, duplicatesSkipped: 0 },
            },
          },
        } as never}
      />,
    )
    expect(screen.getByText(zh['card.title.background'])).toBeTruthy()

    // 5. Job list card
    rerender(
      <RecruitmentLeaderboardCard
        {...cardSeats}
        block={{
          kind: 'settled',
          callId: 'c4' as never,
          name: 'recruitment_job',
          args: {},
          isError: false,
          content: [],
          meta: {
            recruitment: {
              kind: 'job_list',
              jobs: [
                { jobId: 'backend-1', title: '高级后端', department: '基础架构', rubricVersion: 2, status: 'active', mustHaveCount: 4, knockoutCount: 1 },
                { jobId: 'frontend-1', title: '资深前端', department: '', rubricVersion: 1, status: 'active', mustHaveCount: 3, knockoutCount: 0 },
              ],
            },
          },
        } as never}
      />,
    )
    expect(screen.getByText('高级后端 · 基础架构')).toBeTruthy()

    // 6. Interactive leaderboard with tier filter & evidence expansion
    rerender(
      <RecruitmentLeaderboardCard
        {...cardSeats}
        block={{
          kind: 'settled',
          callId: 'c5' as never,
          name: 'recruitment_match',
          args: {},
          isError: false,
          content: [],
          meta: {
            recruitment: {
              kind: 'leaderboard',
              batchId: 'batch-9',
              jobTitle: '搜索推荐架构师',
              department: '',
              rubricVersion: 3,
              exportedPath: '/work/recruitment-summary.xlsx',
              counts: { total: 2, processed: 2, strongMatch: 1, potential: 0, mismatch: 0, unchecked: 1, duplicatesSkipped: 0 },
              candidates: [
                {
                  candidateId: 'cand-001',
                  candidateName: '张三',
                  profileSummary: '5年 · 浙大本科',
                  sourceFileName: 'zhangsan.pdf',
                  tier: 'strong_match',
                  totalScore: 88.5,
                  knockoutTriggered: false,
                  strengths: ['高并发网关', '搜索召回'],
                  concerns: ['期望薪资未写'],
                  followUpQuestions: ['请确认期望薪资范围？'],
                  summary: '核心架构能力突出',
                  topQuotes: [
                    { label: '高并发网关', status: 'met', points: '50/50', quote: '主导网关重构 QPS 18 万', location: 'Page 1' },
                    { label: '搜索召回', status: 'met', points: '35/35', quote: '在线商品检索召回', location: '' },
                  ],
                },
                {
                  candidateId: 'cand-002',
                  candidateName: '扫描件候选人',
                  profileSummary: '待人工核验',
                  sourceFileName: 'broken.pdf',
                  tier: 'unchecked',
                  totalScore: null,
                  knockoutTriggered: true,
                  strengths: [],
                  concerns: ['PDF 加密无法解析'],
                  followUpQuestions: ['请联系索取无密码版本'],
                  summary: 'PDF 加密无法解析',
                  uncheckedDetail: 'PDF 受密码保护，请人工复核',
                  topQuotes: [],
                },
              ],
            },
          },
        } as never}
      />,
    )

    expect(screen.getByText('搜索推荐架构师')).toBeTruthy()
    expect(screen.getByText(/recruitment-summary\.xlsx/)).toBeTruthy()

    // Expand Zhang San's evidence pane
    fireEvent.click(screen.getByLabelText('展开 张三 的原文证据与追问建议'))
    expect(screen.getByText('「主导网关重构 QPS 18 万」')).toBeTruthy()
    expect(screen.getByText('1. 请确认期望薪资范围？')).toBeTruthy()
    // Collapse again
    fireEvent.click(screen.getByLabelText('展开 张三 的原文证据与追问建议'))

    // Filter to `potential` (0 matches -> empty hint) and then `unchecked`
    fireEvent.click(screen.getByText('待定复核 (0)'))
    expect(screen.getByText(zh['detail.empty'])).toBeTruthy()
    fireEvent.click(screen.getByText('待核验 (1)'))
    expect(screen.getByText('扫描件候选人')).toBeTruthy()

    // Also render leaderboard with non-empty department
    rerender(
      <RecruitmentLeaderboardCard
        {...cardSeats}
        block={{
          kind: 'settled',
          callId: 'c5-dept' as never,
          name: 'recruitment_match',
          args: {},
          isError: false,
          content: [],
          meta: {
            recruitment: {
              kind: 'leaderboard',
              batchId: 'batch-10',
              jobTitle: '搜索推荐架构师',
              department: '推荐工程部',
              rubricVersion: 3,
              counts: { total: 0, processed: 0, strongMatch: 0, potential: 0, mismatch: 0, unchecked: 0, duplicatesSkipped: 0 },
              candidates: [],
            },
          },
        } as never}
      />,
    )
    expect(screen.getByText('搜索推荐架构师 · 推荐工程部')).toBeTruthy()
  })
})
