# Agent Note: Tenant role entitlements

Status: implemented

English | [中文](2026-09-07-tenant-role-entitlements.zh.md)

## Problem

The LAN gateway gives every logged-in user their own `dsh web` backend with its own `DSH_HOME`, but every one of those backends receives an identical composition: `harness.patches` is a single global list that the supervisor expands the same way for every tenant. The deployment therefore cannot express that one person is an administrator and another is not, and cannot withhold an expensive capability such as image generation from an ordinary tenant.

The write boundary had a matching hole. Tenant sessions run `workspace-write`, and the tenant overlay had already trimmed the permission preset table down to `read-only` and `workspace-write`, so the standing mode could not be raised through the UI. One-shot escalation did not consult that table at all: the escalation target vocabulary was a module constant that always contained `danger-full-access`, all three enforcing tools wrote it into their schemas unconditionally, and one click on the approval prompt handed the browser user an unconfined command. A tenant could ask for the widest mode in the product and get it.

## Decision

Entitlements are composition layers selected per tenant, and the escalation ceiling is a deployment configuration value.

### Per-role patch layering

`gateway/users.yaml` rows carry an optional `role`, validated against the same narrow character set as login names because a role is also a configuration key. `gateway.config.yaml` gains `harness.rolePatches` — a role name to overlay-path mapping — and `harness.defaultRole` for rows that declare none. When a tenant backend starts, `Supervisor` reads the user table, resolves that user's role to its overlay list, and appends those `--patch` arguments *after* the shared ones. Ordering is the whole mechanism: `--patch` layering is per row id with the last writer winning, so a role overlay placed after `gateway/tenant.cordis.patch.yml` can override the rows that file sets.

The user table is re-read at each backend start rather than cached, so an operator edits `users.yaml` and restarts one tenant's backend instead of the whole gateway. A role with no `rolePatches` entry is a hard startup failure for that tenant, logged into their own `gateway-backend.log` and surfaced to the caller: silently falling back to another role's overlays would turn one configuration typo into a permission incident. A deployment that configures no `rolePatches` at all keeps the previous behavior of one shared composition for everyone.

### The escalation ceiling

`SandboxPolicyService` gains a `maxEscalation` config field, defaulting to `danger-full-access`, and exposes `escalationTargets`: the shared `ESCALATION_TARGETS` ladder truncated at that ceiling. The default is exactly the previous behavior, so headless, SDK, CLI and every other existing composition is unchanged. A ceiling is the right vocabulary rather than an arbitrary target set because the ladder is ordered; "permit `danger-full-access` but forbid `workspace-write`" is not a policy anyone needs.

`EscalationRequest` gains `allowedTargets`, and `approveEscalation` refuses a target outside it. The position in the sequence is load-bearing: after the strictly-wider check, so a non-widening request keeps its own error text, and before the approval channel is resolved, so a target the deployment forbids never interrupts a human. An approval prompt no one may grant is only a way to grant it.

`tool-bash`, `tool-pwsh`, and `tool-fs` now read `sandboxPolicy.escalationTargets` instead of the module constant, for both their `sandbox_permissions` enum and the `allowedTargets` they pass down, so the advertised vocabulary and the execution check cannot disagree. All three already required `ctx.sandboxPolicy` whenever their backend confines, so no composition gained a new dependency. `renderPolicyContext` is untouched: the model context describes the mode a call runs under, not the ladder above it.

One behavior is deliberately unchanged. When the truncated targets contain nothing wider than the call's effective mode — a `workspace-write` ceiling with a `workspace-write` session — the field is still advertised and a request is refused by the strictly-wider check. That is exactly how a `danger-full-access` session behaves today.

### What each role ships

The tenant overlay every gateway backend receives sets `maxEscalation: workspace-write`, so the tightening is the shared default and only `admin` restates the row. `gateway/roles/admin.cordis.patch.yml` lifts the ceiling back to `danger-full-access` and puts the standing `danger-full-access` preset back in the selector. `gateway/roles/member.cordis.patch.yml` disables `tool-generate-image`, `image2-mode`, and `ui-image2`.

Feature gating has to be a patch rather than an agent preset because product deployments insert those model-facing media tools on the host tools registry (via the Baoluo shared tenant patch / [`media-tools` overlay](../../../../examples/web-cordis/media-tools.cordis.yml)), not a preset realm, so every session's agent on that deployment sees them regardless of which preset it mounts. Both role files restate every key of any `config` they touch, because a patch replaces the targeted row's whole `config` instead of merging into it.

