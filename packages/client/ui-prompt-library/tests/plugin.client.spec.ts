/** Slash-source registration follows the plugin fiber, including the welcome-card action. */
import { Context } from '@deepseek-ai/cordis'
import { expect, it, onTestFinished, vi } from 'vitest'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { SlotRegistry } from '@deepseek-ai/dsh-client-ui-renderer/client'
import { InputTriggerService } from '@deepseek-ai/dsh-client-ui-input-trigger/client'
import { apply, inject } from '../src/client/index.ts'

function isPromptApply(value: unknown): value is (prompt: string) => void {
  return typeof value === 'function'
}

it('registers the prompt source and drops it with the fiber', async () => {
  const ctx = new Context()
  onTestFinished(async () => { await ctx.fiber.dispose() })
  const setDraft = vi.fn()
  const selectSpan = vi.fn(() => true)
  const focus = vi.fn()
  let scope: object | undefined = {}
  ctx.provide('sessions', { scope: () => scope })
  ctx.provide('conversation', {
    input: { for: () => ({ state: { getSnapshot: () => ({ phase: 'plain' }) }, setDraft, selectSpan, focus }) },
  })
  let dictionaries = 0
  ctx.provide('locale', {
    register: () => {
      dictionaries += 1
      return () => { dictionaries -= 1 }
    },
    bind: () => (key: string) => key,
  })
  await ctx.plugin(InputTriggerService).await()
  const slots = new SlotRegistry(ctx)
  slots.register({
    name: 'root',
    children: { 'conversation.hero.suggestions': { kind: 'list', scope: 'session' } },
  } as never, () => null)
  const fiber = ctx.plugin({ inject: [...inject], apply })
  await fiber.await()
  const inputTriggers = ctx.get('inputTriggers') as InputTriggerService
  const rival = {
    trigger: '/' as const,
    name: 'prompts',
    candidates: () => Promise.resolve([]),
    onPick: () => undefined,
  }
  expect(dictionaries).toBe(1)
  expect(() => inputTriggers.registerSource(rival)).toThrow(/already registered/)
  const entry = slots.entries('conversation.hero.suggestions')[0]
  expect(entry?.options.id).toBe('prompt-library.suggestions')
  const injectFace = entry?.inject as
    ((sessionId: SessionId) => Record<string, unknown> | undefined) | undefined
  const face = injectFace?.('session-1' as SessionId)
  const applyPrompt = face?.applyPrompt
  if (!isPromptApply(applyPrompt)) throw new Error('missing applyPrompt')
  applyPrompt('请写[主题]')
  expect(setDraft).toHaveBeenCalledWith('请写[主题]')
  expect(selectSpan).toHaveBeenCalledWith(2, 6)
  expect(focus).toHaveBeenCalledOnce()
  scope = undefined
  applyPrompt('再写一次')
  expect(setDraft).toHaveBeenCalledTimes(1)

  await fiber.dispose()
  expect(dictionaries).toBe(0)
  expect(slots.entries('conversation.hero.suggestions')).toHaveLength(0)
  expect(() => inputTriggers.registerSource(rival)).not.toThrow()
})
