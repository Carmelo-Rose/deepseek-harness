# Agent Note: Ungrouped new-session action creates a scratch Session

Status: implemented

English | [中文](2026-09-02-ungrouped-new-session-plus.zh.md)

## Problem

The `+` on the sidebar's Ungrouped group rendered an accessible new-session button, but its handler only started Sessions for groups backed by a Workspace. Clicking it therefore produced no action, while choosing “without a Workspace” in the workspace picker reached the scratch-session path.

## Decision

The Ungrouped group `+` expands its group and calls `startScratchSession()`. A real Workspace group `+` keeps calling `startSession(workspaceId)`. The scratch action creates and opens a Session outside every Workspace, matching the existing explicit “without a Workspace” choice.

## Alternatives considered

**Call `startSession()` without an id.** Rejected because that method intentionally inherits the current or most recent Workspace, so it would not preserve the Ungrouped action's no-Workspace meaning.

**Open the workspace picker first.** Rejected because the Ungrouped action already identifies the requested destination; routing through the picker adds a selection step and does not create the requested scratch Session directly.

## Consequences

Users can create a no-Workspace Session directly from the Ungrouped group. The new Session appears in the Ungrouped list after the Session Controller projection refreshes. Workspace creation, picker behavior, wire messages, and durable formats remain unchanged.

## Testing

`packages/client/ui-workspace/tests/workspace-browser.client.spec.tsx` verifies that the Ungrouped `+` calls `startScratchSession()` and does not call the Workspace-inheriting `startSession()`.