This decision partially specializes [LAN managed workspaces](../feature/2026-09-01-lan-managed-workspaces.md), which established the one-backend-per-tenant gateway, and extends the escalation choreography from [the subprocess sandbox decision](../../archived/feature/2026-07-06-sandbox.md) and [the cross-family file sandbox decision](../../archived/feature/2026-07-14-cross-family-fs-sandbox.md). All three remain current for everything they otherwise cover.

## Deliberate non-goals

**No path denylist.** `tool-dewu-bridge` and `tool-dewu-sourcing` point their `bridgeRoot` at directories outside the tenant tree, so a blanket deny would break the product pipeline those tenants run. The `workspace-write` allow-list already excludes those directories from writes; closing the escalation route is what was missing.

**No option-level entitlements.** Restricting individual generation options, rather than the whole capability, would need a configuration surface the image mode does not yet have, matching validation in its Remote, and an available-options list rendered by the browser. Whole-capability gating is what this phase provides.

**No change to the read side.** Reads pass through by design in both the in-process fence and the Windows ACL rung, and this decision does not alter that. Tenants can still read each other's files, exactly as the gateway's caveats have always said.

## Alternatives considered

**Give the escalation ceiling to each tool family.** A per-tool knob would let `bash` and the filesystem tools disagree about what may be escalated to, which is the drift the shared sandbox package exists to prevent. The policy home already owns the mode and the workspace root, so it owns the ladder too.

**Express the ceiling as an arbitrary permitted-target set.** More expressive and strictly worse: the modes are ordered, so every meaningful configuration is a prefix, and a set invites incoherent ones a reader would have to reason about.

**Enforce the ceiling only in the tool schema.** Schema validation checks advertised keys only, so an unadvertised `sandbox_permissions` still reaches `execute` — the same reason the composition guard exists. The ceiling has to be an execution check, with the schema narrowed to match rather than instead.

**Refuse the forbidden target after asking the user.** Simpler to place, and it trains people to click through a prompt whose answer cannot matter. Worse, an approval UI that appears for an action the deployment forbids is indistinguishable, to the person clicking, from one that grants it.

**Let an unknown role fall back to the default role.** A missing `rolePatches` entry is far more likely to be a typo in a role name than a deliberate omission, and the failure mode of guessing is that someone silently receives entitlements nobody granted them. Failing the backend start makes the mistake loud and local to the affected tenant.

**Carry the role on the gateway session cookie instead of re-reading `users.yaml`.** The cookie already identifies the user, and adding the role would avoid a file read per backend start. It would also freeze each person's entitlements until they log out, which is the wrong direction for a table an operator edits by hand; the read is one small YAML file per process spawn.

**Withhold image generation through an agent preset.** Presets choose what one agent contributes, but these rows are host-plane, so no preset can remove them. A patch is the only layer that reaches them.

**Keep the tightening in each role file rather than in the shared tenant overlay.** Every role would then have to restate the `sandbox-policy` row, so the safe value would depend on remembering it in each new role. Putting it in the shared overlay makes the tight value the default and the lift an explicit act.

## Consequences

A deployment can now differentiate tenants without forking the composition: any row a patch can reach is role-selectable, and the two shipped roles are examples rather than a closed set. A member's agent cannot obtain `danger-full-access` through any route the product offers — the preset selector does not list it and the escalation path refuses it without prompting — while an administrator keeps the existing behavior unchanged.

The cost is a second axis of composition to reason about. A row can now be off for one tenant and on for another, so "what does this deployment run" is no longer answerable without also asking "for whom", and a role file that restates a `config` must be kept in step with the shared overlay it overrides. A role name is now load-bearing configuration in two files, and mistyping it stops one tenant's backend rather than degrading it.

None of this changes the account boundary. Every backend still runs as the same Windows account, reads still pass through, and the transport is still plain HTTP. Role entitlements govern what the product offers a tenant, not what the operating system permits their agent.

## Testing

`packages/sandbox/sandbox/tests/escalation.spec.ts` pins the ceiling's verbatim refusal text, that it never reaches the approver, and that it is judged after the strictly-wider check. `packages/sandbox/sandbox-policy/tests/policy.spec.ts` covers the default (the whole ladder, so existing compositions are untouched), the truncation, and the load-time rejection of an invalid ceiling. `gateway/tests/tenant-role-entitlements.spec.ts` asserts the parsed rows of both role overlays and the tenant overlay's `maxEscalation`, the role column of the user table, the `rolePatches` configuration reader, and that an undefined role throws instead of resolving to another role's overlays.
