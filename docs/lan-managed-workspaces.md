# LAN managed workspaces

English | [中文](lan-managed-workspaces.zh.md)

## Summary

This reference describes the DSH components used by the standalone Baoluo deployment. Baoluo Gateway authenticates business users and starts one loopback-bound `dsh web` profile per tenant from a fixed installation artifact. The independent Console authenticates administrators and operates the Gateway through its loopback management API. Gateway deployment code and configuration belong to the `baoluo-gateway` project.

## Table of Contents

- [Tenant composition](#tenant-composition)
- [DSH components](#dsh-components)
- [Account and administration routes](#account-and-administration-routes)
- [Deployment limits](#deployment-limits)

<a id="tenant-composition"></a>
## Tenant composition

The tenant web profile includes the base and web bundles plus `baoluo-deployment-bundle`, whose pinned dependencies make the deployment's business plugins available to the formal profile resolver. Gateway applies its shared composition, role overlays, generated permissions, and administrator policies through ordered patch files. The deployment bundle and overlays belong to Baoluo; the DSH source checkout is not a runtime dependency.

The managed Workspace provider uses separate `workspaces`, `scratch`, and `retired-workspaces` roots below each tenant's DSH home. The browser requests Workspace creation or adoption without selecting an arbitrary path on the service machine. Existing homes, Sessions, credentials, and user profile layers remain in the deployment data directory.

<a id="dsh-components"></a>
## DSH components

- [managed-workspaces-local](../packages/workspace/managed-workspaces-local/README.md) owns tenant directory creation, adoption, scratch directories, and retained deletion.
- [ui-workspace-managed](../packages/client/ui-workspace-managed/README.md) presents the managed Workspace actions.
- [ui-gateway-account](../packages/client/ui-gateway-account/README.md) presents the gateway identity and account menu.
- [entitlement-policy](../packages/interaction/entitlement-policy/README.md) applies the role's configured options and daily limits.

<a id="account-and-administration-routes"></a>
## Account and administration routes

The account Client reads `GET /__gw/whoami`, which returns `{ name, displayName, role, console }` with a server-resolved business `role`, and signs out through `POST /__gw/logout`. Its management entry opens `/__gw/admin` in a new tab; the standalone Gateway redirects that entry to Console. A business administrator role does not create a Console administrator or management session.

Gateway owns business users, login links, generated role overlays, settings, and business administration audit. Console owns administrator accounts, revocable sessions, and operation history in local SQLite. Its server signs requests to `127.0.0.1:9091/internal/admin/v1`; the browser never receives the service credential. Gateway controls tenant processes; ConsoleAgent controls the Gateway service.

<a id="deployment-limits"></a>
## Deployment limits

The Windows deployment retains separate tenant processes and directories under a shared Windows account. That arrangement does not provide operating-system account isolation. The standalone Baoluo project owns transport configuration, deployment procedures, immutable release artifacts, backups, and rollback; DSH supplies the installed CLI, profiles, and plugins.
