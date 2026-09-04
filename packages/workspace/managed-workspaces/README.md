---
description: "Managed Workspace service contracts for deployments that create, adopt, scratch, and retire tenant-owned directories without accepting arbitrary paths."
kind: "package-reference"
---

# @deepseek-ai/dsh-managed-workspaces

English | [中文](README.zh.md)

## Summary

`dsh-managed-workspaces` lets a deployment own the complete Workspace filesystem lifecycle behind `ctx.managedWorkspaces`. Consumers can list opaque adoption candidates, create a named directory, allocate persistent Session scratch storage, and retire a Workspace without accepting a caller-supplied path. Choose a concrete provider such as [`managed-workspaces-local`](../managed-workspaces-local/README.md); this package defines the shared operations and errors and does not access a filesystem itself. No runtime invariant companion is published; providers own filesystem and registry relationships.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Further Exploration](#further-exploration)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

-----

<a id="use-this-package"></a>
## Use this package

Depend on this package when implementing or consuming a managed Workspace provider; mount one provider rather than this abstract service directly.

### When to choose it

Choose this service for a deployment where the Host, not the browser, authorizes directory placement. Keep the ordinary `WorkspaceRegistry.create(path)` path for trusted local single-user compositions.

### Minimal configuration

The service declares no configuration. A composition mounts a provider:

```yaml
- name: '@deepseek-ai/dsh-managed-workspaces-local'
  config:
    workspacesRoot: /srv/tenant/workspaces
    scratchRoot: /srv/tenant/scratch
    retiredRoot: /srv/tenant/retired-workspaces
```

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

`ManagedWorkspaces` is the Service Definition. `types.ts` owns branded candidate identities and operation results; providers own path authorization, allocation, and retirement. API controllers consume only this service and do not inspect provider roots.

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

- [Local provider](../managed-workspaces-local/README.md) — filesystem rules and journal recovery.
- [Workspace subsystem](../../../docs/subsystems/workspace.md) — registry and managed-mode behavior.
- [LAN operations](../../../docs/lan-managed-workspaces.md) — tenant layout and administrator recovery.

-----

<a id="model-experience"></a>
## Model Experience

### Managed Workspace service

#### What the model sees

Nothing. The Host-only `ManagedWorkspaceOperations` service adds no tool, prompt text, request field, or Session event.

#### Token effect

Zero direct tokens per request.

#### KV Cache effect

None; the service never changes a model request prefix.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- **The service does not provide isolation** — a provider controls supported Workspace operations but does not restrict other filesystem capabilities.
- **One provider serves one context** — Cordis service ownership rejects a second implementation in the same context.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>
