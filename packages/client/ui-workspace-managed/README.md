---
description: "Managed Workspace add dialog for Web deployments that create a blank Workspace, adopt an authorized candidate, or continue in Session scratch storage."
kind: "package-reference"
---

# @deepseek-ai/dsh-client-ui-workspace-managed

English | [中文](README.zh.md)

## Summary

`dsh-client-ui-workspace-managed` replaces directory picking with three deployment-authorized actions: create a blank Workspace by name, adopt a first-level candidate supplied by the Host, or continue without a Workspace in Session scratch storage. It fills both add-flow slots owned by `ui-workspace` and supplies managed deletion copy that explains administrator retention. Choose it with a managed Host provider; local single-user Web compositions keep the native or browse directory-picker packages. No runtime invariant companion is published; slot ownership and Remote results are checked by their owning packages.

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

Mount this Client plugin in the same Web composition as Workspace Remote and a managed Host provider.

### When to choose it

Choose it when browser users must not see or submit Host filesystem paths. Do not mount a directory-picker Client package into the same single add-flow slots.

### Minimal configuration

```yaml
- name: '@deepseek-ai/dsh-client-ui-workspace-managed'
```

This package declares no configuration fields.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

The Client entry registers one localized component in the conversation and sidebar Workspace add-flow slots. Registered Workspace outcomes bypass path adoption; scratch outcomes call unscoped Session creation. The form uses the shared Input control, and its empty adoption state explains that created Workspaces are already registered rather than candidates. A small presentation service lets the base Workspace browser use retention-specific deletion text only while this package is mounted.

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

- [ui-workspace](../ui-workspace/README.md) — add-flow owner and Session navigation.
- [Managed Workspace service](../../workspace/managed-workspaces/README.md) — shared Host operations.
- [LAN operations](../../../docs/lan-managed-workspaces.md) — deployed behavior and limits.

-----

<a id="model-experience"></a>
## Model Experience

### Managed Workspace dialog

#### What the model sees

Nothing. The `ManagedWorkspaceFlow` changes browser interaction and Session `cwd` selection, not model input.

#### Token effect

Zero direct tokens per request.

#### KV Cache effect

None; UI composition does not change request prefixes.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- **No path browser or Git clone** — users can create empty directories or adopt existing first-level candidates only.
- **No user restore** — deletion copy directs recovery and cleanup to an administrator.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>
