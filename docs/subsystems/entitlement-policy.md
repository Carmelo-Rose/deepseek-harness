# Entitlement Policy

English | [中文](entitlement-policy.zh.md)

The entitlement layer of [dsh-entitlement-policy](../../packages/interaction/entitlement-policy) (`ctx.entitlementPolicy`, `EntitlementPolicyService`) narrows which values a composition may choose for a paid option a consumer declares, and how many units of a metered value it may spend per local day. Consumers own their own vocabularies through the merge-extensible `EntitlementMap`; this package only narrows and meters them, and never names one itself. It is one optional capability: a composition that mounts nothing keeps offering every value every consumer declares, and the operation that spends a value judges the same decision the client menu already applied, so a request built outside the UI meets the same refusal. The [package README](../../packages/interaction/entitlement-policy/README.md) owns configuration and limitations; [tenant role entitlements](../../.agents/notes/implemented/architecture/2026-09-07-tenant-role-entitlements.md) and [option-level entitlements](../../.agents/notes/implemented/architecture/2026-09-13-option-level-entitlements.md) own the design rationale.

Source: [`packages/interaction/entitlement-policy/src/index.ts`](../../packages/interaction/entitlement-policy/src/index.ts)

## Declared vocabulary

A consumer merges its own keys into `EntitlementMap` (empty by default) and calls `declare(key, vocabulary)` at mount; `EntitlementKey` is the union of every merged key, and `EntitlementValue<K>` is the vocabulary type a consumer merged for `K`. Consumers may share a key only with the same ordered vocabulary. Each registration has its own disposer; the declaration remains until the last consumer releases it. A conflicting vocabulary throws `EntitlementDeclarationConflict` without changing the existing declaration.

An operation builds one `EntitlementCharge` per axis it spends on — for example a model and, when the run asks for one, a high-definition tier — and `check` returns an `EntitlementDenial` naming the first refused charge, or `undefined` when every charge may proceed.

```ts type-equiv
/**
 * One value being charged against a daily limit. Consumers build these for the
 * axes a single operation spends on — for image generation, the model it runs
 * and the HD tier it runs at.
 */
interface EntitlementCharge {
  /** The declared key the charge counts under. */
  readonly key: EntitlementKey
  /** The value within that key. A value with no configured limit never denies. */
  readonly value: unknown
}
```

```ts type-equiv
/**
 * Why an entitlement check refused, carrying the text a consumer surfaces.
 * Consumers map this onto their own failure channel rather than this package
 * inventing a user-facing surface of its own.
 */
interface EntitlementDenial {
  /** `not-allowed` for a value outside the permitted set, `quota-exhausted` for a spent daily limit. */
  readonly reason: 'not-allowed' | 'quota-exhausted'
  /** The key that refused. */
  readonly key: EntitlementKey
  /** The refused value, stringified for display. */
  readonly value: string
  /** One sentence naming the refusal, suitable for a user-visible error detail. */
  readonly message: string
  /** The daily limit that refused; present only for `quota-exhausted`. */
  readonly limit?: number
  /** Units still left today (never negative); present only for `quota-exhausted`. */
  readonly remaining?: number
}
```

## Enforcement and metering

`check(charges, count)` admits a whole operation against the remaining daily balance; it does not reserve units. `consume(charges, count)` spends each call. Recoverable consumers use `consumeOnce(entitlementOperationId(outputId), charges, count)` with a stable output identity: the first atomic commit returns `true`, an identical replay returns `false`, and conflicting charges or count throw `EntitlementOperationConflict`.

The `entitlement_metering` global value stores usage and operation identities together. Both write methods serialize atomic replacement, so concurrent calls cannot lose increments or commit deduplication without usage. The deployment's `resetTimezone` dates each metered value; usage dated before today reads as zero. Operation identities remain retained across days and restarts. The first open imports `entitlement_usage` v1 once through its read-only domain API; the legacy declaration and stored document remain unchanged. The [package README](../../packages/interaction/entitlement-policy/README.md) owns storage and rollback limitations.

## The wire view

The `entitlements` session projection carries the permitted set of every declared key, one channel every consumer shares. No event narrows an entitlement — the permitted set is a composition fact for the life of the process — so the projection's fold is the identity and its wire view reads the service directly. Daily balances stay out of the view.

<!-- BEGIN GENERATED cordis-surface (gen-cordis-catalog.ts) — do not edit between markers -->

<a id="cordis-surface"></a>

## Cordis API

