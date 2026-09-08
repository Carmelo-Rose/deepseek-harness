---
description: "Global system-prompt policy for user-visible language and for clarifying ambiguous intent before planning or calling side-effect tools; soft guidance only, no tool veto, no guard listener, no session event."
kind: "package-reference"
---
# @deepseek-ai/dsh-intent-clarification-prompt

English | [中文](README.zh.md)

Global system-prompt policy for user-visible language and for clarifying ambiguous intent before planning or calling side-effect tools. Soft guidance only: no tool veto, no guard listener, no session event. Deployments mount it through the shared `dsh-base` bundle so standard presets inherit the same policy.

## Summary

Global system-prompt policy mounted through the shared `dsh-base` bundle so standard presets inherit the same guidance. Two sections: `policy:user-language` (order 25) matches user-visible replies to the user's language, and `policy:intent-clarification` (order 30) requires clarifying before side effects when intent is insufficient. Soft guidance only: no tool veto, no guard listener, no session event. Both sit between `deployment:persona-prefix` and `plan:policy`/`tool:*` guidance. No runtime invariant companion is published; the prompt section is registered once at load and exposes no package-owned event or snapshot beyond the shared system-prompt registry.

## Table of Contents

- [Wiring](#wiring)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

<a id="wiring"></a>
## Wiring

```yaml
- id: intent-clarification-prompt
  name: '@deepseek-ai/dsh-intent-clarification-prompt'
```

No config keys. The plugin registers:

| Section | Order | Role |
|---|---|---|
| `policy:user-language` | 25 | Match user-visible replies to the user's language |
| `policy:intent-clarification` | 30 | Clarify before side effects when intent is insufficient |

Both sit after `deployment:persona-prefix` and before `plan:policy` and `tool:*` guidance.

## Model Experience

### System prompt section `policy:user-language`

#### What the model sees

Every assembled request includes the guidance below when this plugin is mounted.

##### Verbatim section text

```markdown
Write every user-visible assistant message in the same language as the user's messages. When the user writes in Chinese, use Simplified Chinese for replies, summaries, status updates, and ask_user_question text (questions, headers, and option labels). When the user has sent no text yet, use Simplified Chinese. Keep code, file paths, command output, and tool identifiers in their original form.
```

#### Token effect

Fixed prefix contribution on every turn while the plugin stays mounted.

#### KV Cache effect

Prefix-stable: the section text is constant, so it participates in the reusable system-prompt prefix and does not invalidate prior KV-cache entries by itself.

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
1. Ask what the user wants using ask_user_question, or ask in plain text if you cannot reach the user through tools.
2. Do not guess the task, infer output dimensions or formats from attachment metadata alone, or assume the user wants you to reproduce or modify what they sent.
3. Do not call todo_write, and do not call tools with side effects (writing files, running shell commands, generating images, or other mutations), until the user confirms the goal or supplies enough detail that only one reasonable interpretation remains.

Read-only inspection is allowed when it helps you ask a better question, not to begin executing an assumed task.
```

#### Token effect

Fixed prefix contribution on every turn while the plugin stays mounted.

#### KV Cache effect

Prefix-stable: the section text is constant, so it participates in the reusable system-prompt prefix and does not invalidate prior KV-cache entries by itself.

## Known Limitations and Deferred Work

- **Advisory only** — the model may still act without clarifying or may ignore the language policy; hard interception belongs in separate guards if this guidance proves insufficient.
- **Not wired to UI locale** — `locale.preference` in settings affects the Web UI only; this plugin does not read it.
- **Requires `ask_user_question` for structured clarification** — the intent section names that tool; presets without `@deepseek-ai/dsh-tool-ask-user` should not mount this plugin until a plain-text fallback is enough for that deployment.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

Two policy sections, both soft guidance: neither registers a guard listener nor emits a session event. The section bodies and their order sit between `deployment:persona-prefix` and `plan:policy`/`tool:*` guidance; any change here updates what every assembled request tells the model.

</details>