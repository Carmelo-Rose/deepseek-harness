---
description: "The shared per-composition entitlement resolver and daily usage meter for users and maintainers narrowing, configuring, or debugging which paid options an account may choose."
kind: "package-reference"
---

# @deepseek-ai/dsh-entitlement-policy

English | [中文](README.zh.md)

## Summary

Use this package to decide which values one composition may choose for a paid option, and how many it may spend per day. Consumers register their own vocabularies — image models, output tiers, slot counts — and this package only narrows them, so adding an entitlement never edits it. A composition that configures nothing permits everything, so mounting it changes no existing profile. Clients read the permitted sets from one session projection and hide what they may not offer, while the operation that spends judges the same decision again, refusing a request that skipped the UI.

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

### When to choose it

Choose this package when one deployment must offer different accounts different subsets of the same paid options — the LAN gateway's per-role tenant backends are the current consumer. Choose something else when a whole feature should be present or absent: a composition drops the feature's rows instead, which removes its tool, its service, and its UI together. Entitlements are for narrowing a feature that stays.

### Minimal configuration

Load the package with the timezone whose midnight ends a quota day. Everything else is optional, and omitting it permits every value every consumer declares.

```yaml
- id: entitlement-policy
  name: '@deepseek-ai/dsh-entitlement-policy'
  config:
    resetTimezone: Asia/Shanghai
```

| Field | Default | Meaning |
|---|---|---|
| `resetTimezone` | none — required | IANA zone whose local midnight ends a quota day; without it "per day" names no determinate span |
| `allow` | `{}` | Permitted values per declared key; an absent key is unrestricted |
| `dailyLimits` | `{}` | Units one value may spend per local day; an absent value is unmetered and writes no row |

