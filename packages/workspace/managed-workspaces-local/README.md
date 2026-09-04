---
description: "Local managed Workspace provider for configuring tenant roots, reviewing path restrictions, and recovering journaled Workspace retirement."
kind: "package-reference"
---

# @deepseek-ai/dsh-managed-workspaces-local

English | [中文](README.zh.md)

## Summary

`dsh-managed-workspaces-local` creates and adopts tenant Workspaces under one filesystem root, gives every ungrouped Session persistent scratch storage, and moves deleted Workspaces into administrator retention. It rejects symlinks, nested or out-of-root Workspaces, forged candidates, explicit name conflicts, and startup records outside the configured root. Choose it for a deployment-owned local filesystem tree; it improves application-level ownership but does not isolate processes sharing one OS account. No runtime invariant companion is published; the provider validates filesystem relationships during startup and each public operation.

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

Mount the provider after the Workspace registry and supply three deployment-owned absolute roots.

### When to choose it

Choose it when one Host account owns tenant directory trees and callers must not submit arbitrary paths. Use stronger OS-account, ACL, container, or VM isolation when tenants must be security-isolated.

### Minimal configuration

```yaml
- name: '@deepseek-ai/dsh-managed-workspaces-local'
  config:
    workspacesRoot: D:/dsh-tenants/alice/workspaces
    scratchRoot: D:/dsh-tenants/alice/scratch
    retiredRoot: D:/dsh-tenants/alice/retired-workspaces
```

| Field | Default | Meaning |
|---|---|---|
| `workspacesRoot` | required | Root whose real direct children may be registered Workspaces |
| `scratchRoot` | required | Root for stable per-Session scratch directories |
| `retiredRoot` | required | Root for retirement manifests and retained directories |

The generated [configuration catalog](../../../docs/config-catalog.md#deepseek-aidsh-managed-workspaces-local) is the exhaustive source for accepted fields.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

Initialization creates and canonicalizes the roots, verifies non-overlap and same-filesystem retirement, resumes pending manifests, and audits registry paths. Candidate ids hash canonical direct-child paths. A nonempty display name that produces no slug gets a deterministic ASCII digest segment while its Workspace title remains the display name. Retirement uses an atomic JSON manifest and same-filesystem rename before the registry mutation; recovery recognizes either side of that rename.

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

- [Managed service](../managed-workspaces/README.md) — provider operations and shared errors.
- [Workspace subsystem](../../../docs/subsystems/workspace.md) — registry semantics.
- [LAN operations](../../../docs/lan-managed-workspaces.md) — recovery procedure and security limits.

-----

<a id="model-experience"></a>
## Model Experience

### Local managed storage

#### What the model sees

Nothing. Paths affect Session execution `cwd` but this package adds no model-visible content.

#### Token effect

Zero direct tokens per request.

#### KV Cache effect

None; storage operations do not change model request prefixes.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- **No OS isolation** — every Agent retains the filesystem authority of the Host account.
- **No automatic cleanup or user restore** — administrators own scratch and retirement storage lifecycle.
- **Retirement requires one filesystem** — active and retained roots must support atomic rename.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>
