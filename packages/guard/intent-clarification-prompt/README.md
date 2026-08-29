# @deepseek-ai/dsh-intent-clarification-prompt

English | [中文](README.zh.md)

A global system-prompt section that tells the model to clarify ambiguous user intent before planning or calling side-effect tools. It is soft guidance only: no tool veto, no guard listener, no session event. Deployments mount it through the shared `dsh-base` bundle so standard presets inherit the same policy.

## Wiring

```yaml
- id: intent-clarification-prompt
  name: '@deepseek-ai/dsh-intent-clarification-prompt'
```

No config keys. The section name is `policy:intent-clarification` at order `30` (after `deployment:persona`, before `plan:policy` and `tool:*` guidance).

## Model Experience

### System prompt section `policy:intent-clarification`

#### What the model sees

Every assembled request includes the guidance below when this plugin is mounted.

##### Verbatim section text

```markdown
When the user's goal cannot be determined uniquely from their message, clarify before acting.

Treat intent as insufficient when any of these apply:
- The message is only attachments with no instruction, or the instruction does not say what to do with them.
- The request uses vague verbs ("handle this", "fix it", "do something") without naming the outcome.
- Pronouns or references ("this", "that file", "the bug") lack a clear referent in the conversation.
- Multiple reasonable tasks could satisfy the input (for example: analyze vs recreate vs edit vs summarize).

When intent is insufficient:
1. Ask what the user wants using ask_user_question, or ask in plain text if you cannot reach the user through tools. Write questions, headers, and option labels in Simplified Chinese unless the user's messages are clearly in another language; when the user has sent no text yet, use Simplified Chinese.
2. Do not guess the task, infer output dimensions or formats from attachment metadata alone, or assume the user wants you to reproduce or modify what they sent.
3. Do not call todo_write, and do not call tools with side effects (writing files, running shell commands, generating images, or other mutations), until the user confirms the goal or supplies enough detail that only one reasonable interpretation remains.

Read-only inspection is allowed when it helps you ask a better question, not to begin executing an assumed task.
```

#### Token effect

Fixed prefix contribution on every turn while the plugin stays mounted.

#### KV Cache effect

Prefix-stable: the section text is constant, so it participates in the reusable system-prompt prefix and does not invalidate prior KV-cache entries by itself.

## Known Limitations and Deferred Work

- **Advisory only** — the model may still act without clarifying; hard interception belongs in a separate guard if this guidance proves insufficient.
- **Requires `ask_user_question`** — the text names that tool; presets without `@deepseek-ai/dsh-tool-ask-user` should not mount this plugin until a plain-text fallback is enough for that deployment.
