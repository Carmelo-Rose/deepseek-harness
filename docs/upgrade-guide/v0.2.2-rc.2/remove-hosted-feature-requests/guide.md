---
kind: upgrade-guide
description: "Hosted Web no longer accepts in-app feature requests. Remove the plugin entry before the next start."
---

# Remove hosted feature requests

English | [中文](guide.zh.md)

## Change

Hosted Web no longer shows the sidebar **Request a feature** entry and no longer serves `GET /api/feature-requests/availability` or `POST /api/feature-requests/submit`. The package `@deepseek-ai/dsh-client-ui-feature-request` and the plugin id `ui-feature-request` are gone, including `enabled`, `repository`, `issueLabel`, `credentialRef`, `titleLimit`, `descriptionLimit`, `timeoutMs`, `rateWindowMs`, `maxSubmissions`, `dedupeMs`, and `maxRecords`. A deployment that still names that plugin fails to load the entry.

## Migration

1. Delete every `id: ui-feature-request` block from `cordis.yml`, patches, and overlays, including production `tenant.cordis.patch.yml`.
2. Remove `GITHUB_FEATURE_REQUEST_TOKEN` from the process environment when nothing else reads it.
3. Start Web and confirm the sidebar has no **Request a feature** button. A request to `/api/feature-requests/availability` is no longer routed by this plugin.
