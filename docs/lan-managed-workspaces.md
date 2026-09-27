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

### Deployment data root

Setting `DSH_GATEWAY_DATA=<data>` moves everything a deployment owns out of the source tree:

```text
<data>/
  config/   gateway.config.yaml, users.yaml, .secret, .luopan-internal-token
  state/    console-state.yaml, audit.jsonl (set admin.overlayDir to state/roles-generated)
  tenants/  default tenant root when tenants.root is not set
  tmp/<user>/  TEMP, TMP and TMPDIR of that tenant's backend
```

Without the variable the gateway reads `gateway.config.yaml`, `users.yaml`, `.secret`, `console-state.yaml` and `audit.jsonl` from `gateway/` and leaves the inherited TEMP alone. The variable must also be set for `gateway/src/bin.ts adduser`, or the command writes the source tree's `users.yaml`. Moving an existing tenant root means rewriting the absolute Workspace paths stored under each tenant's `storages/` while the gateway is stopped; the startup audit rejects records outside the new root.

The managed provider requires the three roots to be non-overlapping and the active and retired roots to be on the same filesystem. It rejects a registered Workspace unless its canonical path is a real direct child of `workspaces`. Nested Workspaces, symlinks, the root itself, and paths outside the root are invalid.

## Browser behavior

The tenant overlay disables `directory-picker-auto` and mounts `managed-workspaces-local` with `ui-workspace-managed`. **Create blank workspace** slugifies a display name and creates one direct child; when a nonempty name produces no slug, its directory uses a deterministic ASCII digest segment while the Workspace keeps the display name as its title. **Add existing directory** lists only unregistered real first-level directories; Workspaces created through this UI are registered immediately and do not reappear as candidates. It sends an opaque candidate id back to the Host. **Continue without a workspace** creates a Session whose cwd is its own persistent scratch directory. The UI does not expose drive letters, editable paths, server breadcrumbs, or an OS folder dialog.

Non-admin Sessions do not show the `/model` command or composer model control. A new Session uses the provider and model from its tenant profile's `agent-default-model` setting; the deployed tenant template selects `volcengine-agent-plan` / `doubao-seed-evolving`. Admin roles keep the model picker. Existing Sessions continue using model routes already recorded in their logs.

## Deletion and recovery

Deletion fails with `workspace-in-use` while an accounted Session has a running Agent; stop that Agent and retry. A successful operation writes a pending manifest, renames the directory into the administrator retention tree, archives the accounted Sessions, removes the Workspace record, and marks the manifest completed.

On backend startup, the provider reads every pending manifest. If the source still exists, it completes the rename; if the target exists, it continues with registry retirement; when both source and target are missing, startup fails for administrator investigation. A target conflict also fails. The provider attempts to restore the source after an ordinary failure before registry retirement, but it never overwrites either path.

To restore manually, stop the tenant backend, inspect the manifest, verify that no active Workspace record uses the destination, move `<workspaceId>/workspace` back to its recorded `sourcePath`, and decide whether to recreate the Workspace through the UI. Do not edit a pending manifest to hide a conflict. No automatic expiry or cleanup exists; administrators own retained and scratch storage lifecycle.

## Startup audit

Every backend start audits the Workspace registry. An out-of-root record aborts the managed provider and names each Workspace id and path. Correct the record or filesystem placement while the backend is stopped, then restart it. The gateway performs no migration from an older tenant layout.

## Admin console

Holders of a role listed in `admin.roles` (default `admin`) can open `/__gw/admin`, where people, roles, entitlements, backend status and backend logs are managed without editing files on the server. Everybody else gets 404 from that path, including the API below it, so the console is not discoverable from a tenant session. Membership is re-read from `users.yaml` on every request rather than carried in the login cookie, so a promotion or demotion takes effect on the next request.

Entitlement edits are written to a generated overlay per role, `<admin.overlayDir>/<role>.cordis.patch.yml`, applied after the hand-written overlay in `gateway/roles/`. The console never edits the hand-written files, whose comments record why each row narrows what it narrows. `admin.overlayDir` is empty by default, which makes the console read-only; set it to opt a deployment into writes. Permitted values are offered as checkboxes from `docs/entitlement-catalog.json` and a value outside that catalog is refused, because a misspelled model name narrows an axis to nothing rather than failing visibly. If that catalog is missing, the console stays read-only and says so.

Two limits are shown on the page and repeated here. Saving does not take effect for anyone already signed in: a tenant composition is assembled once when that backend spawns, so the console offers a per-tenant restart and names who needs one. Resetting a password does not end that person's existing sessions, because the gateway has no server-side session store; rotating `gateway/.secret` and restarting the gateway is the only bulk invalidation.

The console refuses any change that would leave nobody holding an admin role, refuses to let an admin drop their own role, and refuses to delete a role that `admin.roles` still names, that is still `harness.defaultRole`, or that somebody still holds. There is no bootstrap path back in, so the first admin — and the recovery path if one is ever needed — is created from the command line:

```
node --import tsx/esm gateway/src/bin.ts adduser <name> --role admin
```

Gateway composition changes take effect after the Gateway process restarts. Shutdown stops every tenant backend and interrupts in-flight Agent work; Session logs remain available when each backend starts again.

## Security limits

The admin console governs what the product offers a tenant. It is not an isolation mechanism and does not change anything below.

Managed APIs prevent a browser from submitting another tenant's absolute path. They are not an OS security boundary: tenant backends and Agents still run under one Windows account, so any other path-discovery and file-access capability has that account's authority. Use separate accounts, restrictive ACLs, containers, or VMs when tenants must be isolated from one another.

The LAN gateway uses plain HTTP unless an operator places TLS termination in front of it. Without TLS, passwords, cookies, prompts, and responses are readable on the network. Do not describe this deployment as secure multi-tenancy until transport protection and OS-level isolation are both supplied.
