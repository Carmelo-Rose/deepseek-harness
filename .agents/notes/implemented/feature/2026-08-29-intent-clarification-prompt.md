# Agent Note: Intent-clarification system-prompt plugin

Status: implemented

English | [中文](2026-08-29-intent-clarification-prompt.zh.md)

## Problem

The model sometimes plans or calls side-effect tools while the user's request is still underspecified. A dedicated guard listener or tool veto would block legitimate work, and burying the advice inside persona text would make it undeployable independently of the rest of the system prompt.

## Decision

`@deepseek-ai/dsh-intent-clarification-prompt` registers the advisory `policy:intent-clarification` system-prompt section at order 30 (after persona, before plan and tool guidance). The plugin is advice only: no tool veto, no execute listener, no session event. `dsh-base` mounts it so every base-backed profile inherits the section. Unloading the plugin fiber disposes the section through `ctx.effect()`.

## Alternatives considered

**A guard listener that rejects underspecified tool calls.** Rejected: intent sufficiency is not a mechanical property of a tool name or argument list, and a hard stop would delay legitimate work.

**Fold the text into the deployment persona.** Rejected: persona is a deployment choice; this advice must remain a removable plugin with a stable section id.

## Consequences

Standard presets see the clarification guidance before plan and tool sections. Compositions that omit the plugin lose the section with the fiber. Enforcement, if needed later, is a separate guard.

## Testing

`packages/guard/intent-clarification-prompt/tests/intent-clarification-prompt.spec.ts` covers section registration between persona and tool guidance, relative order against plan/tool sections, and disposal when the plugin fiber unloads.
