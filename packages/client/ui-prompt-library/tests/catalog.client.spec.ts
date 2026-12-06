/** Catalog order, welcome-card rotation, and slash insert outcomes. */
import { describe, expect, it } from 'vitest'
import { apply as applyHost } from '../src/index.ts'
import type { InputTriggerPick } from '@deepseek-ai/dsh-client-ui-input-trigger/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import {
  BUILTIN_PROMPTS, PROMPT_CATEGORIES, firstPlaceholder, heroSuggestions, promptById,
} from '../src/builtins.ts'
import { applyBuiltinPrompt } from '../src/client/apply-prompt.ts'
import type { PromptDraftInput } from '../src/client/apply-prompt.ts'
import type { PromptKey } from '../src/client/locales.ts'
import { createPromptSource, promptOutcome } from '../src/client/source.ts'

const t = (key: PromptKey): string => key

function pick(value: string | undefined, action: 'pick' | 'drill' = 'pick'): InputTriggerPick {
  return {
    candidate: { name: '写周报', ...(value === undefined ? {} : { value }) },
    session: { sessionId: 's' as SessionId },
    position: 'leading',
    via: 'menu',
    action,
    span: { start: 0, end: 4, draftRev: 1 },
  }
}

it('has no host behavior', () => {
  expect(() => { applyHost() }).not.toThrow()
})

describe('built-in catalog', () => {
  it('keeps unique ids and slash tokens, one placeholder, and every category', () => {
    expect(new Set(BUILTIN_PROMPTS.map(item => item.id)).size).toBe(BUILTIN_PROMPTS.length)
    expect(new Set(BUILTIN_PROMPTS.map(item => item.slash)).size).toBe(BUILTIN_PROMPTS.length)
    expect(BUILTIN_PROMPTS.every(item => !item.slash.includes(' ') && !item.slash.includes('/'))).toBe(true)
    for (const category of PROMPT_CATEGORIES) {
      expect(BUILTIN_PROMPTS.some(item => item.category === category)).toBe(true)
    }
    for (const item of BUILTIN_PROMPTS) {
      const range = firstPlaceholder(item.prompt)
      expect(range).toBeDefined()
      expect(item.prompt.slice(range?.start, range?.end).startsWith('[')).toBe(true)
    }
    expect(firstPlaceholder('没有占位')).toBeUndefined()
    expect(promptById('missing')).toBeUndefined()
  })

  it('rotates one card per category and stays stable for one session', () => {
    const first = heroSuggestions('alpha')
    expect(first.map(item => item.category)).toEqual([...PROMPT_CATEGORIES])
    expect(heroSuggestions('alpha').map(item => item.id)).toEqual(first.map(item => item.id))
    const writing = new Set<string>()
    for (let index = 0; index < 40; index++) {
      const card = heroSuggestions(String(index)).find(item => item.category === 'writing')
      writing.add(card?.id ?? '')
    }
    expect(writing.size).toBeGreaterThan(1)
  })
})

describe('slash source', () => {
  const source = createPromptSource(t)

  it('lists category sections and filters by title', async () => {
    const all = await source.candidates({ sessionId: 's' as SessionId }, {
      query: '', position: 'leading', drilled: false, signal: new AbortController().signal,
    })
    expect(all).toHaveLength(BUILTIN_PROMPTS.length)
    expect(all[0]).toMatchObject({ name: '写周报', section: 'category.writing', value: 'weekly-report' })
    const weekly = await source.candidates({ sessionId: 's' as SessionId }, {
      query: '周报', position: 'leading', drilled: false, signal: new AbortController().signal,
    })
    expect(weekly.map(item => item.value)).toContain('weekly-report')
    const none = await source.candidates({ sessionId: 's' as SessionId }, {
      query: '不存在的词条zzz', position: 'leading', drilled: false, signal: new AbortController().signal,
    })
    expect(none).toEqual([])
  })

  it('inserts the prompt and selects the first placeholder', () => {
    const weekly = BUILTIN_PROMPTS[0]
    if (weekly === undefined) throw new Error('catalog missing weekly report')
    const outcome = source.onPick(pick('weekly-report'))
    expect(outcome).toEqual(promptOutcome(weekly))
    expect(outcome).toMatchObject({ text: weekly.prompt, select: firstPlaceholder(weekly.prompt) })
    expect(source.onPick(pick(undefined))).toBeUndefined()
    expect(source.onPick(pick('missing'))).toBeUndefined()
    expect(source.onPick(pick('weekly-report', 'drill'))).toBeUndefined()
    expect(source.matchSpace?.({ sessionId: 's' as SessionId }, '/写周报')).toEqual(promptOutcome(weekly))
    expect(source.matchSpace?.({ sessionId: 's' as SessionId }, '/没有')).toBeUndefined()
    expect(source.matchSpace?.({ sessionId: 's' as SessionId }, '写周报')).toBeUndefined()
    expect(promptOutcome({ ...weekly, prompt: '没有占位' })).toEqual({ text: '没有占位' })
  })
})

describe('applyBuiltinPrompt', () => {
  function input(phase: 'plain' | 'submitting') {
    const calls: string[] = []
    const face: PromptDraftInput = {
      state: { getSnapshot: () => ({ phase }) },
      setDraft: (text: string) => { calls.push(`draft:${text}`) },
      selectSpan: (start: number, end: number) => { calls.push(`select:${start}:${end}`); return true },
      focus: () => { calls.push('focus') },
    }
    return { calls, face }
  }

  it('writes the draft, selects the placeholder, and focuses', () => {
    const { calls, face } = input('plain')
    expect(applyBuiltinPrompt(face, '请写[主题]')).toBe(true)
    expect(calls).toEqual(['draft:请写[主题]', 'select:2:6', 'focus'])
  })

  it('leaves a busy composer unchanged', () => {
    const { calls, face } = input('submitting')
    expect(applyBuiltinPrompt(face, '请写[主题]')).toBe(false)
    expect(calls).toEqual([])
  })

  it('skips selection when the prompt has no placeholder', () => {
    const { calls, face } = input('plain')
    expect(applyBuiltinPrompt(face, '直接写')).toBe(true)
    expect(calls).toEqual(['draft:直接写', 'focus'])
  })
})
