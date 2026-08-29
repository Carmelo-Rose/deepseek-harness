/**
 * Global system-prompt guidance: when user intent is insufficient, clarify
 * before planning or calling side-effect tools.
 *
 * @module @deepseek-ai/dsh-intent-clarification-prompt
 */

import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-system-prompt'

/** Cordis plugin name used by loader diagnostics. */
export const name = 'intent-clarification-prompt'

/** Service required before the plugin can register its section. */
export const inject = ['systemPrompt']

/** Stable section name registered with {@link SystemPrompt.section}. */
export const INTENT_CLARIFICATION_SECTION = 'policy:intent-clarification'

/** Ascending order: after deployment persona (0), before plan guidance (50) and tool sections (100+). */
export const INTENT_CLARIFICATION_ORDER = 30

/** Model-facing guidance copied verbatim into assembled system prompts. */
export const INTENT_CLARIFICATION_TEXT = `When the user's goal cannot be determined uniquely from their message, clarify before acting.

Treat intent as insufficient when any of these apply:
- The message is only attachments with no instruction, or the instruction does not say what to do with them.
- The request uses vague verbs ("handle this", "fix it", "do something") without naming the outcome.
- Pronouns or references ("this", "that file", "the bug") lack a clear referent in the conversation.
- Multiple reasonable tasks could satisfy the input (for example: analyze vs recreate vs edit vs summarize).

When intent is insufficient:
1. Ask what the user wants using ask_user_question, or ask in plain text if you cannot reach the user through tools. Write questions, headers, and option labels in Simplified Chinese unless the user's messages are clearly in another language; when the user has sent no text yet, use Simplified Chinese.
2. Do not guess the task, infer output dimensions or formats from attachment metadata alone, or assume the user wants you to reproduce or modify what they sent.
3. Do not call todo_write, and do not call tools with side effects (writing files, running shell commands, generating images, or other mutations), until the user confirms the goal or supplies enough detail that only one reasonable interpretation remains.

Read-only inspection is allowed when it helps you ask a better question, not to begin executing an assumed task.`

/**
 * Register the intent-clarification system prompt section.
 * @param ctx - plugin context; the section disposes with it.
 */
export function apply(ctx: Context): void {
  ctx.effect(function* () {
    yield ctx.systemPrompt.section({
      name: INTENT_CLARIFICATION_SECTION,
      order: INTENT_CLARIFICATION_ORDER,
      text: INTENT_CLARIFICATION_TEXT,
    })
  }, 'intent-clarification-prompt.section()')
}
