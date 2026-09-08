# Agent Note: Image2 job start marks a session as engaged

Status: implemented

English | [中文](2026-08-22-image2-job-start-session-engagement.zh.md)

## Problem

The Image2 composer records `image2/job-*` events without entering the agent loop. The blank-session predicate recognized only `turn/start`, so a session with a visible Image2 job card remained list-hidden and eligible for Workspace New Session reuse. Clicking New Session reopened that Image2 session instead of creating the empty home view.

## Decision

`image2/job-start` starts a conversation for session-list purposes. The Host fold in `packages/host/apiproxy/src/api-proxy.ts` clears `blank` and records the event time as `lastPromptAt`. The client does not wait for that fold: `Session.engage()` lowers the live blank bit and the list row (same path as an accepted first prompt), Image2 `generate` calls it before the vendor wait, and a successful composer interceptor also calls it. Mux `image2/job-start` still mirrors engagement and activity. `notifyNow` publishes the list store in the same turn so New Session does not reuse the row.

The event remains an ignorable Image2 event. The host does not synthesize `user/message` or `turn/start`, and the session event format remains unchanged. The Workspace reuse rule in the related [membership decision](../../archived/bug-fix/2026-08-05-workspace-blank-session-reuse-membership.md) continues to rely on the authoritative `blank` bit rather than adding an Image2-specific branch.

## Alternatives considered

**Append a synthetic `user/message` or `turn/start`.** Rejected: Image2 does not run the model loop, and fabricated agent-loop records would misstate the durable session history.

**Change only `connectWorkspace`.** Rejected: it would leave the host summary, cold-session projection, session list order, and Session mirror inconsistent with the visible Image2 activity.

**Wait for `image2/job-end`.** Rejected: the user has already started a visible generation at `image2/job-start`; the session must stop being reusable before a job settles.

## Consequences

An Image2 job moves a session from blank to ordinary list state and advances its activity order. New Session therefore creates or selects a genuinely blank session. Because agent-preset selection is already limited to blank sessions, an Image2-started session also cannot change its preset. Image2-only sessions retain the existing untitled fallback because title generation remains tied to `user/message`.

## Testing

`packages/host/apiproxy/tests/api-proxy-blank.spec.ts` covers host blankness and recency. `packages/client/runtime/tests/session.client.spec.ts` covers `engage()`, history, and live `blankBit` folding. `packages/client/ui-conversation/tests/service-orchestration.client.spec.ts` covers interceptor-success engagement. `packages/client/runtime/tests/workspaces-service.client.spec.ts` covers the mux-derived list update and confirms Workspace New Session creates a fresh session instead of reusing an Image2 session.