Generated from source by `scripts/gen-cordis-catalog.ts` (verified fresh by `pnpm run verify-cordis-catalog` in doc-sync; regenerate with `pnpm run gen-cordis-catalog`) — the language sides differ only in locale-specific paired document paths. Signature blocks use a `ts cordis-catalog` fence and keep the original source JSDoc; dispatch modes are defined in the [primer](../cordis-primer.md#dispatch-modes), and the framework-inherited `ctx` API lives in [cordis-api/inherited.md](../cordis-api/inherited.md).

<a id="ctxentitlementpolicy--entitlementpolicyservice"></a>

### `ctx.entitlementPolicy` — `EntitlementPolicyService`

Per-composition entitlement narrowing and daily metering. Consumers register their vocabularies with EntitlementPolicyService.declare and ask EntitlementPolicyService.check in the operation that spends, which is the only place a decision is enforced: a value the schema still admits and the UI no longer offers is refused here.

```ts cordis-catalog
/**
 * Register one key's value vocabulary and resolve the narrowing over it.
 * Validates that every configured value names a real member, so a typo like
 * `gpt-image-3` fails this composition's load rather than narrowing to
 * nothing at runtime. A configured key that nothing declares cannot be
 * caught here — no Cordis hook says "every plugin has mounted" — which is
 * what the `verify-entitlement-keys` build gate covers instead.
 * Multiple consumers may share the same ordered choices; each disposer
 * retracts only its registration. Different choices reject without changing
 * the existing declaration.
 * @param key - the entitlement key being declared.
 * @param vocabulary - every value the consumer offers, in display order.
 * @returns the disposer that retracts the declaration, per registry contribution rules.
 */
declare<K extends EntitlementKey>(key: K, vocabulary: readonly EntitlementValue<K>[]): () => void

/**
 * The permitted values of one key, in the consumer's display order. An
 * undeclared key reads as empty rather than unrestricted: nothing has said
 * what its vocabulary is, so nothing can be permitted from it.
 * @param key - the entitlement key to read.
 * @returns the permitted values, narrowest-safe when the key is unknown.
 */
allowedOf<K extends EntitlementKey>(key: K): readonly EntitlementValue<K>[]

/**
 * Whether one value of a key is permitted by this composition.
 * @param key - the entitlement key to test under.
 * @param value - the value to test.
 * @returns true when the composition permits it.
 */
isAllowed<K extends EntitlementKey>(key: K, value: EntitlementValue<K>): boolean

/**
 * Judge one operation's charges before it spends: every value must be
 * permitted, and every metered value must have `count` units left today.
 * Admission checks the whole request so an over-quota run is refused as a
 * whole rather than half-produced; the units themselves are spent one at a
 * time through {@link EntitlementPolicyService.consume}.
 * @param charges - the values this operation spends on.
 * @param count - units the operation would consume from each metered value.
 * @returns the first refusal, or `undefined` when the operation may proceed.
 */
check(charges: readonly EntitlementCharge[], count: number): EntitlementDenial | undefined

/**
 * Spend `count` units against every metered value in `charges`. Called at the
 * point the units become real — one produced image, not one requested image —
 * with concurrent calls serialized into atomic usage commits. Recoverable
 * consumers use consumeOnce for output deduplication. Unmetered values write
 * no usage row.
 * @param charges - the values this operation spent on.
 * @param count - units to add to each metered value's day.
 * @returns nothing, once every affected row is durable.
 */
async consume(charges: readonly EntitlementCharge[], count: number): Promise<void>

/**
 * Atomically commit daily usage and a stable operation identity. A replay
 * with the same charges and count spends nothing, even after a restart or
 * quota-day reset. Operation identities are retained without expiry.
 * @param operationId - durable output identity, unique within this tenant.
 * @param charges - all axes spent by this output; ordering is immaterial.
 * @param count - nonnegative whole units to add to each metered charge.
 * @returns true for the first durable commit, false for an identical replay.
 * @throws EntitlementOperationConflict for different prior charges or count;
 * storage failures leave usage and identity unchanged.
 */
consumeOnce(operationId: EntitlementOperationId, charges: readonly EntitlementCharge[], count: number): Promise<boolean>

/**
 * Units left today for one metered value.
 * @param charge - the key and value to read.
 * @returns the remaining units, or `undefined` when the value is unmetered.
 */
remainingOf(charge: EntitlementCharge): number | undefined
```

Source: [`packages/interaction/entitlement-policy/src/index.ts`](../../packages/interaction/entitlement-policy/src/index.ts)
<!-- END GENERATED cordis-surface -->
