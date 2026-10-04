# Agent Note: LAN managed workspaces

Status: implemented

English | [中文](2026-09-01-lan-managed-workspaces.zh.md)

## Problem

The LAN gateway runs one loopback-bound Web backend per tenant. Directory-picker auto-selection therefore sees a local Host and chooses the service machine's native folder dialog, although the browser user is remote. Allowing that browser to submit an absolute path would also turn a presentation error into a tenant authorization error: every backend runs under the same Windows account, and a forged path could name another tenant's files.

The gateway needs a workspace lifecycle that expresses browser intent without treating a path string as tenant authority. This phase must also preserve the distinction between application-level ownership and OS-level isolation.

## Decision

LAN tenants use `ctx.managedWorkspaces`, provided by `@deepseek-ai/dsh-managed-workspaces-local`. The gateway gives each provider three absolute, non-overlapping roots on one filesystem: `workspaces`, `scratch`, and `retired-workspaces`. The provider creates and canonicalizes those roots before serving requests and fails startup when an existing Workspace record is not a real direct child of the tenant workspace root.

The browser can create a directory from a display name, adopt a provider-issued candidate id, or create a Session without a Workspace. It never submits an absolute path in managed mode. Created names pass through `@sindresorhus/slugify`; an empty display name, a Windows reserved name, or an existing directory fails without an automatic suffix. A nonempty display name that produces no slug uses a deterministic ASCII digest segment while its Workspace title stays unchanged. Adoption candidates are unregistered real first-level directories, and a candidate id is valid only while a fresh provider listing still contains it.

`session.create` uses a selected Workspace path or a stable Session-specific scratch directory. Managed mode rejects explicit `cwd`. An existing ungrouped Session remains editable; only the cold state without a Session opens the Workspace picker. The ordinary `workspace.create({ path })` method remains available to local compositions and rejects in managed mode. The LAN overlay disables `directory-picker-auto` and mounts the managed Host and Client packages, so the service machine never opens a folder dialog for the browser workflow. The base Workspace UI treats the directory-picker Remote as optional; native and browse flow packages use it when present, while the managed flow fills the same add-flow slots without it.

Deleting a managed Workspace first rejects if one of its Sessions has a running Agent. It then writes a pending manifest, renames the directory to `retired-workspaces/<workspaceId>/workspace`, and calls `WorkspaceRegistry.retire()` to archive the accounted Sessions and remove the record. A completed manifest closes the operation. Startup resumes pending manifests idempotently; an ordinary pre-registry failure attempts to move the directory back. The retained manifest is the administrator's recovery record. Managed mode exposes no user restore or automatic cleanup.

The existing local deletion and native-picker decisions remain valid for ordinary single-user compositions. This decision partially specializes [Workspace registration deletion](../../archived/feature/2026-07-27-workspace-registration-deletion.md) and [native workspace directory picker](../../archived/feature/2026-07-27-native-workspace-directory-picker.md) only for the LAN managed composition. [Tenant role entitlements](../architecture/2026-09-07-tenant-role-entitlements.md) in turn partially specializes this decision: the gateway established here hands every tenant the same composition, and that note layers per-role overlays on top of it.

## Security limits

Managed roots and branded candidate ids prevent supported Host APIs from crossing tenant directories. They do not isolate Agents that share the same Windows account. An Agent with another path-discovery mechanism can still read files allowed by that account. The product describes this feature as managed tenancy, not secure multi-tenancy.

The gateway's plain HTTP transport also leaves passwords, cookies, and prompts visible to a network observer. TLS termination and OS-account, ACL, container, or VM isolation remain separate deployment work.

## Alternatives considered

**Keep automatic native or browse directory picking.** A native chooser opens on the wrong machine, while a filesystem browser exposes service-machine paths and makes arbitrary path submission part of the tenant API.

**Use one remote Windows account and VS Code-style directory selection.** That model fits a trusted single-user remote machine but does not establish a resource boundary among browser tenants sharing one process account.

**Add random suffixes on name conflicts.** Silent suffixing obscures which durable directory a user created. Explicit conflict errors keep naming deterministic and let the user choose a different name.

**Delete files immediately or provide a user recycle bin.** Immediate deletion makes a multi-step metadata operation unrecoverable. A user-visible recycle bin adds authorization and lifecycle semantics that this phase does not need; administrator retention plus a journal preserves recoverability without presenting it as a product restore feature.

## Consequences

The LAN UI gains create, adopt, and scratch paths without drive letters, path editing, or server breadcrumbs. Local Web compositions keep their existing directory-picker and metadata-only deletion behavior.

Every tenant consumes persistent scratch and retirement storage until an administrator removes it. Startup may fail on old out-of-root records instead of inheriting them. The filesystem rename requirement keeps active and retired roots on one filesystem. The capability improves ownership correctness but does not reduce the authority of Agents running under the shared Windows account.
