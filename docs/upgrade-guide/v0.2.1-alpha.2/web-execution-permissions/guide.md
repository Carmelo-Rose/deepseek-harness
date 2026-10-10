---
kind: upgrade-guide
description: "New Web sessions default to full access and Web execution permission selectors disappear."
---

# Web sessions default to full access

English | [中文](guide.zh.md)

## Change

Web previously inherited its execution default and exposed permission selectors. The Web bundle now sets `permission.config.defaultPreset` to `danger-full-access` and disables `ui-permission`. New sessions use full access and `approval: never`; the composer, `/permission` popup, and General settings no longer offer execution permission selectors. Full access permits workspace-external file access within the Host account's OS permissions.

Existing sessions retain their recorded permissions. Manual `/permission` commands, role and tool authorization, quotas, Desktop, and other surfaces keep their existing behavior.

## Migration

1. No session migration is required. Reload open Web pages after restarting the updated Host to receive its current plugin roster.

2. Inspect later profile or deployment patches targeting `permission` or `ui-permission`: these can override the shipped behavior, and a `config` patch replaces the whole object. Confirm that a newly created session records `danger-full-access` and that all three selectors are absent. An external gateway's effective patches and OS permissions require deployment-owner verification.
