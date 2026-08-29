---
date: 2026-08-29
decision: |
  Add a global system-prompt guidance plugin that tells the model to clarify ambiguous user intent before planning or calling side-effect tools.
scope: guard/intent-clarification-prompt
---

# Intent Clarification Prompt Plugin

## Problem

Models sometimes act on ambiguous user intent without asking for clarification, leading to unintended side effects or incorrect assumptions about what the user wants.

## Solution

Add a new plugin `@deepseek-ai/dsh-intent-clarification-prompt` that registers a system-prompt section with guidance on when and how to clarify intent before acting.

The plugin:
- Registers a `policy:intent-clarification` section at order 30 (after persona, before plan and tool guidance)
- Provides model-facing text that lists when intent is insufficient and how to handle it
- Is advisory only: no tool veto, no guard listener, no session event
- Mounts through the shared `dsh-base` bundle so standard presets inherit the policy

## Key Design Decisions

1. **System-prompt only**: The guidance is implemented as a system-prompt section rather than a guard listener or tool veto, keeping it lightweight and non-blocking.

2. **Order 30**: Placed after deployment persona (0) but before plan guidance (50) and tool sections (100+), ensuring the model sees this guidance before planning or executing.

3. **Advisory model**: The guidance tells the model to ask for clarification but doesn't enforce it programmatically. Hard interception belongs in a separate guard if needed.

4. **Scoped effect disposal**: Uses `ctx.effect()` with a generator pattern to ensure the section is properly disposed when the plugin fiber is unloaded.

## Testing

Unit tests verify:
- Section registration between persona and tool guidance
- Correct ordering relative to plan and tool sections
- Proper disposal when the plugin fiber is unloaded

## Integration

The plugin is integrated into:
- `packages/bundle/base/cordis.patch.yml` (bundle configuration)
- `examples/package.json` (example bundle)
- `python/sdk-runtime/package.json` (Python SDK runtime)
- `tsconfig.host.json` (TypeScript project references)
