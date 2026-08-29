# Agent Note: Image2 attachment authorization

Status: implemented

English | [中文](2026-08-22-image2-attachment-authorization.zh.md)

## Problem

Image2 generation stores a verified image attachment and records its reference in an `image2/job-*` event. The session attachment endpoint authorizes reads only after finding the requested reference in the session log. Its scanner recognized message and tool-result content but not Image2 job snapshots, so the browser could not retrieve an image that the server had already persisted.

## Decision

`packages/api/session-controller/src/commands.ts` recognizes image references in `snapshot.slots[].image` only for `image2/job-*` events, and in `tool/result` `meta.images` for generate_image galleries. The session attachment endpoint therefore serves a persisted Image2 or gallery result only when the requesting session's durable history records that exact attachment id.

## Alternatives considered

**Serve the vendor URL directly.** This would bypass private attachment storage, session-based authorization, content verification, and durable local history.

**Scan arbitrary event objects for an `image` field.** This would make unrelated event payloads authorize attachment reads without an explicit event-type rule.

## Consequences

Image2 result cards load the same verified, locally stored image bytes as other session-owned image views. Progress and terminal Image2 events can authorize their recorded result references; unrelated event fields cannot.

## Testing

`packages/api/session-controller/tests/commands-queue-attachment.host.spec.ts` proves that the session attachment endpoint returns bytes for an attachment referenced by an `image2/job-end` snapshot or a generate_image `tool/result` gallery.