The generated [configuration catalog](../../../docs/config-catalog.md#deepseek-aidsh-entitlement-policy) is the exhaustive source for every accepted field and its JSDoc.

### Declaring a key

A consumer owns its own vocabulary and registers it at mount. The registration is an effect, so it retracts with its fiber. Multiple consumers may register the same key with the same ordered vocabulary; each disposer releases only its own registration, and the last release removes the declaration. A different vocabulary rejects with `EntitlementDeclarationConflict` while the existing declaration stays available.

```ts ignore-check
declare module '@deepseek-ai/dsh-entitlement-policy/types' {
  interface EntitlementMap {
    'image2.model': Image2ModelChoice
  }
}

ctx.inject(['entitlementPolicy'], (scope) => {
  scope.effect(() => scope.entitlementPolicy.declare('image2.model', IMAGE2_MODEL_CHOICES), 'image2: model entitlement')
})
```

Inject optionally, through `ctx.inject` or `ctx.get`, so a composition without the policy keeps running unrestricted rather than failing to mount.

### Daily limits

A limit counts units of one value per local day. `check` admits a whole request against the remaining balance; `consume` spends units at the point they become real. Recoverable consumers use `consumeOnce(entitlementOperationId(outputId), charges, count)` with the same stable output identity on every attempt. It atomically stores usage and that identity, returning `true` for the first commit and `false` for an identical replay, including after restart or midnight. Reusing an identity with different charges or count rejects with `EntitlementOperationConflict`. Admission remains a check rather than a quota reservation.

```yaml
config:
  resetTimezone: Asia/Shanghai
  allow:
    image2.model: ['gpt-image-2.5']
    image2.hdSize: []
  dailyLimits:
    image2.model:
      gpt-image-2.5: 100
```

Configuring a value the consumer does not offer fails this composition's load at `declare()`, naming the offered set. A configured key that nothing declares cannot fail at load — no Cordis hook reports that every plugin has mounted — so [`verify-entitlement-keys`](../../../scripts/verify-entitlement-keys.ts) rejects it at build time instead.

### Failures and recovery

`check` returns a denial rather than throwing, so each consumer maps the two reasons onto its own surface. `not-allowed` means the request named a value this composition forbids, which a client that reads the projection never offers; treating it as malformed is usual. `quota-exhausted` means the value is permitted but its day is spent, which is ordinary use and belongs in whatever the consumer already shows for a failed unit of work. The day resets at the configured zone's next midnight with no sweep and no operator action.

<a id="understand-the-implementation"></a>
## Understand the implementation

This section explains the declaration registry, the enforcement rule, and the durable usage rows.

### Narrowing, not defining

`EntitlementMap` is an empty merge-extensible interface, so the vocabularies live with the consumers that offer them and this package never names a model, a tier, or a count. Adding an entitlement is a `declare module` block plus one `declare()` call in the consumer, and no change here. The same asymmetry governs `allowedOf`: an undeclared key reads as empty rather than unrestricted, because nothing has said what its vocabulary is and inventing one would permit values no consumer offers.

### Where a decision is enforced

The permitted set reaches clients so menus can hide what they may not offer, but hiding is presentation, not enforcement. The operation that spends calls `check` itself, so a request built outside the UI — a replayed history row, a direct Remote call, an older client — meets the same refusal. Image2 judges both of its routes for this reason: `generate` for a fresh selection, and `retrySlot` for both the model override and the plain replay that inherits a row's own model.

### The usage domain

`entitlement_metering` stores daily usage and committed operation identities in one global value. All `consume` and `consumeOnce` calls serialize the read and durable atomic replacement, so concurrent increments cannot overwrite each other and a failed write commits neither usage nor deduplication. Disposal stops new writes and drains accepted writes before closing the domain. A row whose day is not the current local day reads as zero; operation identities remain valid across days. Tenant isolation comes from the backend root: the gateway gives each tenant its own DSH_HOME, so counts neither leak between tenants nor reset on workspace changes.

On its first open, the successor imports `entitlement_usage` v1 once through the domain API and records completion atomically. The legacy declaration and stored document remain unchanged. Later opens use the successor, and older software cannot read its current balance or operation ledger.

### The wire view

The `entitlements` session projection carries the permitted set of every declared key. It is one channel for every consumer, so a module that declares a key gets its narrowing pushed to clients without opening a Remote of its own. No event narrows an entitlement — the permitted set is a composition fact for the life of the process — so the fold is the identity and the view reads the service. Daily balances stay out of the view: a balance is not a menu, and publishing one would expose remaining spend to every surface that reads projections.

### Source map

| Concern | Source |
|---|---|
| Service, narrowing, metering | [`src/index.ts`](src/index.ts) |
| The merge-extensible key map | [`src/types.ts`](src/types.ts) |
| Durable usage domain | [`src/spec.ts`](src/spec.ts) |
| Unknown-key build gate | [`scripts/verify-entitlement-keys.ts`](../../../scripts/verify-entitlement-keys.ts) |

<a id="further-exploration"></a>
## Further Exploration

- [`dsh-sandbox-policy`](../../sandbox/sandbox-policy/README.md) is the shape this package follows: a deployment ceiling resolved once, advertised to its consumers, and enforced in the operation that acts.
- [Tenant role entitlements](../../../.agents/notes/implemented/architecture/2026-09-07-tenant-role-entitlements.md) records the per-role patch mechanism this narrowing is configured through.

<a id="model-experience"></a>
## Model Experience

None, as it narrows what a human may pick in a client and meters usage: it registers no prompt, schema, or result text, and a consumer that refuses on quota owns the wording it returns.

#### KV Cache effect

No direct invalidation: the package contributes no request tokens and never mutates a request prefix, so provider cache reuse is unaffected.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

These limits define the entitlement surface this package provides. They are current package boundaries rather than defects.

- **One entitlement set per composition** — entitlements are a composition fact, not a per-session, per-agent, or per-user one; differentiating them requires separate compositions, which is what the gateway's per-role overlays do.
- **Narrowing only, never widening** — a composition cannot add a value its consumer does not declare, so `allow` can shrink an offer and never extend it.
- **Daily granularity only** — the meter's period is one local calendar day; hourly, weekly, and rolling windows have no configuration and no row format.
- **No balance surface** — remaining units are readable in-process through `remainingOf` but reach no client, so a UI cannot show a user how much of a limit is left before the limit refuses.
- **Operation retention** — idempotent-operation records have no expiry; the ledger grows with committed output identities to preserve deduplication after delayed recovery.
- **An undeclared configured key is a build-time error, not a load-time one** — the runtime cannot tell "not mounted yet" from "never declared", so `verify-entitlement-keys` owns that check and a composition assembled outside the repository does not get it.

<a id="dev-note"></a>
### Dev Note

Run this package's tests with `pnpm exec vitest run packages/interaction/entitlement-policy/tests/`, and the key gate with `pnpm run verify-entitlement-keys`.

No runtime invariant companion is published because the package derives every answer at read time — `allowedOf` from the live declaration registry and `remainingOf` from the storage domain — so it holds no cached or duplicated relation whose independent observations could diverge; the one cross-package relation, a configured key against the vocabularies consumers declare, is owned by the `verify-entitlement-keys` build gate.
