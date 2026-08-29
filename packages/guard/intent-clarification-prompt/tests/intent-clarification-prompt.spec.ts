import { describe, expect, it } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import * as IntentClarificationPrompt from '@deepseek-ai/dsh-intent-clarification-prompt'
import {
  INTENT_CLARIFICATION_ORDER,
  INTENT_CLARIFICATION_SECTION,
  INTENT_CLARIFICATION_TEXT,
} from '@deepseek-ai/dsh-intent-clarification-prompt'

describe('intent-clarification-prompt', () => {
  it('registers the policy section between persona and tool guidance', async () => {
    const ctx = new Context()
    await ctx.plugin(SystemPrompt, { persona: 'You are helpful.' })
    await ctx.plugin(IntentClarificationPrompt)

    const assembly = await ctx.systemPrompt.assemble()
    const names = assembly.sections.map(section => section.name)
    expect(names).toContain(INTENT_CLARIFICATION_SECTION)
    expect(names.indexOf('deployment:persona')).toBeLessThan(names.indexOf(INTENT_CLARIFICATION_SECTION))

    const section = assembly.sections.find(entry => entry.name === INTENT_CLARIFICATION_SECTION)
    expect(section?.text).toBe(INTENT_CLARIFICATION_TEXT)
    expect(section?.text).toContain('ask_user_question')
    expect(section?.text).toContain('Simplified Chinese')
    expect(section?.text).toContain('todo_write')
  })

  it('orders the section before plan guidance and tool sections', async () => {
    const ctx = new Context()
    await ctx.plugin(SystemPrompt, { persona: '' })
    await ctx.plugin(IntentClarificationPrompt)
    ctx.systemPrompt.section({ name: 'plan:policy', order: 50, text: 'Plan mode.' })
    ctx.systemPrompt.section({ name: 'tool:bash', order: 105, text: 'Use bash.' })

    const names = (await ctx.systemPrompt.assemble()).sections.map(section => section.name)
    expect(names.indexOf(INTENT_CLARIFICATION_SECTION)).toBeLessThan(names.indexOf('plan:policy'))
    expect(names.indexOf(INTENT_CLARIFICATION_SECTION)).toBeLessThan(names.indexOf('tool:bash'))
    expect(INTENT_CLARIFICATION_ORDER).toBe(30)
  })

  it('disposes the section with the plugin fiber', async () => {
    const ctx = new Context()
    await ctx.plugin(SystemPrompt, { persona: '' })
    const fiber = await ctx.plugin(IntentClarificationPrompt)
    expect((await ctx.systemPrompt.assemble()).sections.some(section => section.name === INTENT_CLARIFICATION_SECTION)).toBe(true)

    await fiber.dispose()
    expect((await ctx.systemPrompt.assemble()).sections.some(section => section.name === INTENT_CLARIFICATION_SECTION)).toBe(false)
  })
})
