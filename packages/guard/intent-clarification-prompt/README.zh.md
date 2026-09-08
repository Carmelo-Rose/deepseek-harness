---
description: "全局系统提示词策略：规定面向用户的回复语言，并在意图不明确时先澄清、再规划或调用有副作用的工具；仅软约束，不否决工具、不注册 guard 监听器、不写入 session 事件。"
kind: "package-reference"
---
# @deepseek-ai/dsh-intent-clarification-prompt

[English](README.md) | 中文

全局系统提示词策略：规定面向用户的回复语言，并在用户意图不明确时要求先澄清、再规划或调用有副作用的工具。这只是软约束，不会否决工具、不会注册 guard 监听器，也不会写入 session 事件。部署通过共享的 `dsh-base` bundle 挂载，使 standard preset 继承同一策略。

## 概述

通过共享的 `dsh-base` bundle 挂载的全局系统提示词策略，使 standard preset 继承同一指导。两段：`policy:user-language`（顺序 25）让面向用户的回复与用户语言一致；`policy:intent-clarification`（顺序 30）在意图不足时要求先澄清再行动。仅软约束：不否决工具、不注册 guard 监听器、不写入 session 事件。两者均位于 `deployment:persona-prefix` 之后、`plan:policy` 与 `tool:*` 引导之前。 不发布运行时不变式伴生入口；prompt 段只在加载时注册一次，除共享 system-prompt registry 外不暴露任何包自有的事件或快照。

## 目录

- [接线](#wiring)
- [模型体验](#model-experience)
- [已知限制与后续工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

<a id="wiring"></a>
## 接线

```yaml
- id: intent-clarification-prompt
  name: '@deepseek-ai/dsh-intent-clarification-prompt'
```

无配置项。本插件注册两段：

| 段落 | 顺序 | 作用 |
|---|---|---|
| `policy:user-language` | 25 | 面向用户的回复与用户语言一致 |
| `policy:intent-clarification` | 30 | 意图不足时先澄清再行动 |

均位于 `deployment:persona-prefix` 之后、`plan:policy` 与 `tool:*` 引导之前。

## Model Experience

### 系统提示词段落 `policy:user-language`

#### 模型会看到什么

挂载本插件后，每次组装的请求都会包含以下指导。

##### 段落原文

```markdown
Write every user-visible assistant message in the same language as the user's messages. When the user writes in Chinese, use Simplified Chinese for replies, summaries, status updates, and ask_user_question text (questions, headers, and option labels). When the user has sent no text yet, use Simplified Chinese. Keep code, file paths, command output, and tool identifiers in their original form.
```

#### Token 影响

插件保持挂载时，每轮请求都会固定增加这段前缀。

#### KV Cache 影响

前缀稳定：段落文本不变，因此参与可复用的系统提示词前缀，本身不会使既有 KV cache 失效。

### 系统提示词段落 `policy:intent-clarification`

#### 模型会看到什么

挂载本插件后，每次组装的请求都会包含以下指导。

##### 段落原文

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

#### Token 影响

插件保持挂载时，每轮请求都会固定增加这段前缀。

#### KV Cache 影响

前缀稳定：段落文本不变，因此参与可复用的系统提示词前缀，本身不会使既有 KV cache 失效。

<a id="known-limitations-and-deferred-work"></a>
## 已知限制与后续工作

- **仅建议性** — 模型仍可能忽略语言或澄清策略；若不足，硬拦截应放在单独的 guard 中。
- **未接 UI locale** — 设置中的 `locale.preference` 只影响 Web UI；本插件不读取它。
- **结构化澄清依赖 `ask_user_question`** — 意图段落点名该工具；未挂载 `@deepseek-ai/dsh-tool-ask-user` 的 preset 不应挂载本插件，除非纯文本追问对该部署已足够。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者工作上下文 — 点击展开</summary>

两段均属软约束：不注册 guard 监听器、不写入 session 事件。段落正文与顺序位于 `deployment:persona-prefix` 与 `plan:policy`/`tool:*` 引导之间；这里任何改动都会更新每次组装请求给模型的指导。

</details>