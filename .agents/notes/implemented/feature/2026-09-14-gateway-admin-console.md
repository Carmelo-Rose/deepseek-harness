# Agent Note: The LAN gateway grows an admin console for people, roles and entitlements

Status: implemented

English | [中文](2026-09-14-gateway-admin-console.zh.md)

## Problem

The LAN gateway already had everything needed to give different people different capabilities, and no way to operate it. Adding somebody meant running `bin.ts adduser` over SSH. Giving them a role meant opening `gateway/users.yaml` in an editor and adding a line the CLI never wrote. Changing what a role could do meant hand-editing `gateway/roles/<role>.cordis.patch.yml`.

That last one is worse than tedious, because `resolveRolePatches` fails loud on a role it does not recognise — deliberately, so that a typo can never read as a silent downgrade to somebody else's entitlements. The cost of that correct decision is that one mistyped role name is a tenant whose backend refuses to start, discovered when they cannot sign in.

The entitlement values carry the same hazard one level down. `verify-entitlement-keys` catches a key nothing declares, but nothing catches a *value* outside a key's vocabulary: a permitted model list containing `nano-banana-3` narrows to a set the consumer never offers, so the axis quietly permits nothing. Both failures are the same shape — a text editor will accept any string, and the thing that rejects it is three layers away and hours later.

## Decision

A console owned by the gateway process, at `/__gw/admin`, rendered from inlined HTML the way the login pages already are.

The gateway is the right host for three separate reasons, and only one of them is convenience. It is the only process outside every tenant's trust domain: all tenant backends run as the same Windows account, so a management RPC mounted inside one would be reachable by that tenant's own agent. It is the only process that can see or stop the others. And a page here sits outside `verify-client-ui-i18n`, the per-file coverage gate on `packages/*/*/src`, the `platform.ts`/`seed.ts` client registry, the two `packages/bundle/web-app` mount points and the zh/en dictionaries — none of which an operator-only surface needs, and all of which it would otherwise have to satisfy.

### The console never edits a hand-written overlay

`gateway/roles/admin.cordis.patch.yml` and its member counterpart are full of comments explaining why each row narrows what it narrows. A js-yaml round-trip eats every one of them, and nothing in the repository would notice.

So the console writes a fourth layer instead: `<admin.overlayDir>/<role>.cordis.patch.yml`, applied after the hand-written overlay. `--patch` merges per row id with the last writer winning, so the generated file overrides the hand-written one while leaving it byte-for-byte intact. `resolveRolePatches` appends it when it exists, and the test that matters asserts the hand-written file is unchanged after a write rather than only that the new file appeared.

`admin.overlayDir` defaults to empty, which makes the console read-only. A deployment opts into writes; it does not get them by upgrading.

### Three layers need a per-value source, or they are a black box

An effective entitlement is now the shared tenant overlays, then the hand-written role overlay, then the generated one. An operator who sees a value and cannot tell which layer produced it cannot tell which file to change, so `resolveEntitlementSources` walks the stack and reports, per key, which layer last set it; the page renders that beside every axis.

It reports the layers that configure *nothing*, too. In the shipped configuration both shared overlays — `product-pipeline.cordis.yml` and `tenant.cordis.patch.yml` — carry no `entitlement-policy` row at all, and a stack display that silently omitted them would send an operator to open two files that cannot explain anything on screen.

### The catalog is the only authority on legal values

`scripts/gen-entitlement-catalog.ts` boots nothing. Keys come from `collectDeclaredEntitlementKeys`, the static declaration-merging scan `verify-entitlement-keys` already owns. Values come from the vocabulary constants the consumers pass to `declare()`, imported directly: `Image2ModeService` injects four services, so a runtime harvest would stand up the whole host to read four frozen arrays. Display text lives in a table in the generator, the way `gen-tool-catalog.ts` carries its own prose.

A key declared but undocumented, or documented but no longer declared, fails `verify-entitlement-catalog` in both directions and names the file to edit. The console renders checkboxes from `docs/entitlement-catalog.json` and refuses to write a value outside it. When the catalog is missing the console degrades to read-only and says so — never to a text field, because "let the operator type it" is the one option that must not exist here.

### Feature switches disable the host rows, not only the visible chip

`gateway/features.yaml` is the catalog for business capabilities that the console may switch per role. Each feature owns the Loader rows for its composer chip and model-facing tool, plus any kernel row used only by that feature. The generated role overlay writes `disabled: true` for every owned row, because hiding a chip in the browser would leave the host tool registered and callable by the agent. `loadFeatureCatalog` rejects duplicate row ownership, and `assertFeaturesComposed` checks every row against the base, web-app, and harness patch files before the gateway starts; an unknown row would be skipped by the Loader and leave the feature enabled. Startup rewrites generated overlays from saved feature state, including explicit `disabled: false`, so catalog additions reach existing roles and a copied role can grant a feature again. Shared kernel rows stay out of feature lists when another capability also uses them.

### Nobody can lock themselves out

There is no bootstrap path back in. If the only holder of an admin role loses it, `/__gw/admin` is unreachable for everyone until somebody edits `users.yaml` on the server.

