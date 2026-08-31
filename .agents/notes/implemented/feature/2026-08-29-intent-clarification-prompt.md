# Agent Note: Intent-clarification system-prompt plugin

Status: implemented

English | [中文](2026-08-29-intent-clarification-prompt.zh.md)

## Problem

Models sometimes act on ambiguous user intent without asking for clarification, leading to unintended side effects or unwarranted assumptions about what the user wants. A hard guard cannot judge dialogue sufficiency, and the loop had no standing signal that ambiguous requests should be resolved before side-effect tools run.

## Decision

`@deepseek-ai/dsh-intent-clarification-prompt` registers a `policy:intent-clarification` system-prompt section at order 30 — after the deployment persona (0), before plan guidance (50) and tool sections (100+) — so the guidance reaches the model before planning or execution. The section lists when intent is insufficient and how to handle it. The plugin is advisory only: no tool veto, no guard listener, no session event, and disposal rides `ctx.effect()` with a generator so unloading the fiber removes the section. It mounts through the shared `dsh-base` bundle so standard presets inherit the policy.

## Alternatives considered

**Enforce clarification through a guard listener or tool veto.** Rejected: hard interception needs dialogue state to judge ambiguity and risks blocking legitimate direct requests; an advisory system-prompt section keeps the loop non-blocking.

**Register the guidance as a guard-owned, event-emitted notice.** Rejected: the guidance must precede planning, and a session event would add model-visible log noise without improving the request.

## Consequences

Every base-mounted preset carries the clarification guidance before plan and tool sections. The plugin adds no guard listener, no session event, and no durable state; hard interception remains a separate guard decision if the advisory model proves insufficient. Unit tests pin the section's order relative to persona/plan/tool sections and its disposal on fiber unload.