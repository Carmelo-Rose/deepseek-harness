# Agent Note: Administrator-only model picker

Status: implemented

English | [中文](2026-09-27-administrator-only-model-picker.zh.md)

## Problem

A LAN gateway tenant's surface set is role-selected: `harness.rolePatches` names the overlays each role adds, and that is how image generation and the escalation ceiling came to differ between people. The model picker was never part of that selection. It rides the shipped `web-app` composition, so every backend the gateway starts mounts it and any logged-in person can change which model answers their session. `harness.admin.roles` already decides who reaches the admin console, and that verdict had no effect on a tenant's own composition.

## Decision

Model selection is an administrator's surface. `gateway/model-selection-policy.cordis.patch.yml` carries one row, `{ id: ui-model-selection, disabled: !!js process.env.DSH_GATEWAY_ADMIN !== 'true' }`, and the supervisor appends it as the last `--patch` of every tenant launch. `Supervisor.compositionOf` resolves the flag with `isAdminIn`, the same predicate the admin console authorizes with, so the role of a user row decides both faces at once.

`Supervisor` builds the launch arguments and environment in the exported `tenantLaunch` function, which `start` spawns from. Overlay order is load-bearing there: `--patch` merges per row id with the last writer winning, so the policy row is placed after the shared tenant overlay, after the role's hand-written overlays, and after any overlay the admin console generated for that role.

A standalone `dsh web` run receives neither the patch nor the variable, so it keeps the picker; the pair exists only inside the gateway's per-tenant launch.

This extends [tenant role entitlements](2026-09-07-tenant-role-entitlements.md), which established per-role overlay layering, and [the gateway admin console](../feature/2026-09-14-gateway-admin-console.md), which established `harness.admin.roles`. Both remain current for everything they otherwise cover.

## Alternatives considered

**Disable the row inside each non-admin role overlay.** Every role file would have to restate the row, and a newly created role would start with the picker until someone remembered. A console-created role inherits its base role's overlays, so a role copied from `admin` would keep the administrator's surface set — the exact case the ordering above refuses.

**Let the model-selection package ask the gateway who its user is.** That needs a new public surface on the client package and a second read path for information the composition layer already decides, and it would gate only the picker: the next administrator-only row would need its own question. A `disabled` expression is the vocabulary the Loader already has.

**Gate it through an agent preset.** Presets choose what one agent contributes, but `ui-model-selection` is a host-plane row, so no preset can remove it — the reason role entitlements are patches rather than presets.

**Have `compositionOf` test `adminRoles.includes(role ?? defaultRole)` itself.** That duplicates `isAdminIn`, whose documentation already states the console must not disagree with the supervisor about who holds what. Two resolutions drift the first time one learns about console-created roles.

## Consequences

Tenants outside `harness.admin.roles` do not load the `ui-model-selection` row, including a custom role that inherited an administrator's overlays. The web composition loads the same plugin as `ui-model-selection-member` only when `DSH_GATEWAY_ADMIN` is the string `false`. That load keeps `/model` and leaves `conversation.input.model` unregistered while `ui-chat.memberGeneralLocked` is true. Administrators and a standalone Web app keep both entries on the original row. Visibility of the original row still answers to one question — is this role an administrator — so granting that row is an edit to `admin.roles` rather than a new role file.

The launch variable is `DSH_GATEWAY_ADMIN`, published by `tenantLaunch` from `isAdminIn`. The member general-settings lock reads that same variable ([member general settings](2026-11-07-member-general-settings-lock.md)). Renaming the variable on one side only leaves the other side on the unset, unlocked behavior.

None of this changes the account boundary: role entitlements govern what the product offers a tenant, not what the operating system permits their agent.

## Testing

`gateway/tests/tenant-role-entitlements.spec.ts` asserts the parsed row of the policy overlay, the complete tenant `dsh web` argv with the policy patch last, and the published administrator flag and managed roots in the child environment. `verify-cordis-config` validates the new overlay file, and `gateway/tests/admin-authorization.spec.ts` continues to own `isAdminIn` itself. The model-selection browser plugin spec keeps `/model` registered and omits the composer seat while `memberGeneralLocked` is true, and removes the seat when that snapshot turns true.
