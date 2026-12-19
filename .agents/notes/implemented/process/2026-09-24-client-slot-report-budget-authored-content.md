# Agent Note: Client slot report budget counts authored content

Status: implemented

English | [中文](2026-09-24-client-slot-report-budget-authored-content.zh.md)

## Problem

The client slot catalog renders one report per declared slot, and `MAX_ENTRY_LINES` rejects any slot whose report a model could not finish reading. The budget charged every rendered row: the slot's prose and owner share, the generated registration example, the standard-kit props, the referenced type names, and one row per registered occupant.

That mix made the budget measure the workspace instead of the documentation. `tool.call.toolview` renders one occupant row per shipped tool view; with 62 occupants, a 15-entry standard kit, and a 10-line example template beside 29 authored lines, it reached the cap while its prose was ordinary. The next tool view that registered into the slot would have demanded deleting prose to make room, and the budget's own rationale — an owner share that hands down a subsystem, or prose that grew into a manual — named neither cause.

## Decision

`entryLines` counts only the authored report: the slot's prose, its owner share, and its register-option docs. The generated example template, occupant rows, standard kit, and type references are excluded, because they grow with the workspace rather than with how well a slot is documented. `MAX_ENTRY_LINES` is 60, twice the widest authored report measured across the 89 declared slots (29 lines). The owner-share bound keeps its own signal: an owner type carrying a subsystem still exceeds the budget, and the rejection message still names both runaways.

## Alternatives considered

**Delete toolview prose until the old budget passed.** Rejected because it charges documentation quality for ecosystem growth: every added tool view would repeat the trim.

**Narrow `ToolCallOwnerProps` so the report shrinks.** Rejected as a separate decision. The slot hands down `ToolResultNode` plus the common props as one share, which is the first runaway the budget names, but narrowing it reaches every toolview registrant, the tool-call Chat node, and their tests. The hazard is recorded here; the budget no longer depends on it.

**Raise `MAX_ENTRY_LINES`.** Rejected because it postpones only: the occupant list grows with every shipped tool view, and the 60-line measurement that justified the original 120 would stop describing anything.

## Consequences

The budget now fails for the two causes its rationale names, and stays quiet as the workspace grows. A report that is legitimately long still earns its lines from prose, owner share, or option docs.

`tool.call.toolview` keeps a subsystem-sized owner share: `ToolCallOwnerProps` composes `ToolCallCommonProps` with a phase union whose `result` arm carries `ToolResultNode`. [Client-derived tool presentation](../../archived/architecture/2026-08-23-client-derived-tool-presentation.md) owns that slot's dispatch decision; this note records only that its owner share is oversized and that narrowing it is deferred until a second signal.

## Testing

[gen-client-catalog.spec.ts](../../../../scripts/gen-client-catalog.spec.ts) pins the prose runaway, the subsystem-sized owner share, and the exclusion: a slot with 200 occupants and a 200-entry standard kit stays within budget.