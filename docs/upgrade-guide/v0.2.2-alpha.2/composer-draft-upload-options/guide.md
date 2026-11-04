---
kind: upgrade-guide
description: "Composer plugins must replace the createDrafts upload boolean with explicit draft options."
---

# Composer draft upload options

English | [中文](guide.zh.md)

## Change

The third argument of `conversation.createDrafts(sessionId, files, options)` accepts an options object instead of a boolean. This affects plugins that explicitly choose image upload behavior. Omitting the argument keeps immediate uploads.

## Migration

1. Replace a third argument of `true` with `{ upload: 'immediate' }` and `false` with `{ upload: 'inline' }`. Inline mode keeps image bytes for submission; ordinary files still upload immediately.
2. Use `{ upload: 'manual', kind: 'file' }` for originals that must remain local until submission. Call `serializeDraftAttachments(ids, signal)` to stage them and obtain reusable receipts. Release the drafts when the owning mode ends.
3. Rebuild the plugin and verify that its chosen intake starts uploads at the intended gesture. Folder inspection in the shipped Web composer demonstrates manual uploads.