Rather than a guard per mutation, every change produces a proposed replacement user table and one function judges that: an admin may not drop their own role (the message says to ask a colleague, which is the actionable half), and no change may leave the admin population empty. A mutation that cannot express itself as "the table afterwards" cannot reach the writer, so a future bulk import is covered by construction. A role still named by `admin.roles`, still the `defaultRole`, or still held by somebody cannot be deleted. `adduser --role admin` is the recovery channel, and it carries no admin check on purpose — it has to work when no admin exists and therefore nobody could authorize it.

Admin membership is re-read from `users.yaml` on every request rather than carried in the `dsh-gw` cookie, so a promotion takes effect on the next request instead of the next sign-in. Every write function calls `assertAdmin` itself, not only the route that dispatched to it: a route added later that forgets the check still cannot write. A non-admin receives 404, never 403 — a tenant must not learn the console exists.

## Alternatives considered

**Edit the hand-written role overlays in place.** The obvious shape, and the reason the generated layer exists instead: those files carry the comments that explain every narrowing decision, a YAML round-trip destroys all of them, and no gate in the repository would catch the loss. Any future simplification that collapses the two layers back into one reintroduces exactly this.

**Mount the console in a tenant backend, as an `apps/web` surface.** It would have inherited the client stack, the i18n dictionaries and the existing Remote plumbing. It also would have put a management RPC inside a process that every tenant's own agent can reach, since all backends share one Windows account — and it could not stop or inspect the other backends, which is half of what the console is for.

**Bring in CASL, as the `workbench` codebase does.** `gateway/package.json` is `dependencies: {}` and `login-page.ts` opens with "No bundler, no assets, no build step". DSH already has an enforcement layer in `entitlementPolicy.check/consume` and `sandbox-policy`'s `maxEscalation`; a second decision engine beside it would mean two answers to the same question.

**Per-user entitlement overrides.** Rejected before and again here: grants hang on roles and people get them through a role. A per-user table would make the effective value a four-layer merge, and the three-layer one already needed a per-value source display to stay legible.

**Harvest the catalog by booting the consumer plugins,** the way `gen-tool-catalog.ts` does. Runtime registration really is the better source of truth, but `Image2ModeService` injects `storageDomain`, `sessions`, `imageGeneration` and `attachments`, so this would stand up the whole host to read four frozen arrays. Static import plus a two-way drift check against `collectDeclaredEntitlementKeys` buys the same guarantee at no startup cost.

**Hide only the composer chip in the browser.** This would make the page look restricted while leaving the host tool registered for the agent. The catalog therefore disables the complete owned Loader-row set, and deliberately excludes shared kernel rows whose removal would affect another feature.

**`dataScope: own | workspace` and two-level organisations,** also from `workbench`. DSH isolates by one tenant per process per `DSH_HOME`; there is no shared data plane for row-level visibility to attach to, and the login name is the tenant directory name, so there is no second level to model.

## Consequences

The disclaimer at the top of `gateway/src/bin.ts` stands unchanged. Every backend runs as the same Windows account, the sandbox restricts writes rather than reads, and traffic is plain HTTP. This console governs what the product offers a tenant, not what the operating system permits their agent to do, and its copy says so on the page rather than only here.

Two gaps are stated on the page itself rather than left to documentation, because the console actively invites both beliefs. Saving still does not mutate a running backend: a composition is assembled once when it spawns, and each backend records the arguments and environment fingerprint used at that point. The console compares that fingerprint with a new spawn's current inputs, names exactly the stale tenants whose role, feature, entitlement, or luopan scope changed, and offers one restart action for them. Resetting a password does not sign anybody out: the gateway has no server-side session store and no revocation, so an issued cookie stays valid for its lifetime, and rotating `gateway/.secret` is the only bulk invalidation there is. Closing the second gap means introducing a server-side session table, which is a larger change than this one.

`gateway/src/admin-entitlements.ts` imports `scripts/cordis-yaml.ts`, the first time anything under `gateway/src/` reaches outside `gateway/`. It is needed to parse the `!!js` tags the shared tenant overlay carries, which a plain `yaml.load` refuses; copying the 54-line parser would duplicate something the repository's duplication gate watches, and two copies of a tag schema drift apart. `dependencies: {}` constrains npm dependencies, not repository-relative imports.

`gateway/` has no `tsconfig.json` and is not part of `tsc -b`, so nothing in the repository typechecks this code; its tests run under vitest, which strips types rather than checking them. The modules added here were checked with a standalone `tsc --noEmit` pass. A gateway `tsconfig` would be worth having and is not part of this change.

The deploy half of the original design — change-scope-driven build staging, a build lock, and gateway self-restart — is deliberately not here. It touches the build system and kills processes, which is a different blast radius from reading and writing three YAML files, and mixing the two would make a failure hard to attribute.

## Testing

`gateway/tests/admin-features.spec.ts` covers catalog validation against the composed Loader rows, complete feature-row overlays, explicit re-enabling, catalog additions, and launch-signature changes. `gateway/tests/admin-routes.spec.ts` covers the role-feature API, admin authorization, audit output, and the pending-restart status exposed by the console.
