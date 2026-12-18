---
description: "The workspace group map: the persistent workspace entity family, durable directory records, and header-validated session membership, for users and maintainers navigating the group."
kind: "package-group"
---

# packages/workspace

English | [中文](README.zh.md)

## Summary

The workspace group provides the durable project list behind a host UI and an optional managed filesystem lifecycle. `workspace` names user directories, keeps them in a stable order, and groups each project's sessions; the managed service and local provider let a deployment create, adopt, scratch, and retire tenant-owned directories without caller-supplied paths. The group is host-side only: no tools, prompts, or session events, so the model and the agent loop never see it.

## Table of Contents

- [Packages](#packages)
- [Related documentation](#related-documentation)
- [Dev Note](#dev-note)

-----

<a id="packages"></a>
## Packages

| Package | Role | ctx key |
|---|---|---|
| [`workspace`](workspace/README.md) | Provides named, ordered projects with the sessions that ran in each directory | `ctx.workspaceRegistry` |
| [`managed-workspaces`](managed-workspaces/README.md) | Defines deployment-owned managed Workspace operations and errors | `ctx.managedWorkspaces` |
| [`managed-workspaces-local`](managed-workspaces-local/README.md) | Implements managed roots, scratch allocation, and journaled retirement on the local filesystem | `ctx.managedWorkspaces` |

-----

<a id="related-documentation"></a>
## Related documentation

- [Workspace subsystem](../../docs/subsystems/workspace.md) — the authoritative feature contract for projects and their sessions.
- [domain KV storage Agent Note](../../.agents/notes/implemented/architecture/2026-07-24-domain-kv-storage-and-workspace.md) — the storage design behind project records.
- [Workspace UI product-flow Agent Note](../../.agents/notes/archived/feature/2026-07-25-workspace-ui-product-flow.md) — how the first start builds projects from session history and how the GUI orders them.
- [historical Workspace registration deletion decision](../../.agents/notes/archived/feature/2026-07-27-workspace-registration-deletion.md) — why removing a project never deletes its folder or sessions.
- [LAN managed workspaces](../../docs/lan-managed-workspaces.md) — tenant root layout, recovery, and security limits.

-----

<a id="dev-note"></a>
## Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>
