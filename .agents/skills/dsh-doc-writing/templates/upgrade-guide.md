# Template: upgrade-guide

Use this kind for externally perceptible breaks to CLI commands, profiles, configuration or settings, persisted user data, SDK or wire APIs, and published package entry points. Each item has `guide.md`, `guide.zh.md`, and `guide.i18n.yaml` under `docs/upgrade-guide/v<version>/<item>/`; keep the current root package version in new guides, update a current guide when its surface changes again, and freeze released version directories. The files use matching Change/Migration sections (`## 变更` and `## 迁移` in Chinese), and `pnpm run verify-upgrade-guides` enforces the format and 500-word English limit.

## Frontmatter

```yaml
---
kind: upgrade-guide
description: "The externally perceptible surface that breaks and what replaces it."
---
```

## Skeleton

````markdown
# <Specific break, for example: `--profile` replaces `--preset`>

English | [中文](guide.zh.md)

## Change

State the old and new behavior of the surface and who observes it.

## Migration

1. Name the exact file, key, command, or symbol to change, with a before/after snippet when it is shorter than prose.
2. State how to confirm the migration worked.
````
