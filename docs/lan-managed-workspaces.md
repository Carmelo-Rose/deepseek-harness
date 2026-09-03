# LAN managed workspaces

English | [中文](lan-managed-workspaces.zh.md)

This reference is for operators of the repository's Windows LAN gateway. The gateway gives each logged-in user a managed directory tree and starts one loopback-bound `dsh web` backend with that tree. The browser requests a new Workspace, adoption candidate, or scratch Session; it never chooses an arbitrary service-machine path.

## Directory layout

For user `<user>`, `gateway/src/supervisor.ts` creates these directories under the configured tenant root and passes their absolute paths to the backend:

```text
<tenantRoot>/<user>/
  workspaces/                 registered Workspace directories
  scratch/<session-hash>/     persistent ungrouped Session directories
  retired-workspaces/
    .journal/<workspaceId>.json
    <workspaceId>/workspace/  administrator-retained deleted directory
```

The managed provider requires the three roots to be non-overlapping and the active and retired roots to be on the same filesystem. It rejects a registered Workspace unless its canonical path is a real direct child of `workspaces`. Nested Workspaces, symlinks, the root itself, and paths outside the root are invalid.

## Browser behavior

The tenant overlay disables `directory-picker-auto` and mounts `managed-workspaces-local` with `ui-workspace-managed`. **Create blank workspace** slugifies a display name and creates one direct child; when a nonempty name produces no slug, its directory uses a deterministic ASCII digest segment while the Workspace keeps the display name as its title. **Add existing directory** lists only unregistered real first-level directories; Workspaces created through this UI are registered immediately and do not reappear as candidates. It sends an opaque candidate id back to the Host. **Continue without a workspace** creates a Session whose cwd is its own persistent scratch directory. The UI does not expose drive letters, editable paths, server breadcrumbs, or an OS folder dialog.

## Deletion and recovery

Deletion fails with `workspace-in-use` while an accounted Session has a running Agent; stop that Agent and retry. A successful operation writes a pending manifest, renames the directory into the administrator retention tree, archives the accounted Sessions, removes the Workspace record, and marks the manifest completed.

On backend startup, the provider reads every pending manifest. If the source still exists, it completes the rename; if the target exists, it continues with registry retirement; when both source and target are missing, startup fails for administrator investigation. A target conflict also fails. The provider attempts to restore the source after an ordinary failure before registry retirement, but it never overwrites either path.

To restore manually, stop the tenant backend, inspect the manifest, verify that no active Workspace record uses the destination, move `<workspaceId>/workspace` back to its recorded `sourcePath`, and decide whether to recreate the Workspace through the UI. Do not edit a pending manifest to hide a conflict. No automatic expiry or cleanup exists; administrators own retained and scratch storage lifecycle.

## Startup audit

Every backend start audits the Workspace registry. An out-of-root record aborts the managed provider and names each Workspace id and path. Correct the record or filesystem placement while the backend is stopped, then restart it. The gateway performs no migration from an older tenant layout.

## Security limits

Managed APIs prevent a browser from submitting another tenant's absolute path. They are not an OS security boundary: tenant backends and Agents still run under one Windows account, so any other path-discovery and file-access capability has that account's authority. Use separate accounts, restrictive ACLs, containers, or VMs when tenants must be isolated from one another.

The LAN gateway uses plain HTTP unless an operator places TLS termination in front of it. Without TLS, passwords, cookies, prompts, and responses are readable on the network. Do not describe this deployment as secure multi-tenancy until transport protection and OS-level isolation are both supplied.
