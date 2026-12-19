import { describe, expect, it } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import PersistedSessionDataService from '@deepseek-ai/dsh-session-data-persisted'
import SessionProjectionRegistry from '@deepseek-ai/dsh-session-projection'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import * as IntentClarificationPrompt from '@deepseek-ai/dsh-intent-clarification-prompt'
import {
  INTENT_CLARIFICATION_ORDER,
  INTENT_CLARIFICATION_SECTION,
  INTENT_CLARIFICATION_TEXT,
  USER_LANGUAGE_ORDER,
  USER_LANGUAGE_SECTION,
  USER_LANGUAGE_TEXT,
} from '@deepseek-ai/dsh-intent-clarification-prompt'

describe('intent-clarification-prompt', () => {
  it('registers language and intent policy sections between persona and tool guidance', async () => {
    const ctx = new Context()
    await ctx.plugin(PersistedSessionDataService)
    await ctx.plugin(SessionProjectionRegistry)
    await ctx.plugin(SystemPrompt, { personaPrefix: 'You are helpful.' })
    await ctx.plugin(IntentClarificationPrompt)

    const assembly = await ctx.systemPrompt.assemble()
    const names = assembly.sections.map(section => section.name)
    expect(names).toContain(USER_LANGUAGE_SECTION)
    expect(names).toContain(INTENT_CLARIFICATION_SECTION)
    expect(names.indexOf('deployment:persona-prefix')).toBeLessThan(names.indexOf(USER_LANGUAGE_SECTION))
    expect(names.indexOf(USER_LANGUAGE_SECTION)).toBeLessThan(names.indexOf(INTENT_CLARIFICATION_SECTION))

    expect(assembly.sections.find(entry => entry.name === USER_LANGUAGE_SECTION)?.text).toBe(USER_LANGUAGE_TEXT)
    const intent = assembly.sections.find(entry => entry.name === INTENT_CLARIFICATION_SECTION)
    expect(intent?.text).toBe(INTENT_CLARIFICATION_TEXT)
    expect(intent?.text).toContain('ask_user_question')
    expect(intent?.text).toContain('todo_write')
    expect(USER_LANGUAGE_TEXT).toContain('Simplified Chinese')
  })

  it('orders the sections before plan guidance and tool sections', async () => {
    const ctx = new Context()
    await ctx.plugin(PersistedSessionDataService)
    await ctx.plugin(SessionProjectionRegistry)
    await ctx.plugin(SystemPrompt, { personaPrefix: '' })
    await ctx.plugin(IntentClarificationPrompt)
    ctx.systemPrompt.section({ name: 'plan:policy', order: 50, text: 'Plan mode.' })
    ctx.systemPrompt.section({ name: 'tool:bash', order: 105, text: 'Use bash.' })

    const names = (await ctx.systemPrompt.assemble()).sections.map(section => section.name)
    expect(names.indexOf(USER_LANGUAGE_SECTION)).toBeLessThan(names.indexOf('plan:policy'))
    expect(names.indexOf(INTENT_CLARIFICATION_SECTION)).toBeLessThan(names.indexOf('plan:policy'))
    expect(names.indexOf(INTENT_CLARIFICATION_SECTION)).toBeLessThan(names.indexOf('tool:bash'))
    expect(USER_LANGUAGE_ORDER).toBe(25)
    expect(INTENT_CLARIFICATION_ORDER).toBe(30)
  })

  it('disposes both sections with the plugin fiber', async () => {
    const ctx = new Context()
    await ctx.plugin(PersistedSessionDataService)
    await ctx.plugin(SessionProjectionRegistry)
    await ctx.plugin(SystemPrompt, { personaPrefix: '' })
    const fiber = await ctx.plugin(IntentClarificationPrompt)
    const before = await ctx.systemPrompt.assemble()
    expect(before.sections.some(section => section.name === USER_LANGUAGE_SECTION)).toBe(true)
    expect(before.sections.some(section => section.name === INTENT_CLARIFICATION_SECTION)).toBe(true)

    await fiber.dispose()
    const after = await ctx.systemPrompt.assemble()
    expect(after.sections.some(section => section.name === USER_LANGUAGE_SECTION)).toBe(false)
    expect(after.sections.some(section => section.name === INTENT_CLARIFICATION_SECTION)).toBe(false)
  })
})
