// @vitest-environment jsdom
/** Welcome cards fill the draft while it is empty and hide once the user has text. */
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import type { InputState } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { BUILTIN_PROMPTS } from '../src/builtins.ts'
import { zh, type PromptKey } from '../src/client/locales.ts'
import { SuggestionCards, type SuggestionCardsProps } from '../src/client/SuggestionCards.tsx'

afterEach(() => { cleanup() })

function renderCards(draft: string) {
  const applyPrompt = vi.fn<(prompt: string) => void>()
  const props = {
    sessionId: 'session-1' as SessionId,
    useInput: (select: (state: InputState) => string) => select({ draft } as InputState),
    applyPrompt,
    t: (key: PromptKey) => zh[key],
  } as SuggestionCardsProps
  render(<SuggestionCards {...props} />)
  return applyPrompt
}

it('shows four cards and writes the chosen prompt', () => {
  const applyPrompt = renderCards('')
  const buttons = screen.getAllByRole('button')
  expect(buttons).toHaveLength(4)
  expect(screen.getByRole('group', { name: '灵感提示词' })).toBeTruthy()
  fireEvent.click(buttons[0]!)
  const text = applyPrompt.mock.calls[0]?.[0]
  expect(BUILTIN_PROMPTS.some(item => item.prompt === text)).toBe(true)
})

it('hides the cards once the draft has text', () => {
  renderCards('  已有草稿')
  expect(screen.queryByRole('button')).toBeNull()
})
